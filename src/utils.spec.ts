// @vitest-environment happy-dom

import { Struct } from '@bufbuild/protobuf';
import { describe, expect, it, vi } from 'vitest';
import {
  type DoCommandRequest,
  DoCommandResponse,
  type Get3DModelsRequest,
  Get3DModelsResponse,
  type GetKinematicsRequest,
  GetKinematicsResponse,
  type GetStatusRequest,
  GetStatusResponse,
  JointType,
  KinematicModel,
  KinematicsFileFormat,
  Mesh,
} from './gen/common/v1/common_pb';
import {
  doCommandFromClient,
  get3DModelsFromClient,
  getKinematicModelFromClient,
  getKinematicsFromClient,
  getStatusFromClient,
} from './utils';

const encode = (value: string) => new TextEncoder().encode(value);

describe('doCommandFromClient', () => {
  it('accepts a Struct command', async () => {
    const command = Struct.fromJson({ foo: 'bar' });
    const doCommander = vi.fn().mockResolvedValue(
      new DoCommandResponse({
        result: Struct.fromJson({ result: 'ok' }),
      }),
    );

    const result = await doCommandFromClient(doCommander, 'test', command);

    expect(result).toStrictEqual({ result: 'ok' });
    const [request] = doCommander.mock.calls[0] as [DoCommandRequest];
    expect(request.name).toBe('test');
    expect(request.command?.toJson()).toStrictEqual({ foo: 'bar' });
  });

  it('accepts a plain object and converts it to a Struct', async () => {
    const doCommander = vi.fn().mockResolvedValue(
      new DoCommandResponse({
        result: Struct.fromJson({ result: 'ok' }),
      }),
    );

    const result = await doCommandFromClient(doCommander, 'test', {
      foo: 'bar',
    });

    expect(result).toStrictEqual({ result: 'ok' });
    const [request] = doCommander.mock.calls[0] as [DoCommandRequest];
    expect(request.name).toBe('test');
    expect(request.command?.toJson()).toStrictEqual({ foo: 'bar' });
  });

  it('returns empty object when result is undefined', async () => {
    const doCommander = vi.fn().mockResolvedValue(new DoCommandResponse({}));

    const result = await doCommandFromClient(doCommander, 'test', Struct.fromJson({}));

    expect(result).toStrictEqual({});
  });

  it('calls requestLogger when provided', async () => {
    const doCommander = vi.fn().mockResolvedValue(new DoCommandResponse({}));
    const requestLogger = vi.fn();

    await doCommandFromClient(doCommander, 'test', { foo: 'bar' }, { requestLogger });

    expect(requestLogger).toHaveBeenCalledOnce();
    const [loggedRequest] = requestLogger.mock.calls[0] as [DoCommandRequest];
    expect(loggedRequest.name).toBe('test');
    expect(loggedRequest.command?.toJson()).toStrictEqual({ foo: 'bar' });
  });
});

describe('get3DModelsFromClient', () => {
  it('returns the models and forwards name and extra', async () => {
    const models = {
      base_link: new Mesh({ contentType: 'model/stl', mesh: encode('solid base') }),
    };
    const get3DModelsMethod = vi.fn().mockResolvedValue(new Get3DModelsResponse({ models }));
    const callOptions = { timeoutMs: 1000 };

    const result = await get3DModelsFromClient(
      get3DModelsMethod,
      'test',
      Struct.fromJson({ foo: 'bar' }),
      callOptions,
    );

    expect(result).toStrictEqual(models);
    const [request, options] = get3DModelsMethod.mock.calls[0] as [
      Get3DModelsRequest,
      typeof callOptions,
    ];
    expect(request.name).toBe('test');
    expect(request.extra?.toJson()).toStrictEqual({ foo: 'bar' });
    expect(options).toBe(callOptions);
  });

  it('returns an empty record when the resource has no models', async () => {
    const get3DModelsMethod = vi.fn().mockResolvedValue(new Get3DModelsResponse({}));

    const result = await get3DModelsFromClient(get3DModelsMethod, 'test');

    expect(result).toStrictEqual({});
  });
});

describe('getStatusFromClient', () => {
  it('returns the status as JSON', async () => {
    const getStatusMethod = vi.fn().mockResolvedValue(
      new GetStatusResponse({
        result: Struct.fromJson({ state: 'running' }),
      }),
    );

    const result = await getStatusFromClient(getStatusMethod, 'test');

    expect(result).toStrictEqual({ state: 'running' });
    const [request] = getStatusMethod.mock.calls[0] as [GetStatusRequest];
    expect(request.name).toBe('test');
  });

  it('returns empty object when result is undefined', async () => {
    const getStatusMethod = vi.fn().mockResolvedValue(new GetStatusResponse({}));

    const result = await getStatusFromClient(getStatusMethod, 'test');

    expect(result).toStrictEqual({});
  });

  it('calls requestLogger when provided', async () => {
    const getStatusMethod = vi.fn().mockResolvedValue(new GetStatusResponse({}));
    const requestLogger = vi.fn();

    await getStatusFromClient(getStatusMethod, 'test', { requestLogger });

    expect(requestLogger).toHaveBeenCalledOnce();
    const [loggedRequest] = requestLogger.mock.calls[0] as [GetStatusRequest];
    expect(loggedRequest.name).toBe('test');
  });
});

