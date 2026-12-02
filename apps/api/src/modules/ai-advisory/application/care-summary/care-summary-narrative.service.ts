import { Injectable } from '@nestjs/common';
import type {
  CareSummaryNarrativePort,
  CareSummaryNarrativeRequest,
} from './care-summary-narrative.port';
import { LlmGatewayService } from '../../infrastructure/retrieval/llm-gateway.service';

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
        ? 'Respond ONLY in English.'
        : 'Trả lời HOÀN TOÀN BẰNG TIẾNG VIỆT tự nhiên, rõ ràng (không xen câu tiếng Anh).';

    const response = await this.llm.generateJson({
      modelName: 'gemini-2.5-flash-lite',
      systemInstruction: [
        langRule,
        audienceNote,
        'Use ONLY provided facts (and reportWindow dates/day-span or statistics.tasks.adherence*100 percentage if present). Never invent metrics or clinical numbers.',
        'Always provide 1-3 concise, useful grounded bullets in observations (if finalized closed-day statistics have 0 readings and 0 tasks, state that clearly and summarize the reporting window; also explain in missingData if closed-day records are absent before the daily cutoff or if facts.missingData has entries). Always include 1-2 practical questionsForDoctor.',
        language === 'en'
          ? 'Do NOT use the words diagnosis, diagnose, prescribed, prescription, prescribe, dose, dosage, or stop taking anywhere (not even inside the disclaimer). Use a disclaimer similar to: "This summary is informational and does not replace advice from your healthcare professional or emergency services."'
          : 'Tuyệt đối KHÔNG tự ý chỉ định thuốc, thay đổi liều hay khẳng định bệnh lý; phần disclaimer nên ghi rõ tương tự: "Thông tin tóm tắt chỉ mang tính chất hỗ trợ theo dõi, không thay thế tư vấn chuyên môn của bác sĩ hay dịch vụ cấp cứu 115."',
        'Return only valid JSON with keys: overview, observations, missingData, alertsToMention, questionsForDoctor, disclaimer. Every value must be a string (overview, disclaimer) or a string array (observations, missingData, alertsToMention, questionsForDoctor).',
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
