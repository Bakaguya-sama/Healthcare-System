import {
  createDeterministicCareSummary,
  isNumericallyGrounded,
  validateCareSummaryContent,
} from './care-summary-content';

describe('CareSummary content guard', () => {
  it('rejects a prescription-like claim', () => {
    expect(
      validateCareSummaryContent({
        overview: 'You should stop taking medication.',
        observations: [],
        missingData: [],
        alertsToMention: [],
        questionsForDoctor: [],
        disclaimer: 'Informational only.',
      }),
    ).toEqual({
      valid: false,
      reasonCodes: ['summary_safety_forbidden_claim'],
    });
  });

  it('creates a fact-free fallback when narrative generation is unavailable', () => {
    expect(
      createDeterministicCareSummary({ audience: 'patient', missingData: [{}] })
        .missingData,
    ).toHaveLength(1);
  });

  it('rejects narrative numbers that are absent from report facts', () => {
    const content = createDeterministicCareSummary({
      audience: 'patient',
      missingData: [],
    });
    content.overview = 'The value is 120.';
    expect(
      isNumericallyGrounded(content, { statistics: { systolic: 118 } }),
    ).toBe(false);
  });

  it('allows adherence percentage derived from 0-1 adherence and reportWindow day spans', () => {
    const content = createDeterministicCareSummary({
      audience: 'doctor',
      missingData: [],
      language: 'vi',
    });
    expect(content.overview).toContain('tổng hợp');
    content.overview = 'Trong 7 ngày qua, tỷ lệ hoàn thành nhiệm vụ đạt 100%.';
    expect(
      isNumericallyGrounded(
        content,
        { statistics: { taskStats: { adherence: 1 } } },
        {
          start: '2026-10-01T00:00:00.000Z',
          end: '2026-10-08T00:00:00.000Z',
        },
      ),
    ).toBe(true);
  });

  it('grounds Vietnamese formatted dates from ISO reportWindow, real statistics.tasks.adherence, and emergency hotline 115', () => {
    const content = createDeterministicCareSummary({
      audience: 'patient',
      missingData: [],
      language: 'vi',
    });
    content.overview =
      'Kỳ báo cáo 7 ngày từ 25/11/2026 đến 02/12/2026 (ngày 2 tháng 12) đạt 66,7% nhiệm vụ; tâm thu giảm 5 mmHg.';
    content.disclaimer = 'Không thay thế dịch vụ cấp cứu 115.';
    expect(
      isNumericallyGrounded(
        content,
        {
          statistics: {
            tasks: { expected: 3, completed: 2, missed: 1, adherence: 0.667 },
            metrics: {
              'blood_pressure.systolic': { average: 130.4, delta: -5 },
            },
          },
        },
        {
          start: '2026-11-25T00:00:00.000Z',
          end: '2026-12-02T00:00:00.000Z',
        },
      ),
    ).toBe(true);
  });

  it('synthesizes non-empty deterministic fallback observations when Day-1 facts have zero closed records', () => {
    const content = createDeterministicCareSummary({
      audience: 'patient',
      missingData: [],
      language: 'vi',
      facts: {
        statistics: {
          tasks: { expected: 0, completed: 0, missed: 0, adherence: null },
          metrics: {},
          alerts: { total: 0, open: 0 },
        },
      },
    });
    expect(content.observations.length).toBeGreaterThan(0);
    expect(content.missingData.length).toBeGreaterThan(0);
  });
});
