import type { PlainMessage, Struct } from '@bufbuild/protobuf';
import * as pb from '../../gen/component/inputcontroller/v1/input_controller_pb';
import type { Resource } from '../../types';
import type { Geometry, Mesh } from '../../gen/common/v1/common_pb';

export type InputControllerEvent = PlainMessage<pb.Event>;
export const { Event: InputControllerEvent } = pb;

/** Represents a human interface device like a mouse or keyboard that emits events for controls. */
export interface InputController extends Resource {
  /**
   * Get the geometries of the component in their current configuration.
   *
   * @example
   *
   * ```ts
   * const controller = new VIAM.InputControllerClient(machine, 'my_controller');
   * const geometries = await controller.getGeometries();
   * ```
   *
   * For more information, see [Input Controller
   * API](https://docs.viam.com/reference/apis/components/input-controller/#getgeometries).
   */
  getGeometries: (extra?: Struct) => Promise<Geometry[]>;

  /**
   * Get the 3D models of the component.
   *
   * @example
   *
   * ```ts
   * const controller = new VIAM.InputControllerClient(machine, 'my_controller');
   * const models = await controller.get3DModels();
   * ```
   */
  get3DModels: (extra?: Struct) => Promise<Record<string, Mesh>>;

  /**
   * Returns a list of events representing the last event on each control.
   *
   * @example
   *
   * ```ts
   * const controller = new VIAM.InputControllerClient(machine, 'my_controller');
   *
   * // Get the most recent Event for each Control
   * const recentEvents = await controller.getEvents();
   * console.log('Recent events:', recentEvents);
   * ```
   *
   * For more information, see [Input Controller
   * API](https://docs.viam.com/reference/apis/components/input-controller/#getevents).
   */
  getEvents(extra?: Struct): Promise<InputControllerEvent[]>;

  /**
   * TriggerEvent, where supported, injects an InputControllerEvent into an input controller to
   * (virtually) generate events like button presses or axis movements.
   *
   * @example
   *
   * ```ts
   * const controller = new VIAM.InputControllerClient(machine, 'my_controller');
   *
   * // Create a "Button is Pressed" event for the control BUTTON_START
   * const buttonPressEvent = new VIAM.InputControllerEvent({
   *   time: { seconds: BigInt(Math.floor(Date.now() / 1000)) },
   *   event: 'ButtonPress',
   *   control: 'ButtonStart',
   *   value: 1.0,
   * });
   * // Trigger the event
   * await controller.triggerEvent(buttonPressEvent);
   * ```
   *
   * For more information, see [Input Controller
   * API](https://docs.viam.com/reference/apis/components/input-controller/#triggerevent).
   */
  triggerEvent(event: InputControllerEvent, extra?: Struct): Promise<void>;
}
