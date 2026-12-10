import { Struct, type JsonValue, type PartialMessage } from '@bufbuild/protobuf';
import type { CallOptions } from '@connectrpc/connect';
import { apiVersion } from './api-version';
import type { Frame } from './gen/app/v1/robot_pb';
import {
  DoCommandRequest,
  type DoCommandResponse,
  Get3DModelsRequest,
  type Get3DModelsResponse,
  type Geometry,
  GetGeometriesRequest,
  type GetGeometriesResponse,
  GetKinematicsRequest,
  type GetKinematicsResponse,
  KinematicsFileFormat,
  GetStatusRequest,
  type GetStatusResponse,
  type KinematicModel,
  type Mesh,
} from './gen/common/v1/common_pb';
import type { Options, Vector3 } from './types';
import { parseUrdf } from './urdf';

export const clientHeaders = new Headers({
  viam_client: `typescript;v${__VERSION__};${apiVersion}`,
});

type doCommand = (
  request: PartialMessage<DoCommandRequest>,
  options?: CallOptions,
) => Promise<DoCommandResponse>;

/**
 * Send/Receive an arbitrary command using a resource client.
 *
 * @example
 *
 * ```ts
 * // Plain object (recommended)
 * const result = await doCommandFromClient(doFn, name, {
 *   myCommand: { key: 'value' },
 * });
 *
 * // Struct (still supported)
 * const result = await doCommandFromClient(
 *   doFn,
 *   name,
 *   Struct.fromJson({ myCommand: { key: 'value' } }),
 * );
 * ```
 *
 * @param command - The command to execute. Accepts either a {@link Struct} or a plain object, which
 *   will be converted automatically.
 */
export const doCommandFromClient = async function doCommandFromClient(
  doCommander: doCommand,
  name: string,
  command: Struct | Record<string, JsonValue>,
  options: Options = {},
  callOptions: CallOptions = {},
): Promise<JsonValue> {
  const request = new DoCommandRequest({
    name,
    command: command instanceof Struct ? command : Struct.fromJson(command),
  });

  options.requestLogger?.(request);

  const response = await doCommander(request, callOptions);
  const result = response.result?.toJson();
  if (result === undefined) {
    return {};
  }
  return result;
};

export const enableDebugLogging = (key?: string, opts?: CallOptions): CallOptions => {
  const finalOpts = opts ?? { headers: {} as Record<string, string> };
  let finalKey = '';
  if (key === undefined) {
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    for (let i = 0; i < 6; i += 1) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      finalKey += letters[Math.floor(Math.random() * letters.length)]!;
    }
  } else {
    finalKey = key;
  }
  (finalOpts.headers as Record<string, string>).dtname = finalKey;
  return finalOpts;
};

export const disableDebugLogging = (opts: CallOptions): void => {
  if (opts.headers) {
    const { _, ...remainingHeaders } = opts.headers as Record<string, string>;
    opts.headers = remainingHeaders;
  }
};

export const addMetadata = (key: string, value: string, opts?: CallOptions): CallOptions => {
  const finalOpts = opts ?? { headers: {} };
  (finalOpts.headers as Record<string, string>)[key] = value;
  return finalOpts;
};

export const deleteMetadata = (opts: CallOptions, key: string): void => {
  const { [key]: _, ...remainingHeaders } = opts.headers as Record<string, string>;
  opts.headers = remainingHeaders;
};

/** Shared type for kinematics return value */
export interface KinematicsData {
  name: string;
  kinematic_param_type: 'SVA' | 'URDF' | 'UNSPECIFIED';
  joints: {
    id: string;
    type: string;
    parent: string;
    axis: Vector3;
    max: number;
    min: number;
  }[];
  links: Frame[];
  urdf?: string;
}

/** Newer kinematics return shape that includes meshes */
export interface GetKinematicsResultWithMeshes {
  kinematicsData: KinematicsData;
  meshesByUrdfFilepath: Record<string, Mesh>;
}

/** Shared type for kinematics return value (legacy or with meshes) */
export type GetKinematicsResult = KinematicsData | GetKinematicsResultWithMeshes;

type getKinematics = (
  request: PartialMessage<GetKinematicsRequest>,
  options?: CallOptions,
) => Promise<GetKinematicsResponse>;

