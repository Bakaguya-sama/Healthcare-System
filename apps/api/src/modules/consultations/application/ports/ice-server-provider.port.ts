export const ICE_SERVER_PROVIDER = Symbol('ICE_SERVER_PROVIDER');

export interface IceServerConfiguration {
  iceServers: Array<{ urls: string[]; username?: string; credential?: string }>;
  expiresAt: string | null;
}

export interface IceServerProvider {
  getIceServers(actorId: string): IceServerConfiguration;
}
