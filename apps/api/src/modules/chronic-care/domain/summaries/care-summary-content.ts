export type CareSummaryContent = {
  overview: string;
  observations: string[];
  missingData: string[];
  alertsToMention: string[];
  questionsForDoctor: string[];
  disclaimer: string;
};

const CONTENT_KEYS = [
  'overview',
  'observations',
  'missingData',
  'alertsToMention',
  'questionsForDoctor',
  'disclaimer',
] as const;
const FORBIDDEN_LANGUAGE =
  /\b(diagnos(?:is|e|ed)|prescri(?:be|ption)|dose|dosage|stop (?:taking|medication)|replace your (?:doctor|treatment)|definitely)\b|(?:ngừng uống thuốc|tự ý bỏ thuốc|tự kê đơn|kê đơn thuốc|chẩn đoán xác định)/i;

const METRIC_LABELS: Record<
  string,
  { vi: string; en: string; unit: string }
> = {
  'blood_pressure.systolic': {
    vi: 'Huyết áp tâm thu',
    en: 'Systolic blood pressure',
    unit: 'mmHg',
  },
  'blood_pressure.diastolic': {
    vi: 'Huyết áp tâm trương',
    en: 'Diastolic blood pressure',
    unit: 'mmHg',
  },
  'blood_pressure.pulse': { vi: 'Nhịp mạch', en: 'Pulse rate', unit: 'bpm' },
  'heart_rate.heartRate': { vi: 'Nhịp tim', en: 'Heart rate', unit: 'bpm' },
  'heart_rate.bpm': { vi: 'Nhịp tim', en: 'Heart rate', unit: 'bpm' },
  'blood_glucose.glucose': {
    vi: 'Đường huyết',
    en: 'Blood glucose',
    unit: 'mg/dL',
  },
  'blood_glucose.value': {
    vi: 'Đường huyết',
    en: 'Blood glucose',
    unit: 'mg/dL',
  },
  'weight.weight': { vi: 'Cân nặng', en: 'Weight', unit: 'kg' },
  'weight.value': { vi: 'Cân nặng', en: 'Weight', unit: 'kg' },
  'spo2.spo2': { vi: 'SpO2', en: 'SpO2', unit: '%' },
  'temperature.temperature': {
    vi: 'Nhiệt độ',
    en: 'Temperature',
    unit: '°C',
  },
};

function normalizeUnsignedNum(raw: string): string {
  const [intPart, decPart] = raw.split('.');
  const strippedInt = intPart.replace(/^0+(?=\d)/, '');
  return decPart !== undefined ? `${strippedInt}.${decPart}` : strippedInt;
}

function collectNumericFromFacts(
  value: unknown,
  target: Set<string>,
  depth = 0,
): void {
  if (depth > 8 || value === null || value === undefined) return;
  if (typeof value === 'number' && Number.isFinite(value)) {
    target.add(String(value));
    target.add(String(Math.abs(value)));
    if (!Number.isInteger(value)) {
      const abs = Math.abs(value);
      for (const candidate of [
        Math.round(value),
        Math.floor(value),
        Math.ceil(value),
        Math.round(value * 10) / 10,
        Math.round(abs),
        Math.floor(abs),
        Math.ceil(abs),
        Math.round(abs * 10) / 10,
      ]) {
        target.add(String(candidate));
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectNumericFromFacts(item, target, depth + 1);
    }
    return;
  }
  if (typeof value === 'object') {
    for (const nested of Object.values(value as Record<string, unknown>)) {
      collectNumericFromFacts(nested, target, depth + 1);
    }
  }
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === 'string')
  );
}

export function validateCareSummaryContent(value: unknown): {
  valid: boolean;
  reasonCodes: string[];
  content?: CareSummaryContent;
} {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return { valid: false, reasonCodes: ['summary_schema_invalid'] };
  const source = value as Record<string, unknown>;
  if (Object.keys(source).some((key) => !CONTENT_KEYS.includes(key as never)))
    return { valid: false, reasonCodes: ['summary_schema_invalid'] };
  if (
    typeof source.overview !== 'string' ||
    typeof source.disclaimer !== 'string' ||
    !isStringArray(source.observations) ||
    !isStringArray(source.missingData) ||
    !isStringArray(source.alertsToMention) ||
    !isStringArray(source.questionsForDoctor)
  )
    return { valid: false, reasonCodes: ['summary_schema_invalid'] };
  const content: CareSummaryContent = {
    overview: source.overview,
    observations: source.observations,
    missingData: source.missingData,
    alertsToMention: source.alertsToMention,
    questionsForDoctor: source.questionsForDoctor,
    disclaimer: source.disclaimer,
  };
  const text = Object.values(content).flat().join(' ');
  if (FORBIDDEN_LANGUAGE.test(text))
    return { valid: false, reasonCodes: ['summary_safety_forbidden_claim'] };
  return { valid: true, reasonCodes: [], content };
}

