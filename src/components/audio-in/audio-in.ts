import type { Resource, Struct } from '../../types';
import type { AudioInfo, Geometry, Mesh } from '../../gen/common/v1/common_pb';
import type { AudioProperties } from '../../audio-common';

export interface AudioChunk {
  audioData: Uint8Array;
  audioInfo?: AudioInfo;
  startTimeNs: bigint;
  endTimeNs: bigint;
  sequence: number;
  requestID: string;
}

/** Represents a device that takes audio input. */

export interface AudioIn extends Resource {
  /**
   * Get the geometries of the component in their current configuration.
   *
   * @example
   *
   * ```ts
   * const audioIn = new VIAM.AudioInClient(machine, 'my_audio_in');
   * const geometries = await audioIn.getGeometries();
   * ```
   */
  getGeometries: (extra?: Struct) => Promise<Geometry[]>;

  /**
   * Get the 3D models of the component.
   *
   * @example
   *
   * ```ts
   * const audioIn = new VIAM.AudioInClient(machine, 'my_audio_in');
   * const models = await audioIn.get3DModels();
   * ```
   */
  get3DModels: (extra?: Struct) => Promise<Record<string, Mesh>>;

  /**
   * Stream audio from the device.
   *
   * @example
   *
   * ```ts
   * const audioIn = new VIAM.AudioInClient(machine, 'my_audio_in');
   * const stream = audioIn.getAudio(VIAM.AudioCodec.PCM16, 3, 0n, {});
   * ```
   */
  getAudio(
    codec: string,
    durationSeconds: number,
    previousTimestamp?: bigint,
    extra?: Struct,
  ): AsyncIterable<AudioChunk>;

  /**
   * Return the audio input properties.
   *
   * @example
   *
   * ```ts
   * const audioIn = new VIAM.AudioInClient(machine, 'my_audio_in');
   * const properties = await audioIn.getProperties();
   * ```
   */
  getProperties: (extra?: Struct) => Promise<AudioProperties>;
}
