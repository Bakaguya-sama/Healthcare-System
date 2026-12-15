import {
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { UserRole } from '../../../../core/domain/user.enums';
import {
  CARE_SUMMARY_NARRATIVE_PORT,
  type CareSummaryNarrativePort,
} from '../../../ai-advisory/public-api';
import {
  CareSummary,
  CareSummaryDocument,
  CareSummaryStatus,
} from '../../domain/entities/care-summary.entity';
import {
  createDeterministicCareSummary,
  isNumericallyGrounded,
  validateCareSummaryContent,
} from '../../domain/summaries/care-summary-content';
import type { SummaryInputV1 } from '../../domain/reports/summary-input-v1';
import type { CareActor } from './care-program-rule.service';
import { CareReportService } from './care-report.service';

const PROMPT_VERSION = 'care-summary-v3';

type LeanCareSummary = CareSummary & { _id?: Types.ObjectId };

type SummaryFindOneQuery = {
  sort?: (spec: Record<string, 1 | -1>) => {
    lean: () => { exec: () => Promise<LeanCareSummary | null> };
  };
  lean: () => { exec: () => Promise<LeanCareSummary | null> };
};

@Injectable()
export class CareSummaryService {
  private readonly logger = new Logger(CareSummaryService.name);

  constructor(
    @InjectModel(CareSummary.name)
    private readonly summaries: Model<CareSummaryDocument>,
    private readonly reports: CareReportService,
    @Inject(CARE_SUMMARY_NARRATIVE_PORT)
    private readonly narrator: CareSummaryNarrativePort,
  ) {}

  private async findLatestSummary(
    filter: Record<string, unknown>,
  ): Promise<LeanCareSummary | null> {
    const query = this.summaries.findOne(
      filter,
    ) as unknown as SummaryFindOneQuery;
    const runner =
      typeof query.sort === 'function'
        ? query.sort({ summaryVersion: -1, _id: -1 })
        : query;
    return runner.lean().exec();
  }

  async generate(
    actor: CareActor,
    reportId: string,
    requestedAudience?: 'patient' | 'doctor',
    options?: { language?: 'vi' | 'en'; force?: boolean },
  ) {
    const audience =
      requestedAudience ??
      (actor.role === UserRole.DOCTOR ? 'doctor' : 'patient');
    if (actor.role === UserRole.PATIENT && audience !== 'patient')
      throw new HttpException(
        { code: 'CARE_FORBIDDEN', message: 'Care summary access is forbidden' },
        HttpStatus.FORBIDDEN,
      );
    const report = await this.reports.get(actor, reportId);
    const summaryInput = report.summaryInput as SummaryInputV1;
    const language: 'vi' | 'en' = options?.language === 'en' ? 'en' : 'vi';
    const baseUniqueKey = `${reportId}:${audience}:${language}:${PROMPT_VERSION}`;
    const escapedBaseKey = baseUniqueKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const reportObjectId = new Types.ObjectId(reportId);

    const audienceFilter = { reportId: reportObjectId, audience };
    const reuseFilter = {
      ...audienceFilter,
      promptVersion: PROMPT_VERSION,
      uniqueKey: { $regex: `^${escapedBaseKey}(?::v\\d+)?$` },
    };
    if (!options?.force) {
      const existing = await this.findLatestSummary(reuseFilter);
      if (existing?.status === CareSummaryStatus.GENERATED) return existing;
    }

    const startedAt = Date.now();
    let status = CareSummaryStatus.GENERATED;
    let reasonCodes: string[] = [];
    let content;
    try {
      const generated = await this.narrator.generate({
        audience,
        language,
        reportWindow: summaryInput.reportWindow,
        facts: summaryInput.facts,
      });
      const checked = validateCareSummaryContent(generated);
      if (
        !checked.valid ||
        !checked.content ||
        !isNumericallyGrounded(
          checked.content,
          summaryInput.facts,
          summaryInput.reportWindow,
        )
      ) {
        status = CareSummaryStatus.FALLBACK;
        reasonCodes = checked.valid
          ? ['summary_grounding_invalid']
          : checked.reasonCodes;
        this.logger.warn(
          `CareSummary fallback triggered for report=${reportId} audience=${audience} reasons=${reasonCodes.join(',')}`,
        );
        content = createDeterministicCareSummary({
          audience,
          missingData: summaryInput.facts.missingData,
          language,
          facts: summaryInput.facts,
        });
      } else content = checked.content;
    } catch (error) {
      status = CareSummaryStatus.FALLBACK;
      reasonCodes = ['summary_provider_unavailable'];
      this.logger.warn(
        `CareSummary provider fallback for report=${reportId} audience=${audience} error=${error instanceof Error ? error.name : 'unknown'}`,
      );
      content = createDeterministicCareSummary({
        audience,
        missingData: summaryInput.facts.missingData,
        language,
        facts: summaryInput.facts,
      });
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const latest = await this.findLatestSummary(audienceFilter);
      const summaryVersion = (latest?.summaryVersion ?? 0) + 1;
      const uniqueKey =
        summaryVersion === 1
          ? baseUniqueKey
          : `${baseUniqueKey}:v${summaryVersion}`;
      try {
        return await this.summaries.create({
          reportId: reportObjectId,
          patientCareProgramId: new Types.ObjectId(
            String(report.patientCareProgramId),
          ),
          patientId: new Types.ObjectId(String(report.patientId)),
          careRuleId: new Types.ObjectId(String(report.careRuleId)),
          audience,
          status,
          summaryVersion,
          uniqueKey,
          content,
          citations: [],
          provider:
            status === CareSummaryStatus.GENERATED ? 'gemini' : undefined,
          model:
            status === CareSummaryStatus.GENERATED
              ? 'gemini-2.5-flash-lite'
              : undefined,
          promptVersion: PROMPT_VERSION,
          ruleVersion: 1,
          inputHash: summaryInput.provenance.inputHash,
          validation: {
            schemaValid: status === CareSummaryStatus.GENERATED,
            groundingValid: status === CareSummaryStatus.GENERATED,
            safetyValid: status === CareSummaryStatus.GENERATED,
            reasonCodes,
          },
          latencyMs: Date.now() - startedAt,
        });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        if (!options?.force) {
          const winner = await this.findLatestSummary(reuseFilter);
          if (winner?.status === CareSummaryStatus.GENERATED) return winner;
        }
      }
    }
    throw new ConflictException(
      'Care summary changed concurrently. Retry the request.',
    );
  }
}
