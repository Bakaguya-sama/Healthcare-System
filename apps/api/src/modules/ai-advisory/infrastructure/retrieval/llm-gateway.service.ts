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
};

export type GenerateJsonInput = {
  modelName: string;
  systemInstruction: string;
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
        systemInstruction: input.systemInstruction,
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
          this.logger.error(`[LLM Gateway] Image description error: ${error}`);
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
    const prompt = `Tóm tắt chủ đề cuộc hội thoại y tế thành 6-12 từ.
Không dùng dấu ngoặc kép, không thêm ký hiệu, không nhắc lời chào.
Chỉ trả về một dòng duy nhất.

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
          this.logger.error(`[LLM Gateway] Topic summary error: ${error}`);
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

    const systemInstruction =
      language === 'en'
        ? [
            'You are a supportive personal health assistant summarizing wellness tracking trends directly for the patient.',
            'Address the user directly ("you", "your").',
            'Never mention personal identifiers (name, email, phone, address).',
            'Never diagnose conditions, prescribe medication, or recommend ordering clinical lab/blood tests.',
            'Use only the provided anonymized profile and recent vital metrics. If no metrics are present, state clearly in simple, friendly terms.',
            'Respond in ENGLISH only as a valid JSON object with keys:',
            'overview (string), recentVitalHighlights (string[]), selfCareSuggestions (string[]), questionsForDoctor (string[]), disclaimer (string).',
          ].join(' ')
        : [
            'Bạn là Trợ lý Chăm sóc Sức khỏe AI tóm tắt ngắn gọn tình trạng theo dõi sức khỏe trực tiếp cho chính bệnh nhân.',
            'Xưng hô thân thiện ("bạn"), tuyệt đối KHÔNG dùng ngôi thứ ba như "Bệnh nhân có..." và KHÔNG đóng vai bác sĩ nội trú báo cáo bệnh án.',
            'KHÔNG nhắc thông tin định danh cá nhân (tên, email, số điện thoại, địa chỉ).',
            'KHÔNG chẩn đoán xác định bệnh, KHÔNG kê đơn/chỉnh liều thuốc, KHÔNG tự ý chỉ định xét nghiệm máu hay cận lâm sàng.',
            'Chỉ dựa trên hồ sơ ẩn danh và các chỉ số sinh hiệu được cung cấp. Nếu chưa có chỉ số gần đây, hãy nêu rõ một cách nhẹ nhàng và khuyến khích ghi nhận đều đặn.',
            'Trả lời HOÀN TOÀN BẰNG TIẾNG VIỆT dưới dạng JSON hợp lệ gồm đúng 5 trường:',
            'overview (string), recentVitalHighlights (string[]), selfCareSuggestions (string[]), questionsForDoctor (string[]), disclaimer (string).',
          ].join(' ');

    const prompt = JSON.stringify({
      language,
      profile: safeProfile,
      recentMetricsCount: metricsList.length,
      recentMetrics: metricsList.slice(0, 20),
    });

    try {
      const rawJson = await this.generateJson({
        modelName: 'gemini-2.5-flash-lite',
        systemInstruction,
        prompt,
      });
      const parsed = this.parseStructuredHealthSummary(rawJson, language, metricsList.length);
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

  private sanitizeHealthProfileInput(profile: unknown): Record<string, unknown> {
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
        ([key, value]) => !piiKeys.has(key) && value !== undefined && value !== null,
      ),
    );
  }

  private parseStructuredHealthSummary(
    rawJson: string,
    language: 'vi' | 'en',
    metricsCount: number,
  ): HealthProfileSummaryStructured | null {
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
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
            ? [`${metricsCount} valid measurement(s) have been recorded recently.`]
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
