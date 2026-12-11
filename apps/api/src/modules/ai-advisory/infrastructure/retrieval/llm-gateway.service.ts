import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI } from '@google/genai';
import { ProviderUsageMetadataMissingException } from '../../application/errors/provider-usage-metadata-missing.exception';

const MAX_GENERATE_ATTEMPTS = 5;
const DEFAULT_RETRY_DELAY_MS = 3000;

export type GenerateMedicalAnswerInput = {
  modelName: string;
  systemInstruction: string;
  history: Array<{
    role: string;
    parts: Array<{ text: string }>;
  }>;
  userPrompt: string;
  userImages?: Array<{
    mimeType: string;
    base64Data: string;
  }>;
};

export type GenerateMedicalImageDesciptionInput = {
  modelName: string;
  systemInstruction: string;
  userImages: Array<{
    mimeType: string;
    base64Data: string;
  }>;
};

export type GenerateTopicSummaryInput = {
  modelName: string;
  text: string;
  language?: 'vi' | 'en';
};

export type GenerateJsonInput = {
  modelName: string;
  systemInstruction?: string;
  prompt: string;
};

export type GenerateHealthMetricNotiInput = {
  modelName: string;
  metricType: string;
  metricValue: any;
  metricUnit: string;
};

export type GenerateHealthProfileSummary = {
  patientProfile: any;
  recentMetrics: any;
  language?: 'vi' | 'en';
};

export type HealthProfileSummaryStructured = {
  overview: string;
  recentVitalHighlights: string[];
  selfCareSuggestions: string[];
  questionsForDoctor: string[];
  disclaimer: string;
};

/** Provider-independent usage used by the quota settlement boundary. */
export type AiProviderUsage = {
  inputTokens: number;
  outputTokens: number;
};

export type GeneratedAiText = {
  text: string;
  usage: AiProviderUsage;
};

type MessagePayload =
  | string
  | Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    >;

@Injectable()
export class LlmGatewayService {
  private readonly logger = new Logger(LlmGatewayService.name);
  private genAI: GoogleGenAI | null = null;

  constructor(private readonly configService: ConfigService) {}

  async generateJson(input: GenerateJsonInput): Promise<string> {
    const result = await this.generateContentWithRetry({
      model: input.modelName,
      contents: input.prompt,
      config: {
        ...(input.systemInstruction
          ? { systemInstruction: input.systemInstruction }
          : {}),
        responseMimeType: 'application/json',
      },
    });
    const text = result.text;
    if (!text?.trim())
      throw new BadRequestException('LLM returned an empty JSON response');
    return text;
  }

  async generateMedicalAnswer(
    input: GenerateMedicalAnswerInput,
  ): Promise<GeneratedAiText> {
    const messagePayload: MessagePayload =
      input.userImages && input.userImages.length > 0
        ? [
            { text: input.userPrompt },
            ...input.userImages.map((image) => ({
              inlineData: {
                mimeType: image.mimeType,
                data: image.base64Data,
              },
            })),
          ]
        : input.userPrompt;

    const result = await this.generateContentWithRetry({
      model: input.modelName,
      contents: [
        ...input.history,
        {
          role: 'user',
          parts:
            typeof messagePayload === 'string'
              ? [{ text: messagePayload }]
              : messagePayload,
        },
      ],
      config: { systemInstruction: input.systemInstruction },
    });
    const text = result.text;

    if (!text?.trim()) {
      throw new BadRequestException('Mô hình ngôn ngữ trả về phản hồi rỗng');
    }

    return result;
  }

