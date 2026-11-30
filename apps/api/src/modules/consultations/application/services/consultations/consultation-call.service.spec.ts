import {
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SharedSecretIceServerProvider } from '../../../infrastructure/ice-server.provider';
import {
  ConsultationCallService,
  ConsultationCallSessionRevokedError,
} from './consultation-call.service';
import {
  ConsultationRequestStatus,
  ConsultationSessionStatus,
} from '../../../domain/entities/consultations/consultation.entity';

describe('ConsultationCallService', () => {
  const patientId = 'patient-account-id';
  const doctorId = 'doctor-account-id';
  const consultation = {
    _id: 'consultation-id',
    patientId,
    doctorId,
    requestStatus: ConsultationRequestStatus.ACCEPTED,
    sessionStatus: ConsultationSessionStatus.IN_CONSULTATION,
  };
  const consultations = { findAccessible: jest.fn() };
  const users = { isActiveNotificationRecipient: jest.fn() };
  const config = {
    get: jest.fn(
      (key: string) =>
        (
          ({
            RTC_ENABLED: true,
            RTC_TURN_URLS: 'turns:turn.example.test:5349',
            RTC_TURN_SHARED_SECRET:
              'synthetic-turn-secret-longer-than-32-characters',
            RTC_TURN_CREDENTIAL_TTL_SECONDS: 300,
          }) as Record<string, unknown>
        )[key],
    ),
  };
  const sessions = { isActiveSession: jest.fn() };
  let service: ConsultationCallService;

  beforeEach(() => {
    jest.clearAllMocks();
    consultations.findAccessible.mockResolvedValue(consultation);
    users.isActiveNotificationRecipient.mockResolvedValue(true);
    sessions.isActiveSession.mockResolvedValue(true);
    service = new ConsultationCallService(
      consultations as never,
      users as never,
      config as unknown as ConfigService,
      sessions as never,
      new SharedSecretIceServerProvider(config as unknown as ConfigService),
    );
  });

  it('authorizes an active participant and derives the peer from the consultation', async () => {
    await expect(
      service.authorizeParticipant('consultation-id', patientId, 'session-id'),
    ).resolves.toEqual({
      consultationId: 'consultation-id',
      actorId: patientId,
      peerId: doctorId,
    });
    expect(consultations.findAccessible).toHaveBeenCalledWith(
      'consultation-id',
      patientId,
    );
  });

  it('rejects a user who is not an accessible consultation participant', async () => {
    consultations.findAccessible.mockResolvedValue(null);
    await expect(
      service.authorizeParticipant(
        'consultation-id',
        'other-user-id',
        'session-id',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects a revoked authentication session before checking consultation access', async () => {
    sessions.isActiveSession.mockResolvedValue(false);
    await expect(
      service.authorizeParticipant(
        'consultation-id',
        patientId,
        'revoked-session-id',
      ),
    ).rejects.toBeInstanceOf(ConsultationCallSessionRevokedError);
    expect(consultations.findAccessible).not.toHaveBeenCalled();
  });

  it('rejects a consultation after its call-eligible lifecycle has ended', async () => {
    consultations.findAccessible.mockResolvedValue({
      ...consultation,
      sessionStatus: ConsultationSessionStatus.COMPLETED,
    });
    await expect(
      service.authorizeParticipant('consultation-id', patientId, 'session-id'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('issues a short-lived relay credential only after participant authorization', async () => {
    const result = await service.getIceServers(
      'consultation-id',
      patientId,
      'session-id',
    );
    expect(result.data.iceServers).toEqual([
      expect.objectContaining({
        urls: ['turns:turn.example.test:5349'],
        username: expect.stringContaining(patientId),
        credential: expect.any(String),
      }),
    ]);
    expect(result.data.expiresAt).toEqual(expect.any(String));
    expect(result.data.iceServers[0].credential).not.toContain(
      'synthetic-turn-secret',
    );
  });

  it('fails closed when RTC is disabled', async () => {
    config.get.mockImplementation((key: string) =>
      key === 'RTC_ENABLED' ? false : undefined,
    );
    await expect(
      service.authorizeParticipant('consultation-id', patientId, 'session-id'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
  it('does not obtain ICE configuration when participant authorization fails', async () => {
    config.get.mockImplementation((key: string) => key === 'RTC_ENABLED' ? true : undefined);
    const provider = { getIceServers: jest.fn() };
    const guarded = new ConsultationCallService(
      consultations as never,
      users as never,
      config as unknown as ConfigService,
      sessions as never,
      provider,
    );
    sessions.isActiveSession.mockResolvedValue(false);
    await expect(
      guarded.getIceServers('consultation-id', patientId, 'session-id'),
    ).rejects.toBeInstanceOf(ConsultationCallSessionRevokedError);
    expect(provider.getIceServers).not.toHaveBeenCalled();
  });
});
