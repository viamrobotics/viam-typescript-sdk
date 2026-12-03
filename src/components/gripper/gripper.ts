import type { Struct } from '@bufbuild/protobuf';
import type { Resource } from '../../types';
import type { Geometry } from '../../gen/common/v1/common_pb';
import * as gripperApi from '../../gen/component/gripper/v1/gripper_pb';

export type GripperProperties = gripperApi.GetPropertiesResponse;

export const { GetPropertiesResponse: GripperProperties } = gripperApi;

/** Represents a physical robotic gripper. */
export interface Gripper extends Resource {
  /**
   * Get the geometries of the component in their current configuration.
   *
   * @example
   *
   * ```ts
   * const gripper = new VIAM.GripperClient(machine, 'my_gripper');
   *
   * // Get the geometries of this component
   * const geometries = await gripper.getGeometries();
   * console.log('Geometries:', geometries);
   * ```
   *
   * For more information, see [Gripper
   * API](https://docs.viam.com/reference/apis/components/gripper/#getgeometries).
   */
  getGeometries: (extra?: Struct) => Promise<Geometry[]>;

  /**
   * Open a gripper of the underlying robot.
   *
   * @example
   *
   * ```ts
   * const gripper = new VIAM.GripperClient(machine, 'my_gripper');
   *
   * // Open the gripper
   * await gripper.open();
   * ```
   *
   * For more information, see [Gripper
   * API](https://docs.viam.com/reference/apis/components/gripper/#open).
   */
  open: (extra?: Struct) => Promise<void>;

  /**
   * Request a gripper of the underlying robot to grab.
   *
   * @example
   *
   * ```ts
   * const gripper = new VIAM.GripperClient(machine, 'my_gripper');
   *
   * // Close the gripper to grab
   * await gripper.grab();
   * ```
   *
   * For more information, see [Gripper
   * API](https://docs.viam.com/reference/apis/components/gripper/#grab).
   */
  grab: (extra?: Struct) => Promise<void>;

  /**
   * Stop a robot's gripper.
   *
   * @example
   *
   * ```ts
   * const gripper = new VIAM.GripperClient(machine, 'my_gripper');
   *
   * // Stop the gripper's current motion
   * await gripper.stop();
   * ```
   *
   * For more information, see [Gripper
   * API](https://docs.viam.com/reference/apis/components/gripper/#stop).
   */
  stop: (extra?: Struct) => Promise<void>;

  /**
   * Report if the gripper is in motion.
   *
   * @example
   *
   * ```ts
   * const gripper = new VIAM.GripperClient(machine, 'my_gripper');
   *
   * // Check if the gripper is currently moving
   * const moving = await gripper.isMoving();
   * console.log('Gripper is moving:', moving);
   * ```
   *
   * For more information, see [Gripper
   * API](https://docs.viam.com/reference/apis/components/gripper/#ismoving).
   */
  isMoving: () => Promise<boolean>;

  /**
   * Get information about whether the gripper is currently holding onto an object.
   *
   * @example
   *
   * ```ts
   * const gripper = new VIAM.GripperClient(machine, 'my_gripper');
   *
   * // Check if the gripper is holding something
   * const holding = await gripper.isHoldingSomething();
   * console.log('Gripper is holding something:', holding);
   * ```
   *
   * For more information, see [Gripper
   * API](https://docs.viam.com/reference/apis/components/gripper/#isholdingsomething).
   */
  isHoldingSomething: (extra?: Struct) => Promise<boolean>;

  /**
   * Move the gripper to a normalized opening and block until the move finishes. The scale runs from
   * 0.0, fully closed (where `grab` goes), to 1.0, fully open (where `open` goes). NaN, infinite
   * and out-of-range values are rejected with an InvalidArgument error. Grippers that do not
   * support percent open fall back to `grab` or `open` on the server.
   *
   * @example
   *
   * ```ts
   * const gripper = new VIAM.GripperClient(machine, 'my_gripper');
   *
   * // Open the gripper halfway
   * await gripper.setPercentOpen(0.5);
   * ```
   *
   * For more information, see [Gripper
   * API](https://docs.viam.com/reference/apis/components/gripper/#setpercentopen).
   *
   * @param percentOpen - The opening to move to, from 0.0 (fully closed) to 1.0 (fully open).
   */
  setPercentOpen: (percentOpen: number, extra?: Struct) => Promise<void>;

  /**
   * Get the measured opening of the gripper on the same scale as `setPercentOpen`: 0.0 is fully
   * closed and 1.0 is fully open. Returns an Unimplemented error if the gripper does not support
   * percent open.
   *
   * @example
   *
   * ```ts
   * const gripper = new VIAM.GripperClient(machine, 'my_gripper');
   *
   * // Get how far open the gripper is
   * const percentOpen = await gripper.getPercentOpen();
   * console.log('Gripper percent open:', percentOpen);
   * ```
   *
   * For more information, see [Gripper
   * API](https://docs.viam.com/reference/apis/components/gripper/#getpercentopen).
   */
  getPercentOpen: (extra?: Struct) => Promise<number>;

  /**
   * Get the properties of the gripper, including whether it supports `setPercentOpen` and
   * `getPercentOpen`.
   *
   * @example
   *
   * ```ts
   * const gripper = new VIAM.GripperClient(machine, 'my_gripper');
   *
   * // Check if the gripper supports percent open
   * const properties = await gripper.getProperties();
   * console.log('Percent open supported:', properties.percentOpenSupported);
   * ```
   *
   * For more information, see [Gripper
   * API](https://docs.viam.com/reference/apis/components/gripper/#getproperties).
   */
  getProperties: (extra?: Struct) => Promise<GripperProperties>;

  /**
   * Get the current input values of the gripper.
   *
   * @example
   *
   * ```ts
   * const gripper = new VIAM.GripperClient(machine, 'my_gripper');
   *
   * // Get the current inputs of the gripper
   * const inputs = await gripper.getCurrentInputs();
   * console.log('Current inputs:', inputs);
   * ```
   */
  getCurrentInputs: (extra?: Struct) => Promise<number[]>;

  /**
   * Move the gripper to the given input values.
   *
   * @example
   *
   * ```ts
   * const gripper = new VIAM.GripperClient(machine, 'my_gripper');
   *
   * // Move the gripper to specific input values
   * await gripper.goToInputs([0.5]);
   * ```
   *
   * @param values - The input values to move the gripper to.
   */
  goToInputs: (values: number[], extra?: Struct) => Promise<void>;
}
