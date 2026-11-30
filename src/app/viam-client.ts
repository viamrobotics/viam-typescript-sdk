import type { Transport } from '@connectrpc/connect';
import { type RobotClient } from '../robot';
import { createRobotClient } from '../robot/dial';
import { AppClient } from './app-client';
import { BillingClient } from './billing-client';
import { DataClient } from './data-client';
import { MlTrainingClient } from './ml-training-client';
import { ProvisioningClient } from './provisioning-client';
import { createViamTransport, type AccessTokenProvider, type Credentials } from './viam-transport';

export interface ViamClientOptions {
  serviceHost?: string;
  credentials: Credentials | AccessTokenProvider;
}

/** Instantiate a connected gRPC client that interfaces with Viam app. */
export const createViamClient = async ({
  serviceHost = 'https://app.viam.com',
  credentials,
}: ViamClientOptions): Promise<ViamClient> => {
  const transport = await createViamTransport(serviceHost, credentials);
  return new ViamClient(transport, credentials);
};

interface ViamClientMachineConnectionOpts {
  host?: string;
  id?: string;
}

/** A gRPC client for method calls to Viam app. */
export class ViamClient {
  private transport: Transport;
  private credentials: Credentials | AccessTokenProvider;

  public readonly dataClient: DataClient;
  public readonly appClient: AppClient;
  public readonly mlTrainingClient: MlTrainingClient;
  public readonly provisioningClient: ProvisioningClient;
  public readonly billingClient: BillingClient;

  constructor(transport: Transport, credentials: Credentials | AccessTokenProvider) {
    this.transport = transport;
    this.credentials = credentials;

    this.dataClient = new DataClient(this.transport);
    this.appClient = new AppClient(this.transport);
    this.mlTrainingClient = new MlTrainingClient(this.transport);
    this.provisioningClient = new ProvisioningClient(this.transport);
    this.billingClient = new BillingClient(this.transport);
  }

  async getRobotSecretFromHost(host: string): Promise<string | undefined> {
    const firstHalf = host.split('.viam.');
    const locationSplit = firstHalf[0]?.split('.');
    if (locationSplit !== undefined) {
      const locationId = locationSplit.at(-1);
      if (locationId === undefined) {
        return undefined;
      }
      const name = host.split('.').at(0);
      if (name !== undefined) {
        const resp = await this.appClient.getRobotPartByNameAndLocation(name, locationId);
        return resp.part?.secret;
      }
    }
    return undefined;
  }

  public async connectToMachine({
    host,
    id,
  }: ViamClientMachineConnectionOpts): Promise<RobotClient> {
    if (!(host ?? '') && !(id ?? '')) {
      throw new Error('Either a machine address or ID must be provided');
    }
    let address = host ?? '';

    // Get address if only ID was provided
    if ((id ?? '') && !address) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      const parts = await this.appClient.getRobotParts(id!);
      const mainPart = parts.find((part) => part.mainPart);
      if (!mainPart) {
        throw new Error(`Could not find a main part for the machine with UUID: ${id}`);
      }
      address = mainPart.fqdn;
    }

    if (!address) {
      throw new Error('Host was not provided and could not be obtained from the machine ID');
    }

    return createRobotClient({
      host: address,
      // Robot dialing takes a fixed token, so a provider is resolved once, here.
      credentials:
        this.credentials.type === 'access-token-provider'
          ? { type: 'access-token', payload: await this.credentials.getAccessToken() }
          : this.credentials,
      signalingAddress: 'https://app.viam.com:443',
      reconnectMaxAttempts: 1,
    });
  }
}
