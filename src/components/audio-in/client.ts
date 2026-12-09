import type { RobotClient } from '../../robot';
import type { Options } from '../../types';

import { Struct, type JsonValue } from '@bufbuild/protobuf';
import type { CallOptions, Client } from '@connectrpc/connect';
import { AudioInService } from '../../gen/component/audioin/v1/audioin_connect';
import { GetAudioRequest } from '../../gen/component/audioin/v1/audioin_pb';
import { GetPropertiesRequest } from '../../gen/common/v1/common_pb';
import { type AudioIn, type AudioChunk } from './audio-in';
import {
  doCommandFromClient,
  get3DModelsFromClient,
  getGeometriesFromClient,
  getStatusFromClient,
} from '../../utils';

/*
 * A gRPC-web client for the AudioIn component.
 *
 * @group Clients
 */
export class AudioInClient implements AudioIn {
  private client: Client<typeof AudioInService>;
  public readonly name: string;
  private readonly options: Options;
  public callOptions: CallOptions = { headers: {} };

  constructor(client: RobotClient, name: string, options: Options = {}) {
    this.client = client.createServiceClient(AudioInService);
    this.name = name;
    this.options = options;
  }

  async getGeometries(extra = {}, callOptions = this.callOptions) {
    return getGeometriesFromClient(
      this.client.getGeometries,
      this.name,
      Struct.fromJson(extra),
      callOptions,
    );
  }

  async get3DModels(extra = {}, callOptions = this.callOptions) {
    return get3DModelsFromClient(
      this.client.get3DModels,
      this.name,
      Struct.fromJson(extra),
      callOptions,
    );
  }

  async *getAudio(
    codec: string,
    durationSeconds: number,
    previousTimestamp = 0n,
    extra = {},
    callOptions = this.callOptions,
  ): AsyncIterable<AudioChunk> {
    const request = new GetAudioRequest({
      name: this.name,
      codec,
      durationSeconds,
      previousTimestampNanoseconds: previousTimestamp,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    const stream = this.client.getAudio(request, callOptions);

    // Yield chunks as they arrive
    for await (const resp of stream) {
      if (!resp.audio) {
        continue;
      }
      yield {
        audioData: resp.audio.audioData,
        audioInfo: resp.audio.audioInfo,
        startTimeNs: resp.audio.startTimestampNanoseconds,
        endTimeNs: resp.audio.endTimestampNanoseconds,
        sequence: resp.audio.sequence,
        requestID: resp.requestId,
      };
    }
  }

  async getProperties(extra = {}, callOptions = this.callOptions) {
    const request = new GetPropertiesRequest({
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    const response = await this.client.getProperties(request, callOptions);

    return {
      supportedCodecs: response.supportedCodecs,
      sampleRateHz: response.sampleRateHz,
      numChannels: response.numChannels,
    };
  }

  async getStatus(callOptions = this.callOptions): Promise<JsonValue> {
    return getStatusFromClient(this.client.getStatus, this.name, this.options, callOptions);
  }

  async doCommand(
    command: Struct | Record<string, JsonValue>,
    callOptions = this.callOptions,
  ): Promise<JsonValue> {
    return doCommandFromClient(
      this.client.doCommand,
      this.name,
      command,
      this.options,
      callOptions,
    );
  }
}
