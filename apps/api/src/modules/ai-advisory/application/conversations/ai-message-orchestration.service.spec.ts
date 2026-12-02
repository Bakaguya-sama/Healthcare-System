import { AiMessageOrchestrationService } from './ai-message-orchestration.service';

describe('AiMessageOrchestrationService external literature quarantine', () => {
  it('creates a review candidate but never turns unapproved PubMed metadata into patient context', async () => {
    const externalEvidence = {
      discoverCandidatesWhenInternalEvidenceIsInsufficient: jest
        .fn()
        .mockResolvedValue(1),
    };
    const service = new AiMessageOrchestrationService(
      {} as never,
      {} as never,
      {} as never,
      { retrieve: jest.fn().mockResolvedValue({ hits: [], threshold: 0.85 }) } as never,
      { build: jest.fn().mockReturnValue({ context: null, citations: [] }) } as never,
      { estimateConfidence: jest.fn().mockReturnValue(0) } as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      undefined,
      undefined,
      externalEvidence as never,
    );

    const result = await service['buildRagContext'](
      'nghiên cứu mới về tăng huyết áp',
    );

    expect(
      externalEvidence.discoverCandidatesWhenInternalEvidenceIsInsufficient,
    ).toHaveBeenCalledWith('nghiên cứu mới về tăng huyết áp', true);
    expect(result).toEqual({
      context: null,
      hasRelevantSource: false,
      citations: [],
      confidence: 0,
    });
  });

  it('deduplicates initial user message in sendMessage and persists groundedByRag + citations', async () => {
    const userId = '507f1f77bcf86cd799439011';
    const conversationId = '507f1f77bcf86cd799439012';
    const selectConversation = jest.fn().mockReturnValue({
      lean: () => ({
        exec: jest.fn().mockResolvedValue({
          _id: conversationId,
          userId: { toString: () => userId },
          type: 'general_consultation',
          topic: 'Huyết áp 140/90 là gì?',
          messageCount: 1,
          totalTokensUsed: 0,
        }),
      }),
    });
    const aiConversationModel = {
      findOne: jest.fn().mockReturnValue({ select: selectConversation }),
      findByIdAndUpdate: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue({ messageCount: 2 }),
      }),
    };
    const insertMany = jest.fn().mockResolvedValue([]);
    const aiConversationMessageModel = {
      find: jest.fn().mockReturnValue({
        select: () => ({
          sort: () => ({
            limit: () => ({
              lean: () => ({
                exec: jest.fn().mockResolvedValue([
                  {
                    role: 'user',
                    content: 'Huyết áp 140/90 là gì?',
                    timestamp: new Date(),
                  },
                ]),
              }),
            }),
          }),
        }),
      }),
      insertMany,
    };

    const service = new AiMessageOrchestrationService(
      aiConversationModel as never,
      aiConversationMessageModel as never,
      { get: jest.fn() } as never,
      {
        retrieve: jest.fn().mockResolvedValue({
          hits: [{ score: 0.78 }],
          threshold: 0.6,
        }),
      } as never,
      {
        build: jest.fn().mockReturnValue({
          context: '[DOC] Tăng huyết áp >= 140/90 mmHg',
          citations: [
            {
              source: 'Internal Guideline',
              chunkId: 'chunk-internal-1',
              documentId: 'doc-1',
              score: 0.78,
              excerpt: 'Tăng huyết áp >= 140/90 mmHg',
              documentVersion: 1,
              title: 'Hướng dẫn tăng huyết áp',
            },
          ],
        }),
      } as never,
      { estimateConfidence: jest.fn().mockReturnValue(0.82) } as never,
      {
        buildChatHistory: jest.fn().mockReturnValue([]),
        buildUserPrompt: jest.fn().mockReturnValue('prompt'),
        getSystemPrompt: jest.fn().mockResolvedValue('system'),
      } as never,
      {
        generateMedicalAnswer: jest.fn().mockResolvedValue({
          text: 'Mức 140/90 mmHg cần theo dõi thêm.',
          usage: { inputTokens: 100, outputTokens: 50 },
        }),
      } as never,
      {} as never,
    );

    const response = await service.sendMessage(userId, conversationId, {
      message: 'Huyết áp 140/90 là gì?',
    });

    expect(selectConversation).toHaveBeenCalledWith(
      expect.stringContaining('userId'),
    );
    expect(insertMany).toHaveBeenCalledTimes(1);
    const insertedDocs = insertMany.mock.calls[0][0] as Array<
      Record<string, unknown>
    >;
    expect(insertedDocs).toHaveLength(1);
    expect(insertedDocs[0].role).toBe('assistant');
    expect(insertedDocs[0].groundedByRag).toBe(true);
    expect(response.data.messageCount).toBe(2);
    expect(response.data.groundedByRag).toBe(true);
    expect(response.data.citations[0]).not.toHaveProperty('chunkId');
  });

  it('strips PII and returns structured bilingual health profile summary', async () => {
    const userId = '507f1f77bcf86cd799439011';
    const generateHealthProfileSummary = jest.fn().mockResolvedValue({
      overview: 'Tổng quan ổn định.',
      recentVitalHighlights: ['Huyết áp 120/80 mmHg'],
      selfCareSuggestions: ['Đo huyết áp hằng ngày'],
      questionsForDoctor: ['Mục tiêu huyết áp phù hợp là bao nhiêu?'],
      disclaimer: 'Chỉ mang tính tham khảo.',
    });
    const service = new AiMessageOrchestrationService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { generateHealthProfileSummary } as never,
      {} as never,
      undefined,
      undefined,
      { readRecentMetrics: jest.fn().mockResolvedValue([{ value: 120 }]) } as never,
      undefined,
      {
        findById: jest.fn().mockReturnValue({
          select: () => ({
            lean: () => ({
              exec: jest.fn().mockResolvedValue({
                gender: 'male',
                dateOfBirth: new Date('1990-01-01'),
              }),
            }),
          }),
        }),
      } as never,
    );

    const res = await service.getHealthProfileSummary(userId, {
      language: 'vi',
      patientProfile: {
        fullName: 'Nguyen Van A',
        email: 'a@example.com',
        phone: '0900000000',
        chronicConditions: ['hypertension'],
      },
    });

    const gatewayInput = generateHealthProfileSummary.mock.calls[0][0];
    expect(gatewayInput.language).toBe('vi');
    expect(gatewayInput.patientProfile).not.toHaveProperty('fullName');
    expect(gatewayInput.patientProfile).not.toHaveProperty('email');
    expect(gatewayInput.patientProfile).not.toHaveProperty('phone');
    expect(gatewayInput.patientProfile.gender).toBe('male');
    expect(gatewayInput.patientProfile.chronicConditions).toEqual(['hypertension']);
    expect(res.statusCode).toBe(200);
    expect(res.metricsAnalyzedCount).toBe(1);
    expect(res.data.overview).toBe('Tổng quan ổn định.');
  });
});
