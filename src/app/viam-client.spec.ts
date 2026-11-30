// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RobotPart } from '../gen/app/v1/app_pb';
import { createRobotClient } from '../robot/dial';
import { AppClient } from './app-client';
import { BillingClient } from './billing-client';
import { DataClient } from './data-client';
import { MlTrainingClient } from './ml-training-client';
import { ProvisioningClient } from './provisioning-client';
import { createViamClient, type ViamClientOptions } from './viam-client';
import { createViamTransport, type AccessToken, type Credential } from './viam-transport';
vi.mock('./viam-transport', async (actualImport) => {
  // eslint-disable-next-line @typescript-eslint/consistent-type-imports
  const actual = await actualImport<typeof import('./viam-transport')>();
  return {
    ...actual,
    createViamTransport: vi.fn().mockReturnValue(() => undefined),
  };
});
vi.mock('../robot/dial', () => {
  return { createRobotClient: vi.fn() };
});

describe('ViamClient', () => {
  let options: ViamClientOptions | undefined;

  const defaultServiceHost = 'https://app.viam.com';
  const testCredential: Credential = {
    authEntity: 'test-auth-entity',
    type: 'api-key',
    payload: 'testApiKey',
  };
  const testAccessToken: AccessToken = {
    type: 'access-token',
    payload: 'testAccessToken',
  };

  const subject = async () => createViamClient(options!);

  beforeEach(() => {
    options = undefined;
  });

  it('create client with an api key credential', async () => {
    options = { credentials: testCredential };
    const client = await subject();
    expect(createViamTransport).toHaveBeenCalledWith(defaultServiceHost, testCredential);
    expect(client.appClient).toBeInstanceOf(AppClient);
    expect(client.dataClient).toBeInstanceOf(DataClient);
    expect(client.mlTrainingClient).toBeInstanceOf(MlTrainingClient);
    expect(client.provisioningClient).toBeInstanceOf(ProvisioningClient);
    expect(client.billingClient).toBeInstanceOf(BillingClient);
  });

  it('create client with an api key credential and a custom service host', async () => {
    const serviceHost = 'https://test.service.host';
    options = { serviceHost, credentials: testCredential };
    const client = await subject();

    expect(createViamTransport).toHaveBeenCalledWith(serviceHost, testCredential);
    expect(client.appClient).toBeInstanceOf(AppClient);
    expect(client.dataClient).toBeInstanceOf(DataClient);
    expect(client.mlTrainingClient).toBeInstanceOf(MlTrainingClient);
    expect(client.provisioningClient).toBeInstanceOf(ProvisioningClient);
    expect(client.billingClient).toBeInstanceOf(BillingClient);
  });

  it('create client with an access token', async () => {
    options = { credentials: testAccessToken };
    const client = await subject();

    expect(createViamTransport).toHaveBeenCalledWith(defaultServiceHost, testAccessToken);
    expect(client.appClient).toBeInstanceOf(AppClient);
    expect(client.dataClient).toBeInstanceOf(DataClient);
    expect(client.mlTrainingClient).toBeInstanceOf(MlTrainingClient);
    expect(client.provisioningClient).toBeInstanceOf(ProvisioningClient);
    expect(client.billingClient).toBeInstanceOf(BillingClient);
  });

  describe('ViamClient.connectToMachine', () => {
    it('errors if neither host nor id are provided', async () => {
      options = { credentials: testCredential };
      const client = await subject();
      await expect(async () => client.connectToMachine({})).rejects.toThrow('must be provided');
    });

    it('errors if no main part found', async () => {
      options = { credentials: testCredential };
      const client = await subject();

      const getRobotPartsMock = vi.fn().mockImplementation(() => []);
      AppClient.prototype.getRobotParts = getRobotPartsMock;

      await expect(async () =>
        client.connectToMachine({ id: 'test-machine-uuid' }),
      ).rejects.toThrow('not find a main part');
    });

    it('gets main part address', async () => {
      const MAIN_PART = new RobotPart({
        mainPart: true,
        fqdn: 'main.part.fqdn',
      });

      const robotParts = [MAIN_PART];

      for (let i = 0; i < 1000; i++) {
        const part = new RobotPart({
          mainPart: false,
        });
        robotParts.push(part);
      }
      robotParts.sort(() => Math.random() - 0.5);

      const getRobotPartsMock = vi.fn().mockImplementation(() => robotParts);
      AppClient.prototype.getRobotParts = getRobotPartsMock;

      options = { credentials: testCredential };
      const client = await subject();
      await client.connectToMachine({ id: 'test-machine-uuid' });

      expect(getRobotPartsMock).toHaveBeenCalledWith('test-machine-uuid');
      expect(createRobotClient).toHaveBeenCalledWith(
        expect.objectContaining({ host: MAIN_PART.fqdn }),
      );
    });

    it('passes an api key credential through to the robot client', async () => {
      options = { credentials: testCredential };
      const client = await subject();
      await client.connectToMachine({ host: 'test.machine.host' });

      expect(createRobotClient).toHaveBeenLastCalledWith(
        expect.objectContaining({
          host: 'test.machine.host',
          credentials: testCredential,
        }),
      );
    });

    it('passes an access token through to the robot client', async () => {
      options = { credentials: testAccessToken };
      const client = await subject();
      await client.connectToMachine({ host: 'test.machine.host' });

      expect(createRobotClient).toHaveBeenLastCalledWith(
        expect.objectContaining({
          host: 'test.machine.host',
          credentials: testAccessToken,
        }),
      );
    });

    it('passes an access token provider to the robot client so reconnects get fresh tokens', async () => {
      const provider = {
        type: 'access-token-provider' as const,
        getAccessToken: vi.fn(() => 'providedToken'),
      };
      options = { credentials: provider };
      const client = await subject();
      await client.connectToMachine({ host: 'test.machine.host' });

      expect(createRobotClient).toHaveBeenLastCalledWith(
        expect.objectContaining({ host: 'test.machine.host', credentials: provider }),
      );
      // The robot client asks for tokens itself, at each dial.
      expect(provider.getAccessToken).not.toHaveBeenCalled();
    });

    it('errors if no address could be found', async () => {
      options = { credentials: testCredential };
      const client = await subject();

      const MAIN_PART = new RobotPart({
        mainPart: true,
      });
      const robotParts = [MAIN_PART];
      const getRobotPartsMock = vi.fn().mockImplementation(() => robotParts);
      AppClient.prototype.getRobotParts = getRobotPartsMock;

      await expect(async () =>
        client.connectToMachine({ id: 'test-machine-uuid' }),
      ).rejects.toThrow('not provided and could not be obtained');
    });
  });
});
