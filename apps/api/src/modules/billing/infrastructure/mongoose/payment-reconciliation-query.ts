import type { PipelineStage } from 'mongoose';
import { confirmedPaymentFilter } from './payment-capture-query';

export function appendReconciliationState(): PipelineStage.FacetPipelineStage[] {
  return [
    {
      $lookup: {
        from: 'subscriptions',
        localField: '_id',
        foreignField: 'sourceOrderId',
        pipeline: [{ $project: { _id: 1 } }],
        as: 'grants',
      },
    },
    {
      $lookup: {
        from: 'subscriptions',
        localField: '_id',
        foreignField: 'nextPlanOrderId',
        pipeline: [
          {
            $match: {
              status: { $in: ['active', 'expired'] },
              source: 'payment',
            },
          },
          { $sort: { nextPlanStartsAt: 1, _id: 1 } },
          { $limit: 1 },
          { $project: { nextPlanStartsAt: 1 } },
        ],
        as: 'scheduled',
      },
    },
    {
      $lookup: {
        from: 'paymenttransactions',
        localField: '_id',
        foreignField: 'orderId',
        let: { orderAmount: '$amount' },
        pipeline: [
          {
            $match: {
              ...confirmedPaymentFilter,
              provider: 'vnpay',
              $expr: { $eq: ['$amount', '$$orderAmount'] },
            },
          },
          { $limit: 1 },
          { $project: { _id: 1 } },
        ],
        as: 'paymentEvidence',
      },
    },
    {
      $set: {
        nextPlanStartsAt: { $first: '$scheduled.nextPlanStartsAt' },
        reconciliationStatus: {
          $switch: {
            branches: [
              {
                case: {
                  $or: [
                    { $eq: ['$reconciliationStatus', 'review_required'] },
                    { $eq: ['$paymentEvidenceReview', true] },
                    {
                      $and: [
                        { $eq: ['$status', 'paid'] },
                        { $eq: [{ $size: '$paymentEvidence' }, 0] },
                      ],
                    },
                  ],
                },
                then: 'review_required',
              },
              {
                case: {
                  $and: [
                    { $eq: ['$status', 'paid'] },
                    { $ne: ['$refundGrantState', 'refunded'] },
                    { $eq: [{ $size: '$grants' }, 0] },
                    { $eq: [{ $size: '$scheduled' }, 0] },
                  ],
                },
                then: 'grant_missing',
              },
              {
                case: {
                  $in: ['$status', ['paid', 'refund_pending', 'refunded']],
                },
                then: 'verified',
              },
            ],
            default: 'unconfirmed',
          },
        },
      },
    },
    { $project: { grants: 0, scheduled: 0, paymentEvidence: 0 } },
  ];
}