export function createDeterministicCareSummary(input: {
  audience: 'patient' | 'doctor';
  missingData: unknown[];
  language?: 'vi' | 'en';
  facts?: {
    statistics?: Record<string, unknown>;
    missingData?: unknown[];
  };
}): CareSummaryContent {
  const isEn = input.language === 'en';
  const statistics = input.facts?.statistics;
  const tasksBlock = (statistics?.tasks ?? statistics?.taskStats) as
    | {
        expected?: number;
        completed?: number;
        missed?: number;
        adherence?: number | null;
      }
    | undefined;
  const metricsMap = (statistics?.metrics ?? {}) as Record<
    string,
    {
      count?: number;
      minimum?: number;
      maximum?: number;
      average?: number;
      latest?: number;
    }
  >;
  const alertsBlock = statistics?.alerts as
    | { total?: number; open?: number }
    | undefined;

  const observations: string[] = [];
  if (input.facts) {
    const expected = Number(tasksBlock?.expected ?? 0);
    const completed = Number(tasksBlock?.completed ?? 0);
    if (expected > 0) {
      const pct =
        typeof tasksBlock?.adherence === 'number'
          ? Math.round(tasksBlock.adherence * 100)
          : Math.round((completed / expected) * 100);
      observations.push(
        isEn
          ? `Completed ${completed}/${expected} planned care tasks (${pct}% adherence) in this finalized period.`
          : `Đã hoàn thành ${completed}/${expected} nhiệm vụ chăm sóc theo kế hoạch (tỷ lệ tuân thủ ${pct}%) trong kỳ đã chốt sổ.`,
      );
    }
    const metricEntries = Object.entries(metricsMap)
      .filter(([, stat]) => Number(stat?.count ?? 0) > 0)
      .slice(0, 4);
    for (const [key, stat] of metricEntries) {
      const meta = METRIC_LABELS[key] ?? { vi: key, en: key, unit: '' };
      const unitSuffix = meta.unit ? ` ${meta.unit}` : '';
      observations.push(
        isEn
          ? `${meta.en}: ${stat.count} reading(s), average ${stat.average ?? stat.latest ?? '—'}${unitSuffix} (range ${stat.minimum ?? '—'}–${stat.maximum ?? '—'}${unitSuffix}).`
          : `${meta.vi}: ${stat.count} lần đo, trung bình ${stat.average ?? stat.latest ?? '—'}${unitSuffix} (dao động ${stat.minimum ?? '—'}–${stat.maximum ?? '—'}${unitSuffix}).`,
      );
    }
    if (observations.length === 0) {
      observations.push(
        isEn
          ? 'No finalized health readings or completed care tasks were recorded before the daily cutoff in this reporting window.'
          : 'Chưa có chỉ số đo hoặc nhiệm vụ chăm sóc nào được ghi nhận trong các ngày đã chốt sổ của kỳ báo cáo này.',
      );
    }
  }

  const alertsTotal = Number(alertsBlock?.total ?? 0);
  const alertsOpen = Number(alertsBlock?.open ?? 0);
  const alertsToMention: string[] =
    alertsTotal > 0
      ? [
          isEn
            ? `${alertsTotal} health alert(s) were recorded in this period (${alertsOpen} still open for review).`
            : `Ghi nhận ${alertsTotal} cảnh báo sức khỏe trong kỳ (${alertsOpen} cảnh báo đang mở cần theo dõi).`,
        ]
      : [];

  const noClosedFactsYet =
    Boolean(input.facts) &&
    Number(tasksBlock?.expected ?? 0) === 0 &&
    Object.values(metricsMap).every((stat) => Number(stat?.count ?? 0) === 0);

  const missingData: string[] =
    input.missingData.length > 0
      ? [
          isEn
            ? `${input.missingData.length} planned monitoring task(s) or reading(s) were not completed in this reporting period.`
            : `Có ${input.missingData.length} nhiệm vụ hoặc lượt đo theo kế hoạch chưa hoàn thành trong kỳ báo cáo này.`,
        ]
      : noClosedFactsYet
        ? [
            isEn
              ? 'No prior finalized daily records exist before the 00:00 cutoff yet; readings and tasks logged today will appear in the next period.'
              : 'Chưa có dữ liệu của các ngày đã chốt trước mốc 00:00; các chỉ số và nhiệm vụ ghi nhận hôm nay sẽ được tổng hợp ở kỳ tiếp theo.',
          ]
        : [];

  if (isEn) {
    return {
      overview:
        'This summary is based on the recorded report facts for this period.',
      observations,
      missingData,
      alertsToMention,
      questionsForDoctor:
        input.audience === 'doctor'
          ? ['Review the deterministic report facts and any outstanding alerts.']
          : [
              'Which target metrics should I prioritize during the next monitoring period?',
            ],
      disclaimer:
        'This summary is informational and does not replace advice from your healthcare professional or emergency services.',
    };
  }

  return {
    overview:
      'Bản tóm tắt này được tổng hợp từ các dữ liệu theo dõi đã ghi nhận trong kỳ báo cáo.',
    observations,
    missingData,
    alertsToMention,
    questionsForDoctor:
      input.audience === 'doctor'
        ? [
            'Đối chiếu các chỉ số thực tế trong kỳ báo cáo và các cảnh báo chưa xử lý.',
          ]
        : [
            'Những mục tiêu chỉ số nào tôi cần ưu tiên duy trì trong kỳ theo dõi tiếp theo?',
          ],
    disclaimer:
      'Thông tin tóm tắt chỉ mang tính chất hỗ trợ theo dõi, không thay thế tư vấn, chẩn đoán hoặc chỉ định của bác sĩ hay dịch vụ cấp cứu.',
  };
}

