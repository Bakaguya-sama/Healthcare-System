import { ConsultationRequestStatus, ConsultationSessionStatus } from '../entities/consultations/consultation.entity';
import { canJoinConsultationCall } from './consultation-call.policy';

describe('consultation call policy', () => {
  it('permits only accepted consultations in an active or interrupted session', () => {
    expect(canJoinConsultationCall({ requestStatus: ConsultationRequestStatus.ACCEPTED, sessionStatus: ConsultationSessionStatus.IN_CONSULTATION })).toBe(true);
    expect(canJoinConsultationCall({ requestStatus: ConsultationRequestStatus.ACCEPTED, sessionStatus: ConsultationSessionStatus.INTERRUPTED })).toBe(true);
    expect(canJoinConsultationCall({ requestStatus: ConsultationRequestStatus.PENDING, sessionStatus: ConsultationSessionStatus.IN_CONSULTATION })).toBe(false);
    expect(canJoinConsultationCall({ requestStatus: ConsultationRequestStatus.ACCEPTED, sessionStatus: ConsultationSessionStatus.WAITING })).toBe(false);
    expect(canJoinConsultationCall({ requestStatus: ConsultationRequestStatus.ACCEPTED, sessionStatus: ConsultationSessionStatus.COMPLETED })).toBe(false);
  });
});
