export const CONSULTATION_CALL_SIGNALING = Symbol(
  'CONSULTATION_CALL_SIGNALING',
);

export type ConsultationCallSignal = {
  consultationId: string;
  toUserId: string;
  fromUserId: string;
  type: 'peer_joined' | 'ready' | 'offer' | 'answer' | 'ice' | 'leave' | 'end';
  payload?: Record<string, unknown>;
  /** Server-assigned target socket, never supplied by a client. */
  toSocketId?: string;
};

export type RevokedAuthSession = { userId: string; sessionId: string };

/** Application boundary for transient, multi-instance call signaling. */
export interface ConsultationCallSignalingPort {
  setSignalHandler(handler: (signal: ConsultationCallSignal) => void): void;
  setSessionRevocationHandler(
    handler: (event: RevokedAuthSession) => void,
  ): void;
  publishSessionRevoked(event: RevokedAuthSession): Promise<void>;
  claim(
    consultationId: string,
    userId: string,
    socketId: string,
  ): Promise<boolean>;
  heartbeat(
    consultationId: string,
    userId: string,
    socketId: string,
  ): Promise<boolean>;
  release(
    consultationId: string,
    userId: string,
    socketId: string,
  ): Promise<boolean>;
  isPresent(consultationId: string, userId: string): Promise<boolean>;
  getActiveSocketId(
    consultationId: string,
    userId: string,
  ): Promise<string | null>;
  allowSignal(consultationId: string, userId: string): Promise<boolean>;
  publish(signal: ConsultationCallSignal): Promise<void>;
  closeConsultation(
    consultationId: string,
    patientId: string,
    doctorId: string,
    reason: string,
  ): Promise<void>;
}
