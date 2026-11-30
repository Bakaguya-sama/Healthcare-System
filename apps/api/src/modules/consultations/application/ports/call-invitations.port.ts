import type { CallInvitationStatus } from '../../domain/policies/call-invitation.policy';

export const CALL_INVITATIONS = Symbol('CALL_INVITATIONS');
export type CallInvitation = {
  id: string;
  consultationId: string;
  callerId: string;
  calleeId: string;
  callerFamily: string;
  calleeFamily?: string;
  mode: 'audio' | 'video';
  status: CallInvitationStatus;
  version: number;
  createdAt: Date;
  expiresAt: Date;
  updatedAt: Date;
};

export interface CallInvitationsPort {
  create(call: CallInvitation, requestKey: string): Promise<CallInvitation>;
  active(consultationId: string): Promise<CallInvitation | null>;
  find(id: string): Promise<CallInvitation | null>;
  transition(
    call: CallInvitation,
    status: CallInvitationStatus,
    actorId: string,
    family?: string,
  ): Promise<CallInvitation | null>;
}