/** Get kinematics information using a resource client */
export const getKinematicsFromClient = async function getKinematicsFromClient(
  getKinematicsMethod: getKinematics,
  name: string,
  extra: Struct = Struct.fromJson({}),
  callOptions: CallOptions = {},
): Promise<GetKinematicsResult> {
  const request = new GetKinematicsRequest({
    name,
    extra,
  });

  const response = await getKinematicsMethod(request, callOptions);

  const decoder = new TextDecoder('utf-8');
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  const rawData = decoder.decode(response.kinematicsData);

  let parsedKinematicsData: KinematicsData;
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  if (response.format === KinematicsFileFormat.URDF) {
    try {
      // parseUrdf yields SVA-unit joints/links and kinematic_param_type: 'SVA';
      // retain the raw XML so URDF origin is still knowable via `urdf`.
      parsedKinematicsData = { ...parseUrdf(rawData), urdf: rawData };
    } catch {
      // #978 never-throw fallback: unparseable URDF still returns safely.
      parsedKinematicsData = {
        name,
        kinematic_param_type: 'URDF',
        joints: [],
        links: [],
        urdf: rawData,
      };
    }
  } else if (rawData.length > 0) {
    parsedKinematicsData = JSON.parse(rawData) as KinematicsData;
  } else {
    parsedKinematicsData = {
      name,
      kinematic_param_type: 'UNSPECIFIED',
      joints: [],
      links: [],
    };
  }

  return {
    ...parsedKinematicsData,
    kinematicsData: parsedKinematicsData,
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    meshesByUrdfFilepath: response.meshesByUrdfFilepath,
  };
};

/**
 * Which mesh bytes a GetKinematics call asks for. Without a flag every mesh in the model comes back
 * with its path and no bytes, which keeps a polled response small.
 */
export interface GetKinematicsOptions {
  includeCollisionMeshes?: boolean;
  includeVisualMeshes?: boolean;
}

/**
 * Get the typed kinematic model using a resource client. Link translations are in mm, revolute
 * limits in degrees and prismatic limits in mm.
 *
 * Throws when the response has no model, or one with no links and no joints, which is what a server
 * or module that predates the typed model sends. getKinematicsFromClient still reads the deprecated
 * bytes from those.
 */
export const getKinematicModelFromClient = async function getKinematicModelFromClient(
  getKinematicsMethod: getKinematics,
  name: string,
  options: GetKinematicsOptions = {},
  extra: Struct = Struct.fromJson({}),
  callOptions: CallOptions = {},
): Promise<KinematicModel> {
  const request = new GetKinematicsRequest({
    name,
    extra,
    ...options,
  });

  const { model } = await getKinematicsMethod(request, callOptions);

  if (model === undefined || (model.links.length === 0 && model.joints.length === 0)) {
    throw new Error(
      `${name} did not return a kinematic model with any links or joints, its server or module may predate the typed model`,
    );
  }

  return model;
};

type getGeometries = (
  request: PartialMessage<GetGeometriesRequest>,
  options?: CallOptions,
) => Promise<GetGeometriesResponse>;

/** Get geometries information using a resource client */
export const getGeometriesFromClient = async function getGeometriesFromClient(
  getGeometriesMethod: getGeometries,
  name: string,
  extra: Struct = Struct.fromJson({}),
  callOptions: CallOptions = {},
): Promise<Geometry[]> {
  const request = new GetGeometriesRequest({
    name,
    extra,
  });

  const response = await getGeometriesMethod(request, callOptions);
  return response.geometries;
};

type get3DModels = (
  request: PartialMessage<Get3DModelsRequest>,
  options?: CallOptions,
) => Promise<Get3DModelsResponse>;

/** Get the 3D models of a resource using a resource client */
export const get3DModelsFromClient = async function get3DModelsFromClient(
  get3DModelsMethod: get3DModels,
  name: string,
  extra: Struct = Struct.fromJson({}),
  callOptions: CallOptions = {},
): Promise<Record<string, Mesh>> {
  const request = new Get3DModelsRequest({
    name,
    extra,
  });

  const response = await get3DModelsMethod(request, callOptions);
  return response.models;
};

type getStatus = (
  request: PartialMessage<GetStatusRequest>,
  options?: CallOptions,
) => Promise<GetStatusResponse>;

/** Get the status of a resource using a resource client */
export const getStatusFromClient = async function getStatusFromClient(
  getStatusMethod: getStatus,
  name: string,
  options: Options = {},
  callOptions: CallOptions = {},
): Promise<JsonValue> {
  const request = new GetStatusRequest({ name });
  options.requestLogger?.(request);
  const response = await getStatusMethod(request, callOptions);
  const result = response.result?.toJson();
  if (result === undefined) {
    return {};
  }
  return result;
};
