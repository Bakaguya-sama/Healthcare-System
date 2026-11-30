import {
  ConsultationRequestStatus,
  ConsultationSessionStatus,
} from '../entities/consultations/consultation.entity';

export function canJoinConsultationCall(input: {
  requestStatus: ConsultationRequestStatus;
  sessionStatus: ConsultationSessionStatus;
}) {
  return (
    input.requestStatus === ConsultationRequestStatus.ACCEPTED &&
    [
      ConsultationSessionStatus.IN_CONSULTATION,
      ConsultationSessionStatus.INTERRUPTED,
    ].includes(input.sessionStatus)
  );
}
