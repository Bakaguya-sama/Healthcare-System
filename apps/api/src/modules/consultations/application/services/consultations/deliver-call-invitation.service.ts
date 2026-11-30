import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AndroidIncomingCallPush } from '../../../../notifications/public-api';
import {
  CONSULTATION_CALL_SIGNALING,
  type ConsultationCallSignalingPort,
} from '../../ports/consultation-call-signaling.port';
import { CallInvitationsService } from './call-invitations.service';

@Injectable()
export class DeliverCallInvitation {
  constructor(
    private readonly calls: CallInvitationsService,
    @Inject(CONSULTATION_CALL_SIGNALING)
    private readonly signals: ConsultationCallSignalingPort,
    private readonly android: AndroidIncomingCallPush,
    private readonly config: ConfigService,
  ) {}

  async deliver(event: string, id: string) {
    if (!this.calls.enabled()) return;
    const call = await this.calls.reconcileById(id);
    if (!call) return;
    if (event === 'consultation.call.expire.v1')
      return call.status === 'accepted' || call.status === 'ringing';
    if (event === 'consultation.call.invited.v1' && call.status !== 'ringing')
      return;
    await Promise.all(
      [call.callerId, call.calleeId].map((toUserId) =>
        this.signals.publish({
          consultationId: call.consultationId,
          invitationId: call.id,
          fromUserId: 'system',
          toUserId,
          type: 'invitation_changed',
        }),
      ),
    );
    if (
      this.config.get<boolean>('RTC_ANDROID_RINGING_ENABLED') !== true ||
      this.config.get<boolean>('NOTIFICATION_FCM_ENABLED') !== true
    )
      return;
    const isCurrent = async () =>
      (await this.calls.reconcileById(id))?.version === call.version;
    if (call.status !== 'ringing') {
      await this.android.send(
        call.calleeId,
        {
          type: 'consultation_call_state.v1',
          callId: call.id,
          version: String(call.version),
          status: call.status,
        },
        new Date(call.updatedAt.getTime() + 10_000),
        isCurrent,
        'normal',
      );
      return;
    }
    const { callerName, callerRole } = await this.calls.callerDisplay(call);
    await this.android.send(
      call.calleeId,
      {
        type: 'consultation_call_invitation.v1',
        callId: call.id,
        version: String(call.version),
        expiresAt: call.expiresAt.toISOString(),
        ...(callerName && callerRole ? { callerName, callerRole } : {}),
      },
      call.expiresAt,
      isCurrent,
    );
  }
}
