import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import {
  AUTH_SESSION_ACCESS,
  type AuthSessionAccessPort,
} from '../../../../authentication/public-api';
import { UsersService } from '../../../../users/public-api';
import {
  CALL_INVITATIONS,
  type CallInvitation,
  type CallInvitationsPort,
} from '../../ports/call-invitations.port';
import {
  nextCallInvitationStatus,
  type CallInvitationAction,
} from '../../../domain/policies/call-invitation.policy';
import { ConsultationCallService } from './consultation-call.service';

@Injectable()
export class CallInvitationsService {
  constructor(
    @Inject(CALL_INVITATIONS) private readonly calls: CallInvitationsPort,
    @Inject(AUTH_SESSION_ACCESS)
    private readonly sessions: AuthSessionAccessPort,
    private readonly access: ConsultationCallService,
    private readonly users: UsersService,
    private readonly config: ConfigService,
  ) {}

  enabled() {
    return this.config.get<boolean>('RTC_INVITATIONS_ENABLED') === true;
  }

  private async family(userId: string, sid: string) {
    if (!this.enabled())
      throw new ServiceUnavailableException('CALL_INVITATIONS_DISABLED');
    const family = await this.sessions.getActiveFamily(userId, sid);
    if (!family || !(await this.users.isActiveNotificationRecipient(userId)))
      throw new ForbiddenException('CALL_NOT_AUTHORIZED');
    return family;
  }

  async invite(
    consultationId: string,
    userId: string,
    sid: string,
    mode: CallInvitation['mode'],
    key: string,
  ) {
    const family = await this.family(userId, sid);
    const participant = await this.access.authorizeParticipant(
      consultationId,
      userId,
      sid,
    );
    if (!(await this.users.isActiveNotificationRecipient(participant.peerId)))
      throw new ForbiddenException('CALL_PEER_UNAVAILABLE');
    const current = await this.calls.active(participant.consultationId);
    if (current) await this.reconcile(current);
    const now = new Date();
    return this.view(
      await this.calls.create(
        {
          id: randomBytes(12).toString('hex'),
          consultationId: participant.consultationId,
          callerId: userId,
          calleeId: participant.peerId,
          callerFamily: family,
          mode,
          status: 'ringing',
          version: 1,
          createdAt: now,
          updatedAt: now,
          expiresAt: new Date(now.getTime() + 30_000),
        },
        key,
      ),
    );
  }

  async get(
    consultationId: string,
    userId: string,
    sid: string,
    callId?: string,
  ) {
    await this.family(userId, sid);
    const call = callId
      ? await this.calls.find(callId)
      : await this.calls.active(consultationId);
    if (!call && !callId) {
      await this.access.authorizeParticipant(consultationId, userId, sid);
      return null;
    }
    this.requireParticipant(call, consultationId, userId);
    return this.view(await this.reconcile(call));
  }

  async getFromPush(callId: string, userId: string, sid: string) {
    await this.family(userId, sid);
    const call = await this.calls.find(callId);
    this.requireParticipant(call, call?.consultationId ?? '', userId);
    return this.view(await this.reconcile(call));
  }

  async act(
    consultationId: string,
    id: string,
    userId: string,
    sid: string,
    action: Exclude<CallInvitationAction, 'expire'>,
  ) {
    const family = await this.family(userId, sid);
    const call = await this.calls.find(id);
    this.requireParticipant(call, consultationId, userId);
    const caller = call.callerId === userId;
    if (
      (action === 'cancel' && !caller) ||
      (['accept', 'reject'].includes(action) && caller)
    )
      throw new ForbiddenException('CALL_ACTION_NOT_ALLOWED');
    if (
      (caller && family !== call.callerFamily) ||
      (call.calleeFamily && !caller && family !== call.calleeFamily)
    )
      throw new ForbiddenException('CALL_DEVICE_NOT_AUTHORIZED');
    if (action !== 'end')
      await this.access.authorizeParticipant(consultationId, userId, sid);
    const current = await this.reconcile(call);
    const target = {
      accept: 'accepted',
      reject: 'rejected',
      cancel: 'cancelled',
      end: 'ended',
    } as const;
    if (current.status === target[action]) {
      if (action !== 'accept' || current.calleeFamily === family)
        return this.view(current);
      throw new ConflictException('CALL_ALREADY_ACCEPTED');
    }
    let status: CallInvitation['status'];
    try {
      status = nextCallInvitationStatus({
        status: current.status,
        action,
        actor: caller ? 'caller' : 'callee',
        expiresAt: current.expiresAt,
        now: new Date(),
      });
    } catch {
      throw new ConflictException('CALL_STATE_CHANGED');
    }
    const result = await this.calls.transition(
      current,
      status,
      userId,
      action === 'accept' ? family : undefined,
    );
    if (result) return this.view(result);
    const latest = await this.calls.find(id);
    if (
      latest?.status === target[action] &&
      (action !== 'accept' || latest.calleeFamily === family)
    )
      return this.view(latest);
    throw new ConflictException('CALL_STATE_CHANGED');
  }

