import { DeliverCallInvitation } from './deliver-call-invitation.service';

describe('DeliverCallInvitation', () => {
  const ringing = {
    id: 'synthetic-call',
    consultationId: 'synthetic-consultation',
    callerId: 'caller',
    calleeId: 'callee',
    status: 'ringing',
    version: 1,
    expiresAt: new Date(Date.now() + 30_000),
    updatedAt: new Date(),
  };

  function harness(call: typeof ringing) {
    const reconcileById = jest.fn().mockResolvedValue(call);
    const publish = jest.fn().mockResolvedValue(undefined);
    const send = jest.fn().mockResolvedValue(undefined);
    const service = new DeliverCallInvitation(
      { enabled: () => true, reconcileById, callerDisplay: async () => ({ callerName: 'Test Doctor', callerRole: 'doctor' }) } as never,
      { publish } as never,
      { send } as never,
      { get: () => true } as never,
    );
    return { service, publish, send, reconcileById };
  }

  it('sends a minimal Android invitation and stops sending it after the state changes', async () => {
    const { service, send, publish, reconcileById } = harness(ringing);
    await service.deliver('consultation.call.invited.v1', ringing.id);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith('callee', {
      type: 'consultation_call_invitation.v1',
      callId: ringing.id,
      version: '1',
      expiresAt: ringing.expiresAt.toISOString(),
      callerName: 'Test Doctor',
      callerRole: 'doctor',
    }, ringing.expiresAt, expect.any(Function));
    reconcileById.mockResolvedValue({ ...ringing, version: 2, status: 'accepted' });
    const stillCurrent = send.mock.calls[0][3] as () => Promise<boolean>;
    await expect(stillCurrent()).resolves.toBe(false);
    send.mockClear();
    await service.deliver('consultation.call.invited.v1', ringing.id);
    expect(send).not.toHaveBeenCalled();
  });

  it('publishes a state update with no display name after cancellation', async () => {
    const { service, send } = harness({ ...ringing, version: 2, status: 'cancelled' });
    await service.deliver('consultation.call.changed.v1', ringing.id);
    expect(send).toHaveBeenCalledWith('callee', {
      type: 'consultation_call_state.v1',
      callId: ringing.id,
      version: '2',
      status: 'cancelled',
    }, expect.any(Date), expect.any(Function), 'normal');
  });
});
