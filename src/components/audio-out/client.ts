import type { RobotClient } from '../../robot';
import type { Options } from '../../types';

import { Struct, type JsonValue } from '@bufbuild/protobuf';
import type { CallOptions, Client } from '@connectrpc/connect';
import { GetPropertiesRequest, type AudioInfo } from '../../gen/common/v1/common_pb';
import { AudioOutService } from '../../gen/component/audioout/v1/audioout_connect';
import {
  PlayRequest,
  PlayStreamChunk,
  PlayStreamInit,
  PlayStreamRequest,
} from '../../gen/component/audioout/v1/audioout_pb';
import {
  doCommandFromClient,
  get3DModelsFromClient,
  getGeometriesFromClient,
  getStatusFromClient,
} from '../../utils';
import { type AudioOut } from './audio-out';

/**
 * A gRPC-web client for the AudioOut component.
 *
 * @group Clients
 */
export class AudioOutClient implements AudioOut {
  private client: Client<typeof AudioOutService>;
  public readonly name: string;
  private readonly options: Options;
  public callOptions: CallOptions = { headers: {} };

  constructor(client: RobotClient, name: string, options: Options = {}) {
    this.client = client.createServiceClient(AudioOutService);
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

  async play(
    audioData: Uint8Array,
    audioInfo?: AudioInfo,
    extra = {},
    callOptions = this.callOptions,
  ) {
    const request = new PlayRequest({
      name: this.name,
      audioData,
      audioInfo,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    await this.client.play(request, callOptions);
  }

  async playStream(
    audioInfo: AudioInfo,
    chunks: AsyncIterable<Uint8Array>,
    extra = {},
    callOptions = this.callOptions,
  ) {
    const { name } = this;
    const extraStruct = Struct.fromJson(extra);

    const requests = async function* requestGen(): AsyncGenerator<PlayStreamRequest> {
      yield new PlayStreamRequest({
        payload: {
          case: 'init',
          value: new PlayStreamInit({
            name,
            audioInfo,
            extra: extraStruct,
          }),
        },
      });
      for await (const audioData of chunks) {
        yield new PlayStreamRequest({
          payload: {
            case: 'audioChunk',
            value: new PlayStreamChunk({ audioData }),
          },
        });
      }
    };

    await this.client.playStream(requests(), callOptions);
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
