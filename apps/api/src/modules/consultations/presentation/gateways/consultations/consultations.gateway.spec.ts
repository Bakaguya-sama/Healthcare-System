import { WsException } from '@nestjs/websockets';
import { ConsultationsGateway } from './consultations.gateway';

describe('consultation signaling input', () => {
  const gateway = new ConsultationsGateway(null as never, null as never, null as never, null as never);
  const relay = jest.spyOn(gateway as never, 'relayCallSignal' as never).mockImplementation((() => undefined) as never);
  const socket = {} as never;

  beforeEach(() => relay.mockClear());

  it('forwards only allowed ICE fields', () => {
    gateway.iceCall(socket, {
      consultationId: 'consultation',
      candidate: { candidate: 'synthetic', sdpMid: '0', sdpMLineIndex: 0, extra: 'private' },
    } as never);
    expect(relay).toHaveBeenCalledWith(socket, 'consultation', 'ice', {
      candidate: { candidate: 'synthetic', sdpMid: '0', sdpMLineIndex: 0 },
    });
  });

  it.each([{ sdpMid: 42 }, { sdpMLineIndex: -1 }, { sdpMLineIndex: 65536 }])(
    'rejects invalid ICE metadata %p',
    (metadata) => {
      expect(() => gateway.iceCall(socket, { candidate: { candidate: 'synthetic', ...metadata } } as never)).toThrow(WsException);
      expect(relay).not.toHaveBeenCalled();
    },
  );
});

describe('consultation signaling routing', () => {
  it('delivers only to the locally connected socket holding the recipient lease', async () => {
    const emit = jest.fn();
    const otherEmit = jest.fn();
    const signals = { getActiveSocketId: jest.fn().mockResolvedValue('peer-socket') };
    const access = { authorizeParticipant: jest.fn().mockResolvedValue({}) };
    const gateway = new ConsultationsGateway(null as never, null as never, access as never, signals as never);
    gateway.server = { sockets: new Map([
      ['peer-socket', { userId: 'peer', sessionId: 'session', emit }],
      ['other-tab', { userId: 'peer', emit: otherEmit }],
    ]) } as never;
    const route = (gateway as unknown as { emitCallSignal(signal: unknown): Promise<void> }).emitCallSignal.bind(gateway);
    const signal = { consultationId: 'consultation', fromUserId: 'actor', toUserId: 'peer', toSocketId: 'peer-socket', type: 'offer', payload: { description: { type: 'offer', sdp: 'synthetic' } } };
    await route(signal);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(otherEmit).not.toHaveBeenCalled();
    signals.getActiveSocketId.mockResolvedValue('other-tab');
    await route(signal);
    expect(emit).toHaveBeenCalledTimes(1);
    await route({ ...signal, toUserId: 'different-user' });
    expect(emit).toHaveBeenCalledTimes(1);
    signals.getActiveSocketId.mockResolvedValue('peer-socket');
    access.authorizeParticipant.mockRejectedValueOnce(new Error('revoked'));
    await route(signal);
    expect(emit).toHaveBeenCalledTimes(1);
  });
});
