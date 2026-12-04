import { Injectable } from '@nestjs/common';
import type {
  CareSummaryNarrativePort,
  CareSummaryNarrativeRequest,
} from './care-summary-narrative.port';
import { LlmGatewayService } from '../../infrastructure/retrieval/llm-gateway.service';

const BASE_SYSTEM_INSTRUCTION =
  'Use only provided facts. Never diagnose, prescribe, change medication or severity, or claim certainty. Return only JSON with overview, observations, missingData, alertsToMention, questionsForDoctor, disclaimer. Every value must be a string or a string array.';

@Injectable()
export class CareSummaryNarrativeService implements CareSummaryNarrativePort {
  constructor(private readonly llm: LlmGatewayService) {}

  async generate(input: CareSummaryNarrativeRequest): Promise<unknown> {
    const language: 'vi' | 'en' = input.language === 'en' ? 'en' : 'vi';
    const audienceNote =
      language === 'en'
        ? input.audience === 'doctor'
          ? 'Audience: clinician reviewing a patient monitoring period. Keep it concise, objective, and clinically structured.'
          : 'Audience: the patient themselves. Use warm, plain language addressing "you" ("your").'
        : input.audience === 'doctor'
          ? 'Đối tượng đọc: bác sĩ theo dõi bệnh nhân. Trình bày ngắn gọn, khách quan, súc tích dựa trên số liệu kỳ báo cáo.'
          : 'Đối tượng đọc: chính bệnh nhân. Xưng hô thân thiện ("bạn"), ngôn ngữ dễ hiểu, thực tế.';
    const langRule =
      language === 'en'
        ? 'Output format for FE: Respond ONLY in English.'
        : 'Output format for FE: Trả lời HOÀN TOÀN BẰNG TIẾNG VIỆT tự nhiên, rõ ràng (không xen câu tiếng Anh).';

    const response = await this.llm.generateJson({
      modelName: 'gemini-2.5-flash-lite',
      systemInstruction: [
        BASE_SYSTEM_INSTRUCTION,
        langRule,
        audienceNote,
        'You may reference reportWindow dates/day-span and statistics.tasks.adherence*100 percentage if present. Always provide 1-3 concise, useful grounded bullets in observations and 1-2 practical questionsForDoctor; if finalized closed-day statistics have 0 readings and 0 tasks, state that clearly in observations and missingData.',
        language === 'en'
          ? 'Do NOT use the words diagnosis, diagnose, prescribed, prescription, prescribe, dose, dosage, or stop taking anywhere (not even inside the disclaimer). Use a disclaimer similar to: "This summary is informational and does not replace advice from your healthcare professional or emergency services."'
          : 'Trong mọi trường (kể cả disclaimer) không dùng các từ cấm như tự kê đơn, chẩn đoán xác định; phần disclaimer ghi rõ tương tự: "Thông tin tóm tắt chỉ mang tính chất hỗ trợ theo dõi, không thay thế tư vấn chuyên môn của bác sĩ hay dịch vụ cấp cứu 115."',
      ].join(' '),
      prompt: JSON.stringify(input),
    });
    const cleaned = response
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
    return JSON.parse(cleaned) as unknown;
  }
}
