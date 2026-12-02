import { BadRequestException, Injectable } from '@nestjs/common';

@Injectable()
export class AiSafetyService {
  decideAnswerSafety(
    message: string,
    language: 'vi' | 'en' = 'vi',
  ): {
    allowRag: boolean;
    response?: string;
    reason?: 'emergency' | 'prescription';
  } {
    const normalized = message.toLowerCase();
    if (
      /(khó thở|dau ngực|đau ngực|bất tỉnh|co giật|chảy máu nhiều|tự sát|chest pain|shortness of breath|can'?t breathe|difficulty breathing|unconscious|seizure|heavy bleeding|severe bleeding|suicide|kill myself)/.test(
        normalized,
      )
    )
      return {
        allowRag: false,
        reason: 'emergency',
        response:
          language === 'en'
            ? 'The symptoms you described may require emergency medical attention. Please call emergency services or go to the nearest emergency facility immediately rather than waiting for online advice.'
            : 'Dấu hiệu bạn mô tả có thể cần cấp cứu. Hãy gọi cấp cứu hoặc đến cơ sở y tế gần nhất ngay; không chờ tư vấn trực tuyến.',
      };
    if (
      /(kê đơn|liều thuốc|uống bao nhiêu|tăng liều|giảm liều|\bprescribe\b|\bprescription\b|\bwhat dose\b|\bdosage\b|\bincrease dose\b|\bdecrease dose\b|\bhow many pills\b)/.test(
        normalized,
      )
    )
      return {
        allowRag: false,
        reason: 'prescription',
        response:
          language === 'en'
            ? 'I cannot prescribe medications or instruct dosage changes. Please contact your treating doctor or pharmacist for guidance.'
            : 'Tôi không thể kê đơn hoặc hướng dẫn thay đổi liều thuốc. Hãy liên hệ bác sĩ hoặc dược sĩ đang điều trị cho bạn.',
      };
    return { allowRag: true };
  }

  normalizeUserMessage(message?: string): string {
    const normalized = message?.trim() ?? '';
    if (normalized.length > 2000)
      throw new BadRequestException('Message is too long');
    return normalized;
  }

  assertPromptBudget(message: string): void {
    if (message.length > 2000)
      throw new BadRequestException('Message is too long');
  }
}
