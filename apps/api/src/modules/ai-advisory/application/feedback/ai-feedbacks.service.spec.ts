import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { AiFeedbacksService } from './ai-feedbacks.service';

function makeQueryChain<T>(result: T) {
  const chain = {
    select: jest.fn().mockReturnThis(),
    populate: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(result),
  };
  return chain;
}

describe('AiFeedbacksService', () => {
  const feedbackId = '507f1f77bcf86cd799439011';
  const userId = '507f1f77bcf86cd799439012';
  const conversationId = '507f1f77bcf86cd799439013';

  it('toggles helpful ON then OFF per user without exposing helpfulByUserIds', async () => {
    const markedDoc = {
      _id: feedbackId,
      patientId: { _id: userId, fullName: 'Khang Do', email: 'khang@example.com' },
      aiConversationId: conversationId,
      content: 'Helpful response',
      helpfulCount: 1,
      helpfulByUserIds: [new Types.ObjectId(userId)],
      isVerified: false,
      verifiedAt: null,
    };
    const unmarkedDoc = {
      ...markedDoc,
      helpfulCount: 0,
      helpfulByUserIds: [],
    };

    const model = {
      findOneAndUpdate: jest
        .fn()
        .mockReturnValueOnce(makeQueryChain(null)) // unmark attempt
        .mockReturnValueOnce(makeQueryChain(markedDoc)) // mark attempt
        .mockReturnValueOnce(makeQueryChain(unmarkedDoc)), // second click unmark attempt
      updateOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
    };

    const service = new AiFeedbacksService(model as never);

    const liked = await service.markHelpful(feedbackId, userId);
    expect(liked).toMatchObject({
      _id: feedbackId,
      helpfulCount: 1,
      isHelpful: true,
      isHelpfulByMe: true,
    });
    expect(liked).not.toHaveProperty('helpfulByUserIds');

    const unliked = await service.markHelpful(feedbackId, userId);
    expect(unliked).toMatchObject({
      _id: feedbackId,
      helpfulCount: 0,
      isHelpful: false,
      isHelpfulByMe: false,
    });
    expect(unliked).not.toHaveProperty('helpfulByUserIds');
  });

  it('clamps negative helpfulCount and throws NotFoundException when feedback does not exist', async () => {
    const legacyUnmarked = {
      _id: feedbackId,
      helpfulCount: -1,
      helpfulByUserIds: [],
      isVerified: false,
    };
    const updateOneExec = jest.fn().mockResolvedValue({});
    const model = {
      findOneAndUpdate: jest
        .fn()
        .mockReturnValueOnce(makeQueryChain(legacyUnmarked))
        .mockReturnValueOnce(makeQueryChain(null))
        .mockReturnValueOnce(makeQueryChain(null)),
      findById: jest.fn().mockReturnValue(makeQueryChain(null)),
      updateOne: jest.fn().mockReturnValue({ exec: updateOneExec }),
    };

    const service = new AiFeedbacksService(model as never);

    const clamped = await service.markHelpful(feedbackId, userId);
    expect(clamped.helpfulCount).toBe(0);
    expect(updateOneExec).toHaveBeenCalledTimes(1);

    await expect(service.markHelpful(feedbackId, userId)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('verifies feedback and throws NotFoundException when missing', async () => {
    const verifiedAt = new Date('2026-12-04T12:00:00Z');
    const verifiedDoc = {
      _id: feedbackId,
      patientId: { _id: userId, fullName: 'Khang Do', email: 'khang@example.com' },
      aiConversationId: conversationId,
      content: 'Report',
      helpfulCount: 2,
      helpfulByUserIds: [new Types.ObjectId(userId)],
      isVerified: true,
      verifiedAt,
    };

    const model = {
      findByIdAndUpdate: jest
        .fn()
        .mockReturnValueOnce(makeQueryChain(verifiedDoc))
        .mockReturnValueOnce(makeQueryChain(null)),
    };

    const service = new AiFeedbacksService(model as never);

    const verified = await service.verifyFeedback(feedbackId, userId);
    expect(verified).toMatchObject({
      isVerified: true,
      verifiedAt,
      helpfulCount: 2,
      isHelpful: true,
      isHelpfulByMe: true,
    });
    expect(verified).not.toHaveProperty('helpfulByUserIds');

    await expect(service.verifyFeedback(feedbackId, userId)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('filters findAll by aiConversationId, populates patientId, and computes viewer isHelpful', async () => {
    const row = {
      _id: feedbackId,
      patientId: { _id: userId, fullName: 'Khang Do', email: 'khang@example.com' },
      aiConversationId: conversationId,
      content: 'Good summary',
      helpfulCount: 1,
      helpfulByUserIds: [new Types.ObjectId(userId)],
      isVerified: true,
      verifiedAt: null,
    };
    const chain = makeQueryChain([row]);
    const model = {
      find: jest.fn().mockReturnValue(chain),
      countDocuments: jest.fn().mockResolvedValue(1),
    };

    const service = new AiFeedbacksService(model as never);
    const res = await service.findAll(
      { page: 1, limit: 15, aiConversationId: conversationId, sortOrder: -1 },
      userId,
    );

    expect(model.find).toHaveBeenCalledWith({
      aiConversationId: new Types.ObjectId(conversationId),
    });
    expect(chain.populate).toHaveBeenCalledWith('patientId', 'fullName email');
    expect(res.total).toBe(1);
    expect(res.data[0]).toMatchObject({
      helpfulCount: 1,
      isVerified: true,
      isHelpful: true,
      isHelpfulByMe: true,
    });
    expect(res.data[0]).not.toHaveProperty('helpfulByUserIds');
  });

  it('rejects malformed ObjectIds with BadRequestException', async () => {
    const service = new AiFeedbacksService({} as never);
    await expect(service.markHelpful('not-an-id', userId)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.verifyFeedback('not-an-id', userId)).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      service.findAll({
        page: 1,
        limit: 10,
        aiConversationId: 'bad',
        sortOrder: -1,
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
