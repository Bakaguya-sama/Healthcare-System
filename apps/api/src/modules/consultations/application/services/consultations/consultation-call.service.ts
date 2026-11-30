import {
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AUTH_SESSION_ACCESS,
  type AuthSessionAccessPort,
} from '../../../../authentication/public-api';
import { canJoinConsultationCall } from '../../../domain/policies/consultation-call.policy';
import { ConsultationsService } from './consultations.service';
import {
  ICE_SERVER_PROVIDER,
  type IceServerProvider,
} from '../../ports/ice-server-provider.port';
import { UsersService } from '../../../../users/public-api';

export type ConsultationCallParticipant = {
  consultationId: string;
  actorId: string;
  peerId: string;
};

export class ConsultationCallSessionRevokedError extends Error {
  constructor() {
    super('CALL_SESSION_REVOKED');
  }
}

@Injectable()
export class ConsultationCallService {
  constructor(
    private readonly consultations: ConsultationsService,
    private readonly users: UsersService,
    private readonly config: ConfigService,
    @Inject(AUTH_SESSION_ACCESS)
    private readonly sessions: AuthSessionAccessPort,
    @Inject(ICE_SERVER_PROVIDER) private readonly ice: IceServerProvider,
  ) {}

  async authorizeParticipant(
    consultationId: string,
    actorId: string,
    sessionId: string,
  ): Promise<ConsultationCallParticipant> {
    if (this.config.get<boolean>('RTC_ENABLED') !== true)
      throw new ServiceUnavailableException('Consultation calling is disabled');
    if (
      !sessionId ||
      !(await this.sessions.isActiveSession(actorId, sessionId))
    )
      throw new ConsultationCallSessionRevokedError();
    if (!(await this.users.isActiveNotificationRecipient(actorId)))
      throw new ForbiddenException('Account cannot join a consultation call');
    const consultation = await this.consultations.findAccessible(
      consultationId,
      actorId,
    );
    if (
      !consultation ||
      !canJoinConsultationCall({
        requestStatus: consultation.requestStatus,
        sessionStatus: consultation.sessionStatus,
      })
    ) {
      throw new ForbiddenException('Consultation is not available for a call');
    }
    const patientId = String(consultation.patientId);
    const doctorId = String(consultation.doctorId);
    const peerId =
      actorId === patientId ? doctorId : actorId === doctorId ? patientId : '';
    if (!peerId)
      throw new ForbiddenException('Consultation participant required');
    return { consultationId: String(consultation._id), actorId, peerId };
  }

  async isCallEligible(
    consultationId: string,
    callerId: string,
    calleeId: string,
  ) {
    if (this.config.get<boolean>('RTC_ENABLED') !== true) return false;
    const peer = await this.findPeerForSessionCleanup(consultationId, callerId);
    return (
      peer?.peerId === calleeId &&
      (await this.users.isActiveNotificationRecipient(callerId)) &&
      (await this.users.isActiveNotificationRecipient(calleeId))
    );
  }

  async findPeerForSessionCleanup(consultationId: string, actorId: string) {
    const consultation = await this.consultations.findAccessible(
      consultationId,
      actorId,
    );
    if (
      !consultation ||
      !canJoinConsultationCall({
        requestStatus: consultation.requestStatus,
        sessionStatus: consultation.sessionStatus,
      })
    )
      return null;
    const patientId = String(consultation.patientId);
    const doctorId = String(consultation.doctorId);
    if (actorId === patientId) return { peerId: doctorId };
    if (actorId === doctorId) return { peerId: patientId };
    return null;
  }

  async getIceServers(
    consultationId: string,
    actorId: string,
    sessionId: string,
  ) {
    const participant = await this.authorizeParticipant(
      consultationId,
      actorId,
      sessionId,
    );
    let ice;
    try {
      ice = this.ice.getIceServers(actorId);
    } catch {
      throw new ServiceUnavailableException('Call relay is unavailable');
    }
    return {
      statusCode: 200,
      message: 'Call relay configuration created',
      data: { consultationId: participant.consultationId, ...ice },
    };
  }
}