  async authorizeMedia(consultationId: string, userId: string, sid: string) {
    if (!this.enabled()) return;
    const family = await this.family(userId, sid);
    const call = await this.calls.active(consultationId.toLowerCase());
    if (!call || ![call.callerId, call.calleeId].includes(userId))
      throw new ForbiddenException('CALL_ACCEPTANCE_REQUIRED');
    const current = await this.reconcile(call);
    const expected =
      current.callerId === userId ? current.callerFamily : current.calleeFamily;
    if (current.status !== 'accepted' || family !== expected)
      throw new ForbiddenException('CALL_ACCEPTANCE_REQUIRED');
    return current.id;
  }

  async reconcileById(id: string) {
    const call = await this.calls.find(id);
    return call && this.reconcile(call);
  }

  async reconcileConsultation(consultationId: string) {
    const active = await this.calls.active(consultationId);
    if (active) await this.reconcile(active);
  }

  private async reconcile(call: CallInvitation) {
    if (call.status !== 'ringing' && call.status !== 'accepted') return call;
    const now = new Date();
    const expired = call.status === 'ringing' && now >= call.expiresAt;
    const eligible =
      !expired &&
      (await this.access.isCallEligible(
        call.consultationId,
        call.callerId,
        call.calleeId,
      ));
    const callerActive =
      eligible &&
      (await this.sessions.isActiveFamily(call.callerId, call.callerFamily));
    const calleeActive =
      callerActive &&
      (call.status === 'ringing' ||
        (!!call.calleeFamily &&
          (await this.sessions.isActiveFamily(
            call.calleeId,
            call.calleeFamily,
          ))));
    if (calleeActive) return call;
    const status = expired
      ? 'expired'
      : call.status === 'accepted'
        ? 'ended'
        : 'cancelled';
    return (
      (await this.calls.transition(call, status, 'system')) ??
      (await this.calls.find(call.id)) ??
      call
    );
  }

  private requireParticipant(
    call: CallInvitation | null,
    consultationId: string,
    userId: string,
  ): asserts call is CallInvitation {
    if (
      !call ||
      call.consultationId !== consultationId ||
      ![call.callerId, call.calleeId].includes(userId)
    )
      throw new NotFoundException('CALL_NOT_FOUND');
  }

  private async view(call: CallInvitation) {
    const {
      id,
      consultationId,
      callerId,
      calleeId,
      mode,
      status,
      version,
      createdAt,
      expiresAt,
      updatedAt,
    } = call;
    const caller = await this.callerDisplay(call);
    return {
      id,
      consultationId,
      callerId,
      calleeId,
      mode,
      status,
      version,
      createdAt,
      expiresAt,
      updatedAt,
      ...caller,
    };
  }

  async callerDisplay(call: CallInvitation) {
    const profile = await this.users.findById(call.callerId).catch(() => null);
    const callerRole =
      profile?.role === 'doctor'
        ? 'doctor'
        : profile?.role === 'patient'
          ? 'patient'
          : undefined;
    const callerName =
      callerRole && typeof profile?.fullName === 'string'
        ? profile.fullName
            .replace(/[\p{Cc}\p{Cf}]/gu, '')
            .trim()
            .slice(0, 80) || undefined
        : undefined;
    return { callerName, callerRole };
  }
}
