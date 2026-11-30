/** Pure invitation transition rules. Persistence must enforce these atomically. */
export type CallInvitationStatus =
  | 'ringing'
  | 'accepted'
  | 'rejected'
  | 'cancelled'
  | 'expired'
  | 'ended';
export type CallInvitationAction =
  | 'accept'
  | 'reject'
  | 'cancel'
  | 'expire'
  | 'end';
export type CallInvitationActor = 'caller' | 'callee' | 'system';

export function nextCallInvitationStatus(input: {
  status: CallInvitationStatus;
  action: CallInvitationAction;
  actor: CallInvitationActor;
  expiresAt: Date;
  now: Date;
}): CallInvitationStatus {
  const { status, action, actor, expiresAt, now } = input;
  if (!Number.isFinite(expiresAt.getTime()) || !Number.isFinite(now.getTime()))
    throw new Error('INVALID_CALL_INVITATION_TIME');
  if (
    action === 'expire' &&
    status === 'ringing' &&
    actor === 'system' &&
    now >= expiresAt
  )
    return 'expired';
  if (status === 'ringing' && now >= expiresAt)
    throw new Error('CALL_INVITATION_EXPIRED');
  if (status === 'ringing' && actor === 'callee' && action === 'accept')
    return 'accepted';
  if (status === 'ringing' && actor === 'callee' && action === 'reject')
    return 'rejected';
  if (status === 'ringing' && actor === 'caller' && action === 'cancel')
    return 'cancelled';
  if (
    status === 'accepted' &&
    action === 'end' &&
    (actor === 'caller' || actor === 'callee' || actor === 'system')
  )
    return 'ended';
  throw new Error('INVALID_CALL_INVITATION_TRANSITION');
}
