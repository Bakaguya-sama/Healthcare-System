export const AUTH_SESSION_ACCESS = Symbol('AUTH_SESSION_ACCESS');

export interface AuthSessionAccessPort {
  isActiveSession(userId: string, sessionId: string): Promise<boolean>;
  getActiveFamily(userId: string, sessionId: string): Promise<string | null>;
  isActiveFamily(userId: string, familyId: string): Promise<boolean>;
}
