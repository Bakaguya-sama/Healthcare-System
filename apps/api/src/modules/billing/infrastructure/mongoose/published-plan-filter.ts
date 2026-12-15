import { PlanStatus } from '../../domain/entities/plan.entity';

export function publishedPlanFilter(now: Date) {
  return {
    status: PlanStatus.PUBLISHED,
    $and: [
      {
        $or: [
          { effectiveFrom: { $exists: false } },
          { effectiveFrom: { $lte: now } },
        ],
      },
      {
        $or: [
          { effectiveUntil: { $exists: false } },
          { effectiveUntil: { $gt: now } },
        ],
      },
    ],
  };
}
