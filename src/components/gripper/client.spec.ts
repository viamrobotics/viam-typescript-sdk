// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createClient, createRouterTransport } from '@connectrpc/connect';
import { GripperService } from '../../gen/component/gripper/v1/gripper_connect';
import {
  GetCurrentInputsResponse,
  type GetPercentOpenRequest,
  GetPercentOpenResponse,
  type GetPropertiesRequest,
  GetPropertiesResponse,
  GoToInputsResponse,
  GrabResponse,
  IsHoldingSomethingResponse,
  IsMovingResponse,
  OpenResponse,
  type SetPercentOpenRequest,
  SetPercentOpenResponse,
  StopResponse,
} from '../../gen/component/gripper/v1/gripper_pb';
import {
  type GetKinematicsRequest,
  GetKinematicsResponse,
  JointType,
  Get3DModelsResponse,
  Mesh,
} from '../../gen/common/v1/common_pb';
import { RobotClient } from '../../robot';
import { GripperClient } from './client';
vi.mock('../../robot');

let gripper: GripperClient;
const testIsMoving = true;
const testIsHoldingSomething = true;
const testCurrentInputs = [0.5, 1];
const testPercentOpen = 0.25;
const testPercentOpenSupported = true;

let capturedSetPercentOpenRequest: SetPercentOpenRequest | undefined;
let capturedGetPercentOpenRequest: GetPercentOpenRequest | undefined;
let capturedGetPropertiesRequest: GetPropertiesRequest | undefined;

let kinematicsRequest: GetKinematicsRequest | undefined;

const testModels = { 'test-mesh': new Mesh({ contentType: 'model/stl' }) };

describe('GripperClient tests', () => {
  beforeEach(() => {
    capturedSetPercentOpenRequest = undefined;
    capturedGetPercentOpenRequest = undefined;
    capturedGetPropertiesRequest = undefined;
    kinematicsRequest = undefined;

    const mockTransport = createRouterTransport(({ service }) => {
      service(GripperService, {
        get3DModels: () => {
          return new Get3DModelsResponse({ models: testModels });
        },
        open: () => {
          return new OpenResponse();
        },
        grab: () => {
          return new GrabResponse({ success: true });
        },
        stop: () => {
          return new StopResponse();
        },
        isMoving: () => {
          return new IsMovingResponse({ isMoving: testIsMoving });
        },
        isHoldingSomething: () => {
          return new IsHoldingSomethingResponse({
            isHoldingSomething: testIsHoldingSomething,
          });
        },
        getCurrentInputs: () => {
          return new GetCurrentInputsResponse({ values: testCurrentInputs });
        },
        goToInputs: () => {
          return new GoToInputsResponse();
        },
        setPercentOpen: (request) => {
          capturedSetPercentOpenRequest = request;
          return new SetPercentOpenResponse();
        },
        getPercentOpen: (request) => {
          capturedGetPercentOpenRequest = request;
          return new GetPercentOpenResponse({ percentOpen: testPercentOpen });
        },
        getProperties: (request) => {
          capturedGetPropertiesRequest = request;
          return new GetPropertiesResponse({
            percentOpenSupported: testPercentOpenSupported,
          });
        },
        getKinematics: (request) => {
          kinematicsRequest = request;
          return new GetKinematicsResponse({
            model: {
              name: request.name,
              joints: [
                {
                  id: 'finger',
                  type: JointType.PRISMATIC,
                  limits: { min: 0, max: 80, maxVelocity: 100 },
                },
              ],
            },
          });
        },
      });
    });

    RobotClient.prototype.createServiceClient = vi
      .fn()
      .mockImplementation(() => createClient(GripperService, mockTransport));

    gripper = new GripperClient(new RobotClient('host'), 'test-gripper');
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('getKinematicModel', async () => {
    const model = await gripper.getKinematicModel({ includeCollisionMeshes: true });

    expect(kinematicsRequest?.name).toBe('test-gripper');
    expect(kinematicsRequest?.includeCollisionMeshes).toBe(true);
    expect(kinematicsRequest?.includeVisualMeshes).toBe(false);

    expect(model.name).toBe('test-gripper');
    expect(model.joints[0]?.limits?.maxVelocity).toBe(100);
  });

  it('open', async () => {
    await expect(gripper.open()).resolves.toBeUndefined();
  });

  it('grab', async () => {
    await expect(gripper.grab()).resolves.toBeUndefined();
  });

  it('stop', async () => {
    await expect(gripper.stop()).resolves.toBeUndefined();
  });

  it('isMoving', async () => {
    await expect(gripper.isMoving()).resolves.toBe(testIsMoving);
  });

  it('isHoldingSomething', async () => {
    await expect(gripper.isHoldingSomething()).resolves.toBe(testIsHoldingSomething);
  });

  it('getCurrentInputs', async () => {
    await expect(gripper.getCurrentInputs()).resolves.toStrictEqual(testCurrentInputs);
  });

  it('goToInputs', async () => {
    await expect(gripper.goToInputs([0.5, 1])).resolves.toBeUndefined();
  });

  it('setPercentOpen', async () => {
    await expect(gripper.setPercentOpen(0.75)).resolves.toBeUndefined();
    expect(capturedSetPercentOpenRequest?.name).toBe('test-gripper');
    expect(capturedSetPercentOpenRequest?.percentOpen).toBe(0.75);
  });

  it('getPercentOpen', async () => {
    await expect(gripper.getPercentOpen()).resolves.toBe(testPercentOpen);
    expect(capturedGetPercentOpenRequest?.name).toBe('test-gripper');
  });

  it('getProperties', async () => {
    await expect(gripper.getProperties()).resolves.toStrictEqual(
      new GetPropertiesResponse({
        percentOpenSupported: testPercentOpenSupported,
      }),
    );
    expect(capturedGetPropertiesRequest?.name).toBe('test-gripper');
  });

  it('get3DModels', async () => {
    await expect(gripper.get3DModels()).resolves.toEqual(testModels);
  });
});
