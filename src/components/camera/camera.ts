import type { Struct } from '@bufbuild/protobuf';
import type { Timestamp } from '@bufbuild/protobuf';
import type {
  DistortionParameters,
  IntrinsicParameters,
} from '../../gen/component/camera/v1/camera_pb';
import type { Resource } from '../../types';
import type { Geometry, Mesh } from '../../gen/common/v1/common_pb';

export interface Properties {
  /** Whether the camera supports the return of point cloud data. */
  supportsPcd: boolean;
  /** Camera intrinsic parameters, if available. */
  intrinsicParameters?: IntrinsicParameters;
  /** Camera distortion parameters, if available. */
  distortionParameters?: DistortionParameters;
  /** Camera frame rate parameters, if available. */
  frameRate?: number;
}

export interface NamedImage {
  sourceName: string;
  image: Uint8Array;
  mimeType: string;
}

export interface ResponseMetadata {
  capturedAt: Timestamp;
}

export type MimeType =
  | ''
  | 'image/vnd.viam.rgba'
  | 'image/vnd.viam.dep'
  | 'image/jpeg'
  | 'image/png'
  | 'pointcloud/pcd'
  | 'unsupported';

/** Represents any physical hardware that can capture frames. */
export interface Camera extends Resource {
  /** Get the geometries of the component in their current configuration */
  getGeometries: (extra?: Struct) => Promise<Geometry[]>;

  /**
   * Get the 3D models of the component.
   *
   * @example
   *
   * ```ts
   * const camera = new VIAM.CameraClient(machine, 'my_camera');
   * const models = await camera.get3DModels();
   * ```
   */
  get3DModels: (extra?: Struct) => Promise<Record<string, Mesh>>;

  /**
   * Return a frame from a camera.
   *
   * @example
   *
   * ```ts
   * const camera = new VIAM.CameraClient(machine, 'my_camera');
   * const images = await camera.getImages();
   * ```
   *
   * @param filterSourceNames - A list of source names to filter the images by. If empty or
   *   undefined, all images will be returned.
   * @param extra - Extra parameters to pass to the camera.
   */
  getImages: (
    filterSourceNames?: string[],
    extra?: Struct,
  ) => Promise<{ images: NamedImage[]; metadata: ResponseMetadata }>;

  /**
   * Return a point cloud from a camera.
   *
   * @example
   *
   * ```ts
   * const camera = new VIAM.CameraClient(machine, 'my_camera');
   * const pointCloud = await camera.getPointCloud();
   * ```
   *
   * For more information, see [Camera
   * API](https://docs.viam.com/reference/apis/components/camera/#getpointcloud).
   */
  getPointCloud: (extra?: Struct) => Promise<Uint8Array>;

  /**
   * Return the camera properties.
   *
   * @example
   *
   * ```ts
   * const camera = new VIAM.CameraClient(machine, 'my_camera');
   * const properties = await camera.getProperties();
   * ```
   *
   * For more information, see [Camera
   * API](https://docs.viam.com/reference/apis/components/camera/#getproperties).
   */
  getProperties: () => Promise<Properties>;
}
