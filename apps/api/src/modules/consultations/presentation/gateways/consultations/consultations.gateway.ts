import { Inject, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';
import { Namespace, Socket } from 'socket.io';
import { ConsultationHeartbeatService } from '../../../application/services/consultations/consultation-heartbeat.service';
import {
  ConsultationCallService,
  ConsultationCallSessionRevokedError,
} from '../../../application/services/consultations/consultation-call.service';
import {
  CONSULTATION_CALL_SIGNALING,
  type ConsultationCallSignal,
  type ConsultationCallSignalingPort,
} from '../../../application/ports/consultation-call-signaling.port';

export type ConsultationChangedAction =
  | 'created'
  | 'updated'
  | 'accepted'
  | 'declined'
  | 'started'
  | 'completed'
  | 'no_show'
  | 'cancelled'
  | 'checked_in'
  | 'called';

interface AuthSocket extends Socket {
  userId: string;
  sessionId?: string;
}

type CallSignalType = 'ready' | 'offer' | 'answer' | 'ice';

@WebSocketGateway({ namespace: '/consultations' })
export class ConsultationsGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(ConsultationsGateway.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly heartbeats: ConsultationHeartbeatService,
    private readonly callAccess: ConsultationCallService,
    @Inject(CONSULTATION_CALL_SIGNALING)
    private readonly callSignals: ConsultationCallSignalingPort,
  ) {}

  @WebSocketServer()
  server!: Namespace;

  afterInit() {
    this.callSignals.setSignalHandler((signal) => {
      void this.emitCallSignal(signal).catch(() =>
        this.logger.warn('Unable to route consultation call signal'),
      );
    });
    this.callSignals.setSessionRevocationHandler((event) => {
      void this.endCallsForRevokedSession(event.userId, event.sessionId).catch(
        () => {
          this.logger.warn('Unable to close calls for a revoked session');
        },
      );
    });
    this.logger.log('Consultations gateway initialized');
  }

  async handleConnection(client: AuthSocket) {
    const authToken =
      typeof client.handshake.auth?.token === 'string'
        ? client.handshake.auth.token
        : '';
    const headerToken = client.handshake.headers.authorization?.split(' ')[1];
    const token = authToken || headerToken;
    if (!token) return client.disconnect();

    try {
      const payload = await this.jwtService.verifyAsync(token);
      if (!payload.sub) return client.disconnect();
      client.userId = payload.sub;
      client.sessionId =
        typeof payload.sid === 'string' ? payload.sid : undefined;
      client.data.sessionId = client.sessionId;
      client.join(`user_${client.userId}_consultations`);
    } catch {
      this.logger.warn('Consultation socket authentication failed');
      client.disconnect();
    }
  }

  async handleDisconnect(client: AuthSocket) {
    if (client.userId) client.leave(`user_${client.userId}_consultations`);
    const calls = client.data.callConsultationIds as Set<string> | undefined;
    if (!calls || !client.userId) return;
    for (const consultationId of calls) {
      try {
        const participant = await this.callAccess.authorizeParticipant(
          consultationId,
          client.userId,
          client.sessionId ?? '',
        );
        await this.callSignals.release(
          consultationId,
          client.userId,
          client.id,
        );
        await this.callSignals.publish({
          consultationId,
          fromUserId: client.userId,
          toUserId: participant.peerId,
          type: 'leave',
        });
      } catch {
        // The database/session may already be unavailable or revoked; Redis TTL cleans the lease.
        await this.callSignals
          .release(consultationId, client.userId, client.id)
          .catch(() => false);
      }
    }
    calls.clear();
  }

  @SubscribeMessage('call.v1.join')
  async joinCall(
    @ConnectedSocket() client: AuthSocket,
    @MessageBody() body: { consultationId?: string },
  ) {
    const consultationId = this.requireConsultationId(body?.consultationId);
    const participant = await this.authorizeCall(client, consultationId);
    if (!(await this.callSignals.allowSignal(consultationId, client.userId)))
      throw new WsException('Call signal rate limit exceeded');
    const acquired = await this.callSignals.claim(
      consultationId,
      client.userId,
      client.id,
    );
    if (!acquired)
      throw new WsException(
        'This account already has an active device in the call',
      );
    const calls =
      (client.data.callConsultationIds as Set<string> | undefined) ??
      new Set<string>();
    calls.add(consultationId);
    client.data.callConsultationIds = calls;
    try {
      const relay = await this.callAccess.getIceServers(
        consultationId,
        client.userId,
        client.sessionId!,
      );
      if (
        await this.callSignals.isPresent(consultationId, participant.peerId)
      ) {
        await this.callSignals.publish({
          consultationId,
          fromUserId: client.userId,
          toUserId: participant.peerId,
          type: 'peer_joined',
        });
      }
      return {
        version: 1,
        consultationId,
        iceServers: relay.data.iceServers,
        relayCredentialExpiresAt: relay.data.expiresAt,
      };
    } catch (error) {
      await this.callSignals.release(consultationId, client.userId, client.id);
      calls.delete(consultationId);
      if (error instanceof WsException) throw error;
      throw new WsException('Consultation call is unavailable');
    }
  }

  @SubscribeMessage('call.v1.heartbeat')
  async heartbeatCall(
    @ConnectedSocket() client: AuthSocket,
    @MessageBody() body: { consultationId?: string },
  ) {
    const consultationId = this.requireConsultationId(body?.consultationId);
    await this.authorizeCall(client, consultationId);
    if (
      !(client.data.callConsultationIds as Set<string> | undefined)?.has(
        consultationId,
      ) ||
      !(await this.callSignals.heartbeat(
        consultationId,
        client.userId,
        client.id,
      ))
    ) {
      throw new WsException('Call session expired; join again');
    }
    return { version: 1, consultationId, renewed: true };
  }

  @SubscribeMessage('call.v1.ready')
  readyCall(
    @ConnectedSocket() client: AuthSocket,
    @MessageBody() body: { consultationId?: string },
  ) {
    return this.relayCallSignal(client, body?.consultationId, 'ready');
  }

  @SubscribeMessage('call.v1.offer')
  offerCall(
    @ConnectedSocket() client: AuthSocket,
    @MessageBody()
    body: {
      consultationId?: string;
      description?: { type?: string; sdp?: string };
    },
  ) {
    if (
      body?.description?.type !== 'offer' ||
      typeof body.description.sdp !== 'string' ||
      !body.description.sdp ||
      body.description.sdp.length > 20_000
    )
      throw new WsException('Invalid call offer');
    return this.relayCallSignal(client, body.consultationId, 'offer', {
      description: { type: 'offer', sdp: body.description.sdp },
    });
  }

  @SubscribeMessage('call.v1.answer')
  answerCall(
    @ConnectedSocket() client: AuthSocket,
    @MessageBody()
    body: {
      consultationId?: string;
      description?: { type?: string; sdp?: string };
    },
  ) {
    if (
      body?.description?.type !== 'answer' ||
      typeof body.description.sdp !== 'string' ||
      !body.description.sdp ||
      body.description.sdp.length > 20_000
    )
      throw new WsException('Invalid call answer');
    return this.relayCallSignal(client, body.consultationId, 'answer', {
      description: { type: 'answer', sdp: body.description.sdp },
    });
  }

  @SubscribeMessage('call.v1.ice')
  iceCall(
    @ConnectedSocket() client: AuthSocket,
    @MessageBody()
    body: {
      consultationId?: string;
      candidate?: {
        candidate?: string;
        sdpMid?: string | null;
        sdpMLineIndex?: number | null;
      };
    },
  ) {
    const candidate = body?.candidate;
    if (
      !candidate ||
      typeof candidate.candidate !== 'string' ||
      candidate.candidate.length > 4_000 ||
      (candidate.sdpMid !== null &&
        candidate.sdpMid !== undefined &&
        (typeof candidate.sdpMid !== 'string' ||
          candidate.sdpMid.length > 32)) ||
      (candidate.sdpMLineIndex !== null &&
        candidate.sdpMLineIndex !== undefined &&
        (!Number.isInteger(candidate.sdpMLineIndex) ||
          candidate.sdpMLineIndex < 0 ||
          candidate.sdpMLineIndex > 65535))
    )
      throw new WsException('Invalid ICE candidate');
    return this.relayCallSignal(client, body.consultationId, 'ice', {
      candidate: {
        candidate: candidate.candidate,
        ...(candidate.sdpMid !== undefined ? { sdpMid: candidate.sdpMid } : {}),
        ...(candidate.sdpMLineIndex !== undefined
          ? { sdpMLineIndex: candidate.sdpMLineIndex }
          : {}),
      },
    });
  }

  @SubscribeMessage('call.v1.leave')
  leaveCall(
    @ConnectedSocket() client: AuthSocket,
    @MessageBody() body: { consultationId?: string },
  ) {
    return this.endCallSocket(client, body?.consultationId, 'leave');
  }

  @SubscribeMessage('call.v1.end')
  endCall(
    @ConnectedSocket() client: AuthSocket,
    @MessageBody() body: { consultationId?: string },
  ) {
    return this.endCallSocket(client, body?.consultationId, 'end');
  }

  private async relayCallSignal(
    client: AuthSocket,
    rawId: string | undefined,
    type: CallSignalType,
    payload?: Record<string, unknown>,
  ) {
    const consultationId = this.requireConsultationId(rawId);
    const participant = await this.authorizeCall(client, consultationId);
    if (
      !(client.data.callConsultationIds as Set<string> | undefined)?.has(
        consultationId,
      ) ||
      !(await this.callSignals.heartbeat(
        consultationId,
        client.userId,
        client.id,
      ))
    )
      throw new WsException('Join the call before sending a signal');
    if (!(await this.callSignals.allowSignal(consultationId, client.userId)))
      throw new WsException('Call signal rate limit exceeded');
    if (!(await this.callSignals.isPresent(consultationId, participant.peerId)))
      throw new WsException('The other participant is not connected');
    await this.callSignals.publish({
      consultationId,
      fromUserId: client.userId,
      toUserId: participant.peerId,
      type,
      payload,
    });
    return { version: 1, consultationId, accepted: true };
  }

  private async endCallSocket(
    client: AuthSocket,
    rawId: string | undefined,
    type: 'leave' | 'end',
  ) {
    const consultationId = this.requireConsultationId(rawId);
    const participant = await this.authorizeCall(client, consultationId);
    if (
      !(client.data.callConsultationIds as Set<string> | undefined)?.delete(
        consultationId,
      )
    )
      throw new WsException('Call is not joined');
    await this.callSignals.release(consultationId, client.userId, client.id);
    await this.callSignals.publish({
      consultationId,
      fromUserId: client.userId,
      toUserId: participant.peerId,
      type,
    });
    return { version: 1, consultationId, ended: true };
  }

  private async authorizeCall(client: AuthSocket, consultationId: string) {
    if (!client.userId || !client.sessionId)
      throw new WsException('Active sign-in session required');
    try {
      return await this.callAccess.authorizeParticipant(
        consultationId,
        client.userId,
        client.sessionId,
      );
    } catch (error) {
      if (error instanceof ConsultationCallSessionRevokedError) {
        const calls = client.data.callConsultationIds as
          | Set<string>
          | undefined;
        const peer = await this.callAccess
          .findPeerForSessionCleanup(consultationId, client.userId)
          .catch(() => null);
        await this.callSignals
          .release(consultationId, client.userId, client.id)
          .catch(() => false);
        calls?.delete(consultationId);
        if (peer)
          await this.callSignals
            .publish({
              consultationId,
              fromUserId: client.userId,
              toUserId: peer.peerId,
              type: 'end',
              payload: { reason: 'session_revoked' },
            })
            .catch(() => undefined);
        client.emit('call.v1.signal', {
          version: 1,
          consultationId,
          type: 'end',
          reason: 'session_revoked',
        });
      }
      throw new WsException('Consultation call is not authorized');
    }
  }

  private requireConsultationId(value?: string) {
    if (!value || !/^[a-f\d]{24}$/i.test(value))
      throw new WsException('Invalid consultation ID');
    return value;
  }

  private async emitCallSignal(signal: ConsultationCallSignal) {
    if (!signal.toSocketId) return;
    const socket = this.server.sockets.get(signal.toSocketId) as
      | AuthSocket
      | undefined;
    if (!socket || socket.userId !== signal.toUserId) return;
    if (signal.type !== 'end') {
      if (
        !socket.sessionId ||
        (await this.callSignals.getActiveSocketId(
          signal.consultationId,
          signal.toUserId,
        )) !== signal.toSocketId
      )
        return;
      try {
        await this.callAccess.authorizeParticipant(
          signal.consultationId,
          signal.toUserId,
          socket.sessionId,
        );
      } catch {
        return;
      }
      if (
        (await this.callSignals.getActiveSocketId(
          signal.consultationId,
          signal.toUserId,
        )) !== signal.toSocketId
      )
        return;
    }
    socket.emit('call.v1.signal', {
      version: 1,
      consultationId: signal.consultationId,
      type: signal.type,
      fromUserId: signal.fromUserId,
      ...(signal.payload ? { payload: signal.payload } : {}),
    });
  }

  private async endCallsForRevokedSession(userId: string, sessionId: string) {
    const connected = await this.server
      .in(`user_${userId}_consultations`)
      .fetchSockets();
    const sockets = connected as unknown as Array<{
      id: string;
      data: Record<string, unknown>;
      emit: (event: string, payload: unknown) => void;
      disconnect: (force?: boolean) => void;
    }>;
    for (const socket of sockets) {
      if (socket.data.sessionId !== sessionId) continue;
      const callIds = socket.data.callConsultationIds;
      const consultationIds =
        callIds instanceof Set ? ([...callIds] as string[]) : [];
      for (const consultationId of consultationIds) {
        const participant = await this.callAccess
          .findPeerForSessionCleanup(consultationId, userId)
          .catch(() => null);
        await this.callSignals
          .release(consultationId, userId, socket.id)
          .catch(() => false);
        if (participant) {
          await this.callSignals
            .publish({
              consultationId,
              fromUserId: 'system',
              toUserId: participant.peerId,
              type: 'end',
              payload: { reason: 'session_revoked' },
            })
            .catch(() => undefined);
        }
      }
      socket.emit('auth.session.revoked.v1', {
        version: 1,
        action: 'reauthenticate',
      });
      socket.disconnect(true);
    }
  }

  @SubscribeMessage('consultation_heartbeat')
  async recordHeartbeat(
    @ConnectedSocket() client: AuthSocket,
    @MessageBody() payload: { consultationId?: string },
  ) {
    if (!client.userId) throw new WsException('Unauthenticated socket');
    if (!payload?.consultationId) {
      throw new WsException('consultationId is required');
    }
    try {
      return await this.heartbeats.record(
        payload.consultationId,
        client.userId,
      );
    } catch (error: unknown) {
      throw new WsException(
        error instanceof Error ? error.message : 'Heartbeat rejected',
      );
    }
  }

  emitConsultationChanged(payload: {
    action: ConsultationChangedAction;
    consultationId: string;
    patientId: string;
    doctorId: string;
  }) {
    this.server
      .to(`user_${payload.patientId}_consultations`)
      .emit('consultation_changed', payload);
    this.server
      .to(`user_${payload.doctorId}_consultations`)
      .emit('consultation_changed', payload);
    if (
      ['completed', 'declined', 'no_show', 'cancelled'].includes(payload.action)
    ) {
      void this.callSignals
        .closeConsultation(
          payload.consultationId,
          payload.patientId,
          payload.doctorId,
          'consultation_closed',
        )
        .catch(() => {
          this.logger.warn('Unable to publish consultation call end signal');
        });
    }
  }

  emitQueueChanged(payload: {
    consultationId: string;
    patientId: string;
    doctorId: string;
    position: number;
    estimatedWaitMinutes: number | null;
    version: string;
  }) {
    this.server
      .to(`user_${payload.patientId}_consultations`)
      .emit('queue.v1.changed', {
        consultationId: payload.consultationId,
        position: payload.position,
        estimatedWaitMinutes: payload.estimatedWaitMinutes,
        version: payload.version,
      });
    this.server
      .to(`user_${payload.doctorId}_consultations`)
      .emit('queue.v1.changed', {
        consultationId: payload.consultationId,
        position: payload.position,
        estimatedWaitMinutes: payload.estimatedWaitMinutes,
        version: payload.version,
      });
  }

  emitQueueCalled(payload: {
    consultationId: string;
    patientId: string;
    doctorId: string;
    calledAt: Date | string;
  }) {
    const event = {
      consultationId: payload.consultationId,
      calledAt: payload.calledAt,
    };
    this.server
      .to(`user_${payload.patientId}_consultations`)
      .emit('queue.v1.called', event);
    this.server
      .to(`user_${payload.doctorId}_consultations`)
      .emit('queue.v1.called', event);
  }
}
