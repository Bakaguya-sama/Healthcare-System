import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { createHash } from 'node:crypto';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import { AuditLog } from '../../../platform-audit/public-api';

interface Receipt {
  _id: string;
  fingerprint: string;
  result?: object;
}

@Injectable()
export class BillingCommands {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(AuditLog.name) private readonly audits: Model<AuditLog>,
  ) {}

  atomic<T>(execute: (session: ClientSession) => Promise<T>) {
    return this.connection.transaction(execute);
  }

  async transaction<T extends object>(
    actor: string,
    key: string,
    intent: object,
    execute: (session: ClientSession) => Promise<T>,
  ): Promise<T> {
    const receipt = this.identity(actor, key, intent);
    try {
      return await this.connection.transaction(async (session) => {
        const previous = await this.receipts.findOne(
          { _id: receipt._id },
          { session },
        );
        if (previous) return this.replay<T>(previous, receipt.fingerprint);
        await this.receipts.insertOne(receipt, { session });
        const result = await execute(session);
        await this.receipts.updateOne(
          { _id: receipt._id },
          { $set: { result } },
          { session },
        );
        return result;
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const previous = await this.receipts.findOne({ _id: receipt._id });
      if (!previous) throw error;
      return this.replay<T>(previous, receipt.fingerprint);
    }
  }

  audit(
    actor: string,
    id: Types.ObjectId,
    action: string,
    metadata: Record<string, unknown>,
    session?: ClientSession,
  ) {
    return this.audits.create(
      [
        {
          domain: 'billing',
          entityType: 'PaymentOrder',
          entityId: id,
          actorId: new Types.ObjectId(actor),
          action,
          metadata,
        },
      ],
      { session },
    );
  }

  recordPaymentReview(
    orderId: Types.ObjectId,
    metadata: {
      providerTransactionNo: string | null;
      amount: number;
      receivedAt: Date;
    },
    session: ClientSession,
  ) {
    // The caller serializes these writes through the order in the same transaction.
    return this.audits
      .updateOne(
        {
          domain: 'billing',
          entityType: 'PaymentOrder',
          entityId: orderId,
          action: 'payment_ipn_review_required',
          'metadata.providerTransactionNo': metadata.providerTransactionNo,
        },
        { $setOnInsert: { metadata } },
        { upsert: true, session },
      )
      .exec();
  }

  private get receipts() {
    return this.connection.db!.collection<Receipt>('billingcommandreceipts');
  }

  private identity(actor: string, key: string, intent: object) {
    if (!key?.trim() || key.trim().length > 128)
      throw new BadRequestException(
        'Idempotency-Key is required and must be at most 128 characters',
      );
    const hash = (value: string) =>
      createHash('sha256').update(value).digest('hex');
    return {
      _id: hash(`${actor}:${key.trim()}`),
      fingerprint: hash(JSON.stringify(intent)),
    };
  }

  private replay<T extends object>(receipt: Receipt, fingerprint: string) {
    if (receipt.fingerprint !== fingerprint)
      throw new ConflictException({
        code: 'BILLING_IDEMPOTENCY_CONFLICT',
        message: 'Idempotency key is already in use',
      });
    if (!receipt.result)
      throw new ConflictException({
        code: 'BILLING_COMMAND_IN_PROGRESS',
        message: 'Retry with the same key',
      });
    return receipt.result as T;
  }
}