  async generateImageDescription(
    input: GenerateMedicalImageDesciptionInput,
  ): Promise<GeneratedAiText> {
    const imageParts = input.userImages.map((image) => ({
      inlineData: {
        mimeType: image.mimeType,
        data: image.base64Data,
      },
    }));

    const payload = [input.systemInstruction, ...imageParts];

    for (let attempt = 1; attempt <= MAX_GENERATE_ATTEMPTS; attempt++) {
      try {
        const result = await this.generateContentWithRetry({
          model: input.modelName,
          contents: payload,
        });
        const text = result.text;
        if (!text?.trim()) {
          throw new BadRequestException(
            'Mô hình ngôn ngữ trả về mô tả ảnh rỗng',
          );
        }
        return result;
      } catch (error) {
        const transient = this.isTransientProviderError(error);
        const isLastAttempt = attempt === MAX_GENERATE_ATTEMPTS;

        if (!transient || isLastAttempt) {
          this.logger.warn({ event: 'ai.provider.image_description_failed' });
          throw error;
        }

        const retryDelayMs = this.extractRetryDelayMs(error) + attempt * 500;
        this.logger.warn(
          `Gemini generateContent (image) transient error, attempt ${attempt}/${MAX_GENERATE_ATTEMPTS}. Retrying in ${retryDelayMs}ms.`,
        );
        await this.sleep(retryDelayMs);
      }
    }

    throw new HttpException(
      'AI provider (image description) retry attempts exceeded',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  async generateTopicSummary(
    input: GenerateTopicSummaryInput,
  ): Promise<GeneratedAiText> {
    const languageSuffix =
      input.language === 'en'
        ? '\nOutput language requirement: Write the 6-12 word title strictly in ENGLISH only.'
        : '';
    const prompt = `Tóm tắt chủ đề cuộc hội thoại y tế thành 6-12 từ.
Không dùng dấu ngoặc kép, không thêm ký hiệu, không nhắc lời chào.
Chỉ trả về một dòng duy nhất.${languageSuffix}

Nội dung:
${input.text}`;

    for (let attempt = 1; attempt <= MAX_GENERATE_ATTEMPTS; attempt++) {
      try {
        const result = await this.generateContentWithRetry({
          model: input.modelName,
          contents: prompt,
        });
        const text = result.text;
        if (!text?.trim()) {
          throw new BadRequestException('Mô hình trả về tóm tắt rỗng');
        }

        return result;
      } catch (error) {
        const transient = this.isTransientProviderError(error);
        const isLastAttempt = attempt === MAX_GENERATE_ATTEMPTS;

        if (!transient || isLastAttempt) {
          this.logger.warn({ event: 'ai.provider.topic_summary_failed' });
          throw error;
        }

        const retryDelayMs = this.extractRetryDelayMs(error) + attempt * 400;
        this.logger.warn(
          `Gemini generateContent (topic) transient error, attempt ${attempt}/${MAX_GENERATE_ATTEMPTS}. Retrying in ${retryDelayMs}ms.`,
        );
        await this.sleep(retryDelayMs);
      }
    }

    throw new HttpException(
      'AI provider (topic summary) retry attempts exceeded',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  async generateAINotificationAlert(
    input: GenerateHealthMetricNotiInput,
  ): Promise<string> {
    const prompt = `Bệnh nhân vừa đo ${input.metricType} đạt mức ${input.metricValue} ${input.metricUnit}. Mức này đang bị cảnh báo nguy hiểm. Viết ĐÚNG 2 câu: 1 câu giải thích nguy cơ, 1 câu khuyên họ nên làm gì ngay lúc này (không kê đơn).`;

    for (let attempt = 1; attempt <= MAX_GENERATE_ATTEMPTS; attempt++) {
      try {
        const result = await this.generateContentWithRetry({
          model: input.modelName,
          contents: prompt,
        });
        const text = result.text;
        if (!text?.trim()) {
          throw new BadRequestException('Mô hình trả về tóm tắt rỗng');
        }

        return text;
      } catch (error) {
        const transient = this.isTransientProviderError(error);
        const isLastAttempt = attempt === MAX_GENERATE_ATTEMPTS;

        if (!transient || isLastAttempt) {
          this.logger.error(
            `[LLM Gateway] Failed to generate alert notification: ${error}`,
          );
          throw error;
        }

        const retryDelayMs = this.extractRetryDelayMs(error) + attempt * 400;
        this.logger.warn(
          `Gemini generateContent (topic) transient error, attempt ${attempt}/${MAX_GENERATE_ATTEMPTS}. Retrying in ${retryDelayMs}ms.`,
        );
        await this.sleep(retryDelayMs);
      }
    }

    throw new HttpException(
      'AI provider (notification) retry attempts exceeded',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  async generateHealthProfileSummary(
    input: GenerateHealthProfileSummary,
  ): Promise<HealthProfileSummaryStructured> {
    const language: 'vi' | 'en' = input.language === 'en' ? 'en' : 'vi';
    const metricsList = Array.isArray(input.recentMetrics)
      ? input.recentMetrics
      : [];
    const safeProfile = this.sanitizeHealthProfileInput(input.patientProfile);
    const outputSystemInstruction =
      language === 'en'
        ? 'CRITICAL CLIENT OUTPUT REQUIREMENT: Even though the prompt instructions or input health records may be written in Vietnamese, EVERY SINGLE STRING VALUE inside the returned JSON object (overview, recentVitalHighlights, selfCareSuggestions, questionsForDoctor, disclaimer) MUST be written strictly in natural, fluent ENGLISH. Translate all findings, vital trends, self-care suggestions, doctor questions, and disclaimer into English. Never output Vietnamese text.'
        : 'YÊU CẦU NGÔN NGỮ ĐẦU RA CHO FE: Mọi chuỗi giá trị trong JSON trả về (overview, recentVitalHighlights, selfCareSuggestions, questionsForDoctor, disclaimer) PHẢI được viết hoàn toàn bằng tiếng Việt tự nhiên, rõ ràng.';
    const feJsonOutputBlock =
      language === 'en'
        ? `FE OUTPUT FORMAT (JSON — STRICTLY ENGLISH):
- Write EVERY JSON value in natural, fluent ENGLISH ONLY (no Vietnamese text).
- Return ONLY valid JSON (no markdown code fence) with these exact 5 fields mapped from the 3 sections above:
  - "overview" (string): English summary of Section 1 (overall health evaluation).
  - "recentVitalHighlights" (string[]): English list of key findings from Section 2 (recent vital trends/abnormalities).
  - "selfCareSuggestions" (string[]): 2-3 safe daily self-monitoring and self-care suggestions in English.
  - "questionsForDoctor" (string[]): English list of questions from Section 3 to ask the clinician.
  - "disclaimer" (string): brief English note that this summary is informational and does not replace direct clinician evaluation.`
        : `YÊU CẦU ĐỊNH DẠNG ĐẦU RA CHO FE (JSON):
- Trả lời HOÀN TOÀN BẰNG TIẾNG VIỆT.
- CHỈ trả về JSON hợp lệ (không bọc markdown fence) gồm đúng 5 trường ánh xạ từ nội dung 3 mục trên:
  - "overview" (string): nội dung tóm tắt từ Mục 1 (Đánh giá sức khỏe tổng quan).
  - "recentVitalHighlights" (string[]): danh sách các ý phân tích từ Mục 2 (Biến động sinh hiệu gần đây).
  - "selfCareSuggestions" (string[]): 2-3 gợi ý theo dõi và tự chăm sóc an toàn hằng ngày phù hợp với tình trạng trên.
  - "questionsForDoctor" (string[]): danh sách các câu hỏi gợi ý từ Mục 3 (Trọng tâm khai thác lâm sàng / câu hỏi trao đổi với bác sĩ).
  - "disclaimer" (string): lưu ý ngắn gọn rằng thông tin chỉ mang tính tham khảo hỗ trợ theo dõi, không thay thế thăm khám trực tiếp của bác sĩ.`;

    const prompt = `
Bạn là một Bác sĩ nội trú đang làm báo cáo tóm tắt bệnh án cho Bác sĩ điều trị. Dưới đây là dữ liệu thô của bệnh nhân:
- Tiền sử & Tổng quan: ${JSON.stringify(safeProfile)}
- Chỉ số sinh hiệu gần đây: ${JSON.stringify(metricsList.slice(0, 30))}

YÊU CẦU ĐỊNH DẠNG VÀ VĂN PHONG (TUYỆT ĐỐI TUÂN THỦ):
- KHÔNG nhắc đến thông tin định danh cá nhân (tên, email, số điện thoại, địa chỉ).
- Không giải thích dữ liệu đầu vào, không nhắc lại hoặc liệt kê lại toàn bộ chỉ số.
- Không xuất lại thông tin cá nhân (tên, địa chỉ, liên hệ, ...).
- SỬ DỤNG MARKDOWN: Dùng thẻ Heading 3 (###) cho 3 mục chính. Trong mỗi mục, dùng dấu gạch ngang (-) để liệt kê các ý phân tích. In đậm (**) các từ khóa, triệu chứng hoặc chỉ số quan trọng.
- VĂN PHONG: Chuyên môn y khoa, rành mạch, có chiều sâu phân tích lâm sàng (không trả lời cụt lủn 1-2 câu).

HÃY XUẤT BẢN TÓM TẮT THEO ĐÚNG 3 MỤC DƯỚI ĐÂY:

### 1. Đánh giá sức khỏe tổng quan
- Phân tích ngắn gọn tình trạng dựa trên tiền sử bệnh lý và thể trạng.
- Nêu bật các yếu tố nguy cơ tiềm ẩn cần lưu tâm (ví dụ: béo phì, tiền sử phẫu thuật, bệnh mãn tính...). 

### 2. Biến động sinh hiệu gần đây
- Chỉ chắt lọc và đánh giá các **chỉ số bất thường**. Nêu rõ mức độ chênh lệch và xu hướng (đang tăng hay giảm).
- Nếu các chỉ số bình thường hoặc không có dữ liệu, hãy ghi nhận: "Chưa ghi nhận biến động sinh hiệu bất thường" hoặc "Chưa có dữ liệu sinh hiệu mới".

### 3. Trọng tâm khai thác lâm sàng hôm nay
- Đề xuất 2-3 câu hỏi cụ thể, xoáy sâu vào tiền sử để Bác sĩ khai thác thêm (VD: Thay vì nói "Hỏi về đau đầu", hãy viết "Khai thác tính chất cơn đau đầu: tần suất, cường độ, thời điểm xuất hiện và có đáp ứng với thuốc giảm đau không?").
- Khuyến nghị chỉ định thêm cận lâm sàng (xét nghiệm, siêu âm) nếu thấy cần thiết để làm rõ chẩn đoán.

${feJsonOutputBlock}
`;

    try {
      const rawJson = await this.generateJson({
        modelName: 'gemini-2.5-flash-lite',
        systemInstruction: outputSystemInstruction,
        prompt,
      });
      const parsed = this.parseStructuredHealthSummary(
        rawJson,
        language,
        metricsList.length,
      );
      if (parsed) {
        return parsed;
      }
    } catch (error) {
      this.logger.warn(
        `[LLM Gateway] Health profile summary falling back to deterministic summary: ${
          error instanceof Error ? error.message : 'unknown'
        }`,
      );
    }

    return this.createDeterministicHealthProfileSummary(
      language,
      metricsList.length,
    );
  }

  private sanitizeHealthProfileInput(
    profile: unknown,
  ): Record<string, unknown> {
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
      return {};
    }
    const piiKeys = new Set([
      'fullName',
      'name',
      'email',
      'phone',
      'phoneNumber',
      'address',
      'dateOfBirth',
    ]);
    return Object.fromEntries(
      Object.entries(profile as Record<string, unknown>).filter(
        ([key, value]) =>
          !piiKeys.has(key) && value !== undefined && value !== null,
      ),
    );
  }

  private parseStructuredHealthSummary(
    rawJson: string,
    language: 'vi' | 'en',
    metricsCount: number,
  ): HealthProfileSummaryStructured | null {
    try {
      const cleaned = rawJson
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, '')
        .trim();
      const parsed = JSON.parse(cleaned) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return null;
      }
      const fallback = this.createDeterministicHealthProfileSummary(
        language,
        metricsCount,
      );
      const toStringArray = (val: unknown): string[] =>
        Array.isArray(val)
          ? val
              .filter((item): item is string => typeof item === 'string')
              .map((item) => item.trim())
              .filter(Boolean)
          : [];
      const overview =
        typeof parsed.overview === 'string' && parsed.overview.trim()
          ? parsed.overview.trim()
          : fallback.overview;
      const disclaimer =
        typeof parsed.disclaimer === 'string' && parsed.disclaimer.trim()
          ? parsed.disclaimer.trim()
          : fallback.disclaimer;

      return {
        overview,
        recentVitalHighlights: toStringArray(parsed.recentVitalHighlights),
        selfCareSuggestions: toStringArray(parsed.selfCareSuggestions),
        questionsForDoctor: toStringArray(parsed.questionsForDoctor),
        disclaimer,
      };
    } catch {
      return null;
    }
  }

  private createDeterministicHealthProfileSummary(
    language: 'vi' | 'en',
    metricsCount: number,
  ): HealthProfileSummaryStructured {
    if (language === 'en') {
      return {
        overview:
          metricsCount > 0
            ? `Your profile includes ${metricsCount} recent vital sign record(s). Keep tracking regularly to follow your trends.`
            : 'There are no recent vital sign recordings in your profile yet. Start logging your daily readings to get personalized trend insights.',
        recentVitalHighlights:
          metricsCount > 0
            ? [
                `${metricsCount} valid measurement(s) have been recorded recently.`,
              ]
            : ['No recent measurements recorded.'],
        selfCareSuggestions: [
          'Measure and log blood pressure, heart rate, or blood glucose at consistent times each day.',
          'Maintain balanced meals, adequate hydration, and gentle daily activity as advised by your doctor.',
        ],
        questionsForDoctor: [
          'What target ranges should I aim for in my daily readings?',
          'How often should I record each health metric?',
        ],
        disclaimer:
          'This summary is for informational support only and does not replace consultation, diagnosis, or prescriptions from your doctor.',
      };
    }

    return {
      overview:
        metricsCount > 0
          ? `Hồ sơ của bạn hiện có ${metricsCount} lần ghi nhận chỉ số sinh hiệu gần đây. Hãy duy trì đo đều đặn để theo dõi xu hướng sức khỏe.`
          : 'Hiện chưa có bản ghi chỉ số sinh hiệu mới trong hồ sơ của bạn. Hãy bắt đầu ghi nhận chỉ số hằng ngày để nhận phân tích xu hướng cá nhân hóa.',
      recentVitalHighlights:
        metricsCount > 0
          ? [`Đã ghi nhận ${metricsCount} lần đo hợp lệ gần đây.`]
          : ['Chưa có dữ liệu sinh hiệu mới trong thời gian gần đây.'],
      selfCareSuggestions: [
        'Đo và ghi nhận các chỉ số (huyết áp, nhịp tim, đường huyết) vào khung giờ cố định mỗi ngày.',
        'Duy trì chế độ ăn uống cân bằng, uống đủ nước và vận động nhẹ nhàng phù hợp thể trạng.',
      ],
      questionsForDoctor: [
        'Mức chỉ số mục tiêu phù hợp với tình trạng hiện tại của tôi là bao nhiêu?',
        'Tôi nên theo dõi và đo lại các chỉ số với tần suất như thế nào?',
      ],
      disclaimer:
        'Thông tin tóm tắt chỉ mang tính tham khảo hỗ trợ theo dõi, không thay thế thăm khám, chẩn đoán hoặc chỉ định điều trị từ bác sĩ.',
    };
  }

  private async generateContentWithRetry(input: {
    model: string;
    contents: unknown;
    config?: Record<string, unknown>;
  }): Promise<GeneratedAiText> {
    for (let attempt = 1; attempt <= MAX_GENERATE_ATTEMPTS; attempt++) {
      try {
        const response = await this.getClient().models.generateContent({
          model: input.model,
          contents: input.contents as never,
          config: input.config as never,
        });
        const text = response.text;
        if (!text?.trim()) {
          throw new BadRequestException('LLM returned an empty response');
        }
        const inputTokens = response.usageMetadata?.promptTokenCount;
        const outputTokens = response.usageMetadata?.candidatesTokenCount;
        if (
          typeof inputTokens !== 'number' ||
          !Number.isSafeInteger(inputTokens) ||
          typeof outputTokens !== 'number' ||
          !Number.isSafeInteger(outputTokens)
        ) {
          throw new ProviderUsageMetadataMissingException();
        }
        return {
          text,
          usage: {
            inputTokens,
            outputTokens,
          },
        };
      } catch (error) {
        const transient = this.isTransientProviderError(error);
        const isLastAttempt = attempt === MAX_GENERATE_ATTEMPTS;

        if (!transient || isLastAttempt) {
          if (transient) {
            const message =
              error instanceof Error
                ? error.message
                : 'Provider is temporarily unavailable';
            throw new HttpException(
              `AI provider temporarily unavailable: ${message}`,
              this.resolveHttpStatus(error),
            );
          }

          throw error;
        }

        const retryDelayMs = this.extractRetryDelayMs(error) + attempt * 400;
        this.logger.warn(
          `Gemini generateContent transient error, attempt ${attempt}/${MAX_GENERATE_ATTEMPTS}. Retrying in ${retryDelayMs}ms.`,
        );
        await this.sleep(retryDelayMs);
      }
    }

    throw new HttpException(
      'AI provider retry attempts exceeded',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  private isTransientProviderError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    const lower = message.toLowerCase();

    return (
      message.includes('429') ||
      message.includes('503') ||
      lower.includes('resource exhausted') ||
      lower.includes('service unavailable') ||
      lower.includes('high demand') ||
      lower.includes('too many requests') ||
      lower.includes('quota')
    );
  }

  private resolveHttpStatus(error: unknown): HttpStatus {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('429')) {
      return HttpStatus.TOO_MANY_REQUESTS;
    }

    return HttpStatus.SERVICE_UNAVAILABLE;
  }

  private extractRetryDelayMs(error: unknown): number {
    const message = error instanceof Error ? error.message : String(error);

    const secondsMatch = message.match(/retry in\s+(\d+(?:\.\d+)?)s/i);
    if (secondsMatch) {
      return Math.ceil(Number(secondsMatch[1]) * 1000);
    }

    const millisMatch = message.match(/retry in\s+(\d+)ms/i);
    if (millisMatch) {
      return Number(millisMatch[1]);
    }

    return DEFAULT_RETRY_DELAY_MS;
  }

  private async sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  private getClient(): GoogleGenAI {
    if (this.genAI) {
      return this.genAI;
    }

    const apiKey = this.configService.get<string>('GEMINI_API_KEY');
    if (!apiKey || apiKey === 'dev_key_placeholder') {
      throw new BadRequestException(
        'Chưa cấu hình Gemini API Key. Vui lòng thiết lập GEMINI_API_KEY trong file .env và khởi động lại máy chủ.',
      );
    }

    try {
      this.genAI = new GoogleGenAI({ apiKey });
      return this.genAI;
    } catch (error) {
      this.logger.error('Không thể khởi tạo Gemini client', error);
      throw new BadRequestException('Không thể khởi tạo Gemini client');
    }
  }
}
