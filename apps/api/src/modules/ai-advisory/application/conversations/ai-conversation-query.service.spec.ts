import { NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { AiConversationQueryService } from './ai-conversation-query.service';

describe('AiConversationQueryService.getConversationStats ownership enforcement', () => {
  it('returns stats for the owning user and scopes query by userId', async () => {
    const ownerId = new Types.ObjectId().toHexString();
    const convId = new Types.ObjectId().toHexString();
    const mockLeanExec = {
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue({
        type: 'general_consultation',
        totalTokensUsed: 420,
        rating: 5,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-01T00:05:00.000Z'),
      }),
    };
    const conversations = {
      findOne: jest.fn().mockReturnValue(mockLeanExec),
    };
    const messages = {
      aggregate: jest.fn().mockResolvedValue([
        {
          totalMessages: 2,
          userMessages: 1,
          assistantMessages: 1,
          averageMessageLength: 40,
        },
      ]),
    };

    const service = new AiConversationQueryService(
      conversations as never,
      messages as never,
    );
    const result = await service.getConversationStats(ownerId, convId);

    expect(conversations.findOne).toHaveBeenCalledWith({
      _id: new Types.ObjectId(convId),
      userId: new Types.ObjectId(ownerId),
    });
    expect(result.data).toMatchObject({
      totalMessages: 2,
      userMessages: 1,
      assistantMessages: 1,
      totalTokensUsed: 420,
      conversationType: 'general_consultation',
      rating: 5,
    });
  });

  it('rejects non-owners with NotFoundException (IDOR protection)', async () => {
    const attackerId = new Types.ObjectId().toHexString();
    const convId = new Types.ObjectId().toHexString();
    const conversations = {
      findOne: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(null),
      }),
    };
    const messages = { aggregate: jest.fn() };

    const service = new AiConversationQueryService(
      conversations as never,
      messages as never,
    );

    await expect(
      service.getConversationStats(attackerId, convId),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(conversations.findOne).toHaveBeenCalledWith({
      _id: new Types.ObjectId(convId),
      userId: new Types.ObjectId(attackerId),
    });
    expect(messages.aggregate).not.toHaveBeenCalled();
  });
});

