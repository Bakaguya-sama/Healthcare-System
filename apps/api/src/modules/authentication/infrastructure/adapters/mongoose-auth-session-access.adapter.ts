import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  AuthSession,
  AuthSessionDocument,
} from '../../domain/entities/auth-session.schema';
import type { AuthSessionAccessPort } from '../../application/ports/auth-session-access.port';

@Injectable()
export class MongooseAuthSessionAccessAdapter implements AuthSessionAccessPort {
  constructor(
    @InjectModel(AuthSession.name)
    private readonly sessions: Model<AuthSessionDocument>,
  ) {}

  async isActiveSession(userId: string, sessionId: string) {
    if (!Types.ObjectId.isValid(userId) || !Types.ObjectId.isValid(sessionId))
      return false;
    return Boolean(
      await this.sessions.exists({
        _id: new Types.ObjectId(sessionId),
        userId: new Types.ObjectId(userId),
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      }),
    );
  }

  async getActiveFamily(userId: string, sessionId: string) {
    if (!Types.ObjectId.isValid(userId) || !Types.ObjectId.isValid(sessionId)) return null;
    const session = await this.sessions.findOne({
      _id: new Types.ObjectId(sessionId), userId: new Types.ObjectId(userId),
      revokedAt: null, expiresAt: { $gt: new Date() },
    }).select('familyId').lean().exec();
    return session?.familyId ?? null;
  }

  async isActiveFamily(userId: string, familyId: string) {
    if (!Types.ObjectId.isValid(userId) || !familyId) return false;
    return Boolean(await this.sessions.exists({
      userId: new Types.ObjectId(userId), familyId,
      revokedAt: null, expiresAt: { $gt: new Date() },
    }));
  }
}
