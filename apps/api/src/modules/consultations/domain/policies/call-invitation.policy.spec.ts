import { nextCallInvitationStatus } from './call-invitation.policy';

describe('call invitation transitions', () => {
  const expiresAt = new Date('2030-01-01T00:00:30Z');
  const before = new Date('2030-01-01T00:00:29Z');
  it('allows only the callee to accept a ringing invitation before expiry', () => {
    expect(
      nextCallInvitationStatus({
        status: 'ringing',
        action: 'accept',
        actor: 'callee',
        expiresAt,
        now: before,
      }),
    ).toBe('accepted');
    expect(() =>
      nextCallInvitationStatus({
        status: 'ringing',
        action: 'accept',
        actor: 'caller',
        expiresAt,
        now: before,
      }),
    ).toThrow('INVALID_CALL_INVITATION_TRANSITION');
    expect(() =>
      nextCallInvitationStatus({
        status: 'ringing',
        action: 'accept',
        actor: 'callee',
        expiresAt,
        now: expiresAt,
      }),
    ).toThrow('CALL_INVITATION_EXPIRED');
  });
  it('allows system expiry at the boundary and rejects replay after acceptance', () => {
    expect(
      nextCallInvitationStatus({
        status: 'ringing',
        action: 'expire',
        actor: 'system',
        expiresAt,
        now: expiresAt,
      }),
    ).toBe('expired');
    expect(() =>
      nextCallInvitationStatus({
        status: 'accepted',
        action: 'accept',
        actor: 'callee',
        expiresAt,
        now: before,
      }),
    ).toThrow('INVALID_CALL_INVITATION_TRANSITION');
  });
});
