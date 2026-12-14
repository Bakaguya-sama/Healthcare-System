import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import {
  Plan,
  PlanDocument,
  PlanStatus,
} from '../../domain/entities/plan.entity';
import { BillingCommands } from '../../infrastructure/mongoose/billing-commands';
import { AuditLog } from '../../../platform-audit/public-api';

export type PlanDraftInput = Pick<
  Plan,
  | 'code'
  | 'name'
  | 'description'
  | 'price'
  | 'currency'
  | 'durationDays'
  | 'aiRequestLimit'
  | 'aiTokenLimit'
  | 'aiQuotaPeriod'
  | 'consultationLimitPerCycle'
  | 'activeCareProgramLimit'
  | 'familyLinkLimit'
  | 'benefits'
>;
@Injectable()
export class PlanAdministrationService {
  constructor(
    @InjectModel(Plan.name) private readonly plans: Model<PlanDocument>,
    @InjectModel(AuditLog.name) private readonly audits: Model<AuditLog>,
    private readonly commands: BillingCommands,
  ) {}
  async execute(
    actor: string,
    key: string,
    command:
      | { action: 'draft_create'; input: PlanDraftInput }
      | {
          action: 'draft_update';
          id: string;
          input: Partial<Omit<PlanDraftInput, 'code'>>;
        }
      | { action: 'publish' | 'retire'; id: string }
      | { action: 'deploy_defaults' },
  ) {
    return this.commands
      .transaction(actor, key, command, async (session) => {
        switch (command.action) {
          case 'draft_create':
            return this.project(
              await this.createDraft(actor, command.input, session),
            );
          case 'draft_update':
            return this.updateDraft(actor, command.id, command.input, session);
          case 'publish':
            return this.project(await this.publish(actor, command.id, session));
          case 'retire':
            return this.project(await this.retire(actor, command.id, session));
          case 'deploy_defaults':
            return (await this.deployDefaultPlans(actor, session)).map((plan) =>
              this.project(plan),
            );
        }
      })
      .catch((error) => {
        if ((error as { code?: number }).code === 11000)
          throw new ConflictException('Plan version changed concurrently');
        throw error;
      });
  }
  private async createDraft(
    adminId: string,
    input: PlanDraftInput,
    session: ClientSession,
  ) {
    const code = input.code.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{1,31}$/.test(code))
      throw new BadRequestException('Invalid plan code');
    const latest = await this.plans
      .findOne({ code })
      .sort({ version: -1 })
      .session(session)
      .lean();
    const [plan] = await this.plans.create(
      [
        {
          ...input,
          code,
          version: (latest?.version ?? 0) + 1,
          status: PlanStatus.DRAFT,
          createdBy: new Types.ObjectId(adminId),
        },
      ],
      { session },
    );
    await this.audit(plan, adminId, 'plan_draft_created', session);
    return plan;
  }
  private async publish(
    adminId: string,
    planId: string,
    session: ClientSession,
  ) {
    this.id(planId);
    const plan = await this.plans
      .findOne({ _id: planId, status: PlanStatus.DRAFT })
      .session(session);
    if (!plan) throw new NotFoundException('Draft plan not found');
    const now = new Date();
    await this.plans.updateMany(
      { code: plan.code, status: PlanStatus.PUBLISHED },
      {
        $set: {
          status: PlanStatus.RETIRED,
          retiredAt: now,
          retiredBy: new Types.ObjectId(adminId),
        },
      },
      { session },
    );
    plan.status = PlanStatus.PUBLISHED;
    plan.publishedAt = now;
    plan.publishedBy = new Types.ObjectId(adminId);
    plan.effectiveFrom = now;
    await plan.save({ session });
    await this.audit(plan, adminId, 'plan_published', session);
    return plan;
  }
  private async retire(
    adminId: string,
    planId: string,
    session: ClientSession,
  ) {
    this.id(planId);
    const plan = await this.plans
      .findOne({ _id: planId, status: PlanStatus.PUBLISHED })
      .session(session);
    if (!plan) throw new NotFoundException('Published plan not found');
    if (plan.code === 'FREE')
      throw new BadRequestException(
        'FREE plan must be replaced by publishing a newer draft',
      );
    plan.status = PlanStatus.RETIRED;
    plan.retiredAt = new Date();
    plan.retiredBy = new Types.ObjectId(adminId);
    await plan.save({ session });
    await this.audit(plan, adminId, 'plan_retired', session);
    return plan;
  }
  async list(query: {
    page: number;
    limit: number;
    code?: string;
    status?: PlanStatus;
  }) {
    const { page, limit, code, status } = query;
    const filter = { ...(code && { code }), ...(status && { status }) };
    const [rows, total] = await Promise.all([
      this.plans
        .find(filter)
        .sort({ code: 1, version: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.plans.countDocuments(filter).exec(),
    ]);
    return {
      items: rows.map((plan) => this.project(plan)),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    };
  }

  async get(id: string) {
    this.id(id);
    const plan = await this.plans.findById(id).exec();
    if (!plan) throw new NotFoundException('Plan not found');
    return this.project(plan);
  }

  private async updateDraft(
    adminId: string,
    id: string,
    input: Partial<Omit<PlanDraftInput, 'code'>>,
    session: ClientSession,
  ) {
    this.id(id);
    if (!Object.keys(input).length)
      throw new BadRequestException('No draft fields supplied');
    const plan = await this.plans
      .findOneAndUpdate(
        { _id: id, status: PlanStatus.DRAFT },
        { $set: input },
        { session, returnDocument: 'after', runValidators: true },
      )
      .exec();
    if (!plan)
      throw new ConflictException(
        'Plan is no longer a draft or does not exist',
      );
    await this.audit(plan, adminId, 'plan_draft_updated', session);
    return this.project(plan);
  }

  project(plan: PlanDocument) {
    const {
      code,
      version,
      status,
      name,
      description,
      price,
      currency,
      durationDays,
      aiRequestLimit,
      aiTokenLimit,
      aiQuotaPeriod,
      consultationLimitPerCycle,
      activeCareProgramLimit,
      familyLinkLimit,
      benefits,
      effectiveFrom,
      effectiveUntil,
    } = plan;
    return {
      id: String(plan._id),
      code,
      version,
      status,
      name,
      description,
      price,
      currency,
      durationDays,
      aiRequestLimit,
      aiTokenLimit,
      aiQuotaPeriod,
      consultationLimitPerCycle,
      activeCareProgramLimit,
      familyLinkLimit,
      benefits,
      effectiveFrom,
      effectiveUntil,
    };
  }
  private async deployDefaultPlans(adminId: string, session: ClientSession) {
    const created: PlanDocument[] = [];
    for (const input of DEFAULT_PLAN_ARTIFACTS) {
      const existing = await this.plans
        .findOne({ code: input.code, status: PlanStatus.PUBLISHED })
        .session(session)
        .exec();
      if (existing) {
        created.push(existing);
        continue;
      }
      const draft = await this.createDraft(adminId, input, session);
      created.push(await this.publish(adminId, String(draft._id), session));
    }
    return created;
  }
  private id(value: string) {
    if (!Types.ObjectId.isValid(value))
      throw new BadRequestException('Invalid plan ID');
  }
  private async audit(
    plan: PlanDocument,
    adminId: string,
    action: string,
    session: import('mongoose').ClientSession,
  ) {
    await this.audits.create(
      [
        {
          domain: 'billing',
          entityType: 'Plan',
          entityId: plan._id,
          actorId: new Types.ObjectId(adminId),
          action,
          metadata: { code: plan.code, version: plan.version },
        },
      ],
      { session },
    );
  }
}

const DEFAULT_PLAN_ARTIFACTS: PlanDraftInput[] = [
  {
    code: 'FREE',
    name: 'Free',
    price: 0,
    currency: 'VND',
    durationDays: 30,
    aiRequestLimit: 10,
    aiTokenLimit: 25_000,
    aiQuotaPeriod: 'day',
    consultationLimitPerCycle: 1,
    activeCareProgramLimit: 1,
    familyLinkLimit: 1,
    benefits: { weeklyAiSummary: false },
  },
  {
    code: 'PLUS',
    name: 'Plus',
    price: 99000,
    currency: 'VND',
    durationDays: 30,
    aiRequestLimit: 40,
    aiTokenLimit: 120_000,
    aiQuotaPeriod: 'day',
    consultationLimitPerCycle: 3,
    activeCareProgramLimit: 3,
    familyLinkLimit: 3,
    benefits: { weeklyAiSummary: true, summaryTokenBudget: 15_000 },
  },
  {
    code: 'CARE',
    name: 'Care',
    price: 199000,
    currency: 'VND',
    durationDays: 30,
    aiRequestLimit: 80,
    aiTokenLimit: 250_000,
    aiQuotaPeriod: 'day',
    consultationLimitPerCycle: 6,
    activeCareProgramLimit: 6,
    familyLinkLimit: 5,
    benefits: {
      weeklyAiSummary: true,
      summaryTokenBudget: 30_000,
      doctorReview: true,
    },
  },
];
