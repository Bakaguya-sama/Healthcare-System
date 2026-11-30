import { ConflictException, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import {
  AuditLog,
  type AuditLogDocument,
} from '../../../../platform-audit/public-api';
import {
  CallInvitationRecord,
  type CallInvitationDocument,
} from '../schemas/call-invitation.schema';
import { Connection, Model, Types } from 'mongoose';
import { OutboxService } from '../../../../../infrastructure/outbox/outbox.service';
import type {
  CallInvitation,
  CallInvitationsPort,
} from '../../../application/ports/call-invitations.port';

type Row = CallInvitation & { requestKey: string; active: boolean };

@Injectable()
export class MongooseCallInvitationsRepository implements CallInvitationsPort {
  constructor(
    @InjectConnection() private readonly db: Connection,
    @InjectModel(CallInvitationRecord.name)
    private readonly invitations: Model<CallInvitationDocument>,
    @InjectModel(AuditLog.name)
    private readonly audits: Model<AuditLogDocument>,
    private readonly outbox: OutboxService,
  ) {}

  private view({
    id,
    consultationId,
    callerId,
    calleeId,
    callerFamily,
    calleeFamily,
    mode,
    status,
    version,
    createdAt,
    expiresAt,
    updatedAt,
  }: Row): CallInvitation {
    return {
      id,
      consultationId,
      callerId,
      calleeId,
      callerFamily,
      calleeFamily,
      mode,
      status,
      version,
      createdAt,
      expiresAt,
      updatedAt,
    };
  }

  async find(id: string) {
    const row = await this.invitations.findOne({ id }).lean().exec();
    return row && this.view(row);
  }

  async active(consultationId: string) {
    const row = await this.invitations
      .findOne({ consultationId, active: true })
      .lean()
      .exec();
    return row && this.view(row);
  }

  async create(call: CallInvitation, requestKey: string) {
    const selector = {
      consultationId: call.consultationId,
      callerId: call.callerId,
      requestKey,
    };
    try {
      return await this.db.transaction(async (session) => {
        const prior = await this.invitations
          .findOne(selector)
          .session(session)
          .lean()
          .exec();
        if (prior) return this.replay(prior, call);
        await this.invitations.create([{ ...call, requestKey, active: true }], {
          session,
        });
        await this.audits.create(
          [
            {
              domain: 'consultation',
              entityType: 'call_invitation',
              entityId: new Types.ObjectId(call.id),
              action: 'invite',
              actorId: new Types.ObjectId(call.callerId),
              toStatus: 'ringing',
            },
          ],
          { session },
        );
        await this.outbox.enqueue(
          {
            eventType: 'consultation.call.invited.v1',
            aggregateType: 'consultation_call',
            aggregateId: new Types.ObjectId(call.id),
            idempotencyKey: 'call:invite:' + call.id,
            payload: { callId: call.id },
          },
          session,
        );
        await this.outbox.enqueue(
          {
            eventType: 'consultation.call.expire.v1',
            aggregateType: 'consultation_call',
            aggregateId: new Types.ObjectId(call.id),
            idempotencyKey: 'call:expiry:' + call.id,
            payload: { callId: call.id },
            availableAt: call.expiresAt,
          },
          session,
        );
        return call;
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const prior = await this.invitations.findOne(selector).lean().exec();
      if (prior) return this.replay(prior, call);
      throw new ConflictException('CALL_ALREADY_ACTIVE');
    }
  }

  private replay(prior: Row, call: CallInvitation) {
    if (prior.mode !== call.mode || prior.callerFamily !== call.callerFamily)
      throw new ConflictException('CALL_IDEMPOTENCY_CONFLICT');
    return this.view(prior);
  }

  async transition(
    call: CallInvitation,
    status: CallInvitation['status'],
    actorId: string,
    family?: string,
  ) {
    return this.db.transaction(async (session) => {
      const expiry =
        status === 'expired'
          ? { $lte: ['$expiresAt', '$$NOW'] }
          : { $gt: ['$expiresAt', '$$NOW'] };
      const row = await this.invitations
        .findOneAndUpdate(
          {
            id: call.id,
            status: call.status,
            version: call.version,
            ...(call.status === 'ringing' && { $expr: expiry }),
          },
          {
            $set: {
              status,
              active: status === 'accepted',
              ...(family && { calleeFamily: family }),
            },
            $inc: { version: 1 },
            $currentDate: { updatedAt: true },
          },
          { returnDocument: 'after', session },
        )
        .lean()
        .exec();
      if (!row) return null;
      await this.audits.create(
        [
          {
            domain: 'consultation',
            entityType: 'call_invitation',
            entityId: new Types.ObjectId(call.id),
            action: 'transition',
            fromStatus: call.status,
            toStatus: status,
            ...(actorId !== 'system' && {
              actorId: new Types.ObjectId(actorId),
            }),
          },
        ],
        { session },
      );
      await this.outbox.enqueue(
        {
          eventType: 'consultation.call.changed.v1',
          aggregateType: 'consultation_call',
          aggregateId: new Types.ObjectId(call.id),
          idempotencyKey: 'call:change:' + call.id + ':' + row.version,
          payload: { callId: call.id, actorId, status },
        },
        session,
      );
      return this.view(row);
    });
  }
}