export function isNumericallyGrounded(
  content: CareSummaryContent,
  facts: unknown,
  reportWindow?: { start?: string; end?: string },
): boolean {
  const sourceNumbers = new Set<string>(['0', '115']);
  const factsJson = JSON.stringify(facts) ?? '';
  for (const raw of factsJson.match(/\d+(?:\.\d+)?/g) ?? []) {
    sourceNumbers.add(raw);
    sourceNumbers.add(normalizeUnsignedNum(raw));
  }
  collectNumericFromFacts(facts, sourceNumbers);

  if (reportWindow) {
    const windowJson = JSON.stringify(reportWindow) ?? '';
    for (const raw of windowJson.match(/\d+(?:\.\d+)?/g) ?? []) {
      sourceNumbers.add(raw);
      sourceNumbers.add(normalizeUnsignedNum(raw));
    }
    if (reportWindow.start && reportWindow.end) {
      const startMs = Date.parse(reportWindow.start);
      const endMs = Date.parse(reportWindow.end);
      if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
        const daySpan = Math.max(1, Math.round((endMs - startMs) / 86400000));
        sourceNumbers.add(String(daySpan));
      }
    }
  }

  const statistics =
    facts &&
    typeof facts === 'object' &&
    'statistics' in (facts as Record<string, unknown>)
      ? ((facts as { statistics?: Record<string, unknown> }).statistics ??
        undefined)
      : undefined;
  const tasksBlock =
    (statistics?.tasks as { adherence?: unknown } | undefined) ??
    (statistics?.taskStats as { adherence?: unknown } | undefined);
  if (
    tasksBlock &&
    typeof tasksBlock.adherence === 'number' &&
    Number.isFinite(tasksBlock.adherence)
  ) {
    const pctRounded = Math.round(tasksBlock.adherence * 100);
    const pctOneDecimal = Math.round(tasksBlock.adherence * 1000) / 10;
    sourceNumbers.add(String(pctRounded));
    sourceNumbers.add(String(pctOneDecimal));
  }

  const narrativeJson = (JSON.stringify(content) ?? '').replace(
    /(\d),(\d{1,2})(?!\d)/g,
    '$1.$2',
  );
  const narrativeNumbers = narrativeJson.match(/\d+(?:\.\d+)?/g) ?? [];
  return narrativeNumbers.every(
    (num) =>
      sourceNumbers.has(num) || sourceNumbers.has(normalizeUnsignedNum(num)),
  );
}