describe('getKinematicsFromClient', () => {
  it('parses SVA (JSON) kinematics data', async () => {
    const sva = {
      name: 'test',
      kinematic_param_type: 'SVA',
      joints: [{ id: 'j0', type: 'revolute', parent: 'world', max: 90, min: -90 }],
      links: [],
    };
    const getKinematicsMethod = vi.fn().mockResolvedValue(
      new GetKinematicsResponse({
        format: KinematicsFileFormat.SVA,
        kinematicsData: encode(JSON.stringify(sva)),
      }),
    );

    const result = await getKinematicsFromClient(getKinematicsMethod, 'test');

    expect(result).toMatchObject({
      kinematic_param_type: 'SVA',
      joints: [{ id: 'j0', max: 90, min: -90 }],
    });
  });

  it('parses URDF (XML) kinematics data into SVA joints/links', async () => {
    const urdf = `<?xml version="1.0"?>
<robot name="test">
  <link name="base"/>
  <link name="link1"/>
  <joint name="joint1" type="revolute">
    <parent link="base"/>
    <child link="link1"/>
    <origin rpy="0 0 0" xyz="0 0 0.1"/>
    <axis xyz="0 0 1"/>
    <limit lower="-3.14" upper="3.14"/>
  </joint>
</robot>`;
    const getKinematicsMethod = vi.fn().mockResolvedValue(
      new GetKinematicsResponse({
        format: KinematicsFileFormat.URDF,
        kinematicsData: encode(urdf),
      }),
    );

    const result = await getKinematicsFromClient(getKinematicsMethod, 'test');

    expect(result).toMatchObject({
      name: 'test',
      // Parsed URDF is reported as SVA (converted units) so downstream
      // consumers gated on 'SVA' pick up the joint limits.
      kinematic_param_type: 'SVA',
      joints: [{ id: 'joint1', type: 'revolute' }],
      urdf,
    });
    expect((result as { links: unknown[] }).links).toHaveLength(2);
    expect((result as { joints: unknown[] }).joints).toHaveLength(1);

    const [joint] = (result as { joints: { min: number; max: number }[] }).joints;
    // -3.14/3.14 rad -> degrees
    expect(joint?.max).toBeCloseTo(179.909, 3);
    expect(joint?.min).toBeCloseTo(-179.909, 3);
  });

  it('falls back to a raw-XML result when URDF cannot be parsed', async () => {
    const urdf = '<nope/>'; // no <robot> element -> parseUrdf throws
    const getKinematicsMethod = vi.fn().mockResolvedValue(
      new GetKinematicsResponse({
        format: KinematicsFileFormat.URDF,
        kinematicsData: encode(urdf),
      }),
    );

    const result = await getKinematicsFromClient(getKinematicsMethod, 'test');

    expect(result).toMatchObject({
      name: 'test',
      kinematic_param_type: 'URDF',
      joints: [],
      links: [],
      urdf,
    });
  });

  it('returns an empty UNSPECIFIED result when there is no kinematics data', async () => {
    const getKinematicsMethod = vi.fn().mockResolvedValue(
      new GetKinematicsResponse({
        format: KinematicsFileFormat.UNSPECIFIED,
      }),
    );

    const result = await getKinematicsFromClient(getKinematicsMethod, 'test');

    expect(result).toMatchObject({
      name: 'test',
      kinematic_param_type: 'UNSPECIFIED',
      joints: [],
      links: [],
    });
  });
});

describe('getKinematicModelFromClient', () => {
  const typedModel = new KinematicModel({
    name: 'test',
    links: [{ id: 'base', pose: { translation: { x: 0, y: 0, z: 100 } } }],
    joints: [
      {
        id: 'j0',
        parent: 'base',
        type: JointType.REVOLUTE,
        axis: { x: 0, y: 0, z: 1 },
        limits: { min: -90, max: 90, maxVelocity: 180, maxAcceleration: 360 },
      },
    ],
  });

  it('returns the typed model with velocity and acceleration limits', async () => {
    const getKinematicsMethod = vi
      .fn()
      .mockResolvedValue(new GetKinematicsResponse({ model: typedModel }));

    const model = await getKinematicModelFromClient(getKinematicsMethod, 'test');

    expect(model.joints[0]?.limits).toMatchObject({
      min: -90,
      max: 90,
      maxVelocity: 180,
      maxAcceleration: 360,
    });
  });

  it('sends no include flags by default and the ones it is given', async () => {
    const getKinematicsMethod = vi
      .fn()
      .mockResolvedValue(new GetKinematicsResponse({ model: typedModel }));

    await getKinematicModelFromClient(getKinematicsMethod, 'test');
    await getKinematicModelFromClient(getKinematicsMethod, 'test', { includeVisualMeshes: true });

    const [[first], [second]] = getKinematicsMethod.mock.calls as [
      [GetKinematicsRequest],
      [GetKinematicsRequest],
    ];
    expect(first.includeCollisionMeshes).toBe(false);
    expect(first.includeVisualMeshes).toBe(false);
    expect(second.includeCollisionMeshes).toBe(false);
    expect(second.includeVisualMeshes).toBe(true);
  });

  it('throws when the server sends only the deprecated bytes', async () => {
    const getKinematicsMethod = vi.fn().mockResolvedValue(
      new GetKinematicsResponse({
        format: KinematicsFileFormat.SVA,
        kinematicsData: encode('{}'),
      }),
    );

    await expect(getKinematicModelFromClient(getKinematicsMethod, 'test')).rejects.toThrow(
      'test did not return a kinematic model',
    );
  });

  it('throws on a model with no links or joints', async () => {
    const getKinematicsMethod = vi
      .fn()
      .mockResolvedValue(
        new GetKinematicsResponse({ model: new KinematicModel({ name: 'test' }) }),
      );

    await expect(getKinematicModelFromClient(getKinematicsMethod, 'test')).rejects.toThrow(
      'test did not return a kinematic model',
    );
  });
});
