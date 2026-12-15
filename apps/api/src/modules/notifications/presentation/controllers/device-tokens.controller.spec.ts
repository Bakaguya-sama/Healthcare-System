import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PageQueryDto } from '../../../../common/pagination/pagination.dto';
import { DeviceTokenService } from '../../application/services/device-token.service';
import { NotificationsModule } from '../../notifications.module';
import { DeviceTokensController } from './device-tokens.controller';
import { NotificationsController } from './notifications.controller';

describe('NotificationsModule controller order', () => {
  it('registers DeviceTokensController before NotificationsController so /notifications/devices is not shadowed by @Get(":id")', () => {
    const controllers = Reflect.getMetadata('controllers', NotificationsModule) as unknown[];
    const devicesIdx = controllers.indexOf(DeviceTokensController);
    const notificationsIdx = controllers.indexOf(NotificationsController);
    expect(devicesIdx).toBeGreaterThanOrEqual(0);
    expect(notificationsIdx).toBeGreaterThan(devicesIdx);
  });
});

describe('device pagination', () => {
  it.each([{ page: 0 }, { page: 1.5 }, { limit: 101 }, { limit: 'invalid' }])('rejects invalid query %p', async (input) => {
    expect((await validate(plainToInstance(PageQueryDto, input))).length).toBeGreaterThan(0);
  });

  it('returns bounded results and indicates the next page', async () => {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    const repository = { listForUser: jest.fn().mockResolvedValue(rows) };
    const service = new DeviceTokenService(repository as never, {} as never, {} as never);
    const result = await service.list('507f1f77bcf86cd799439011', 1, 2);
    expect(result.data).toEqual(rows.slice(0, 2));
    expect(result.pagination).toEqual({ page: 1, limit: 2, hasNextPage: true });
  });

  it('requires a current version before attempting removal', async () => {
    const repository = { removeForUser: jest.fn().mockResolvedValue(false) };
    const service = new DeviceTokenService(repository as never, {} as never, {} as never);
    const id = '507f1f77bcf86cd799439011';
    await expect(service.remove(id, id, undefined)).rejects.toThrow('valid device version');
    expect(repository.removeForUser).not.toHaveBeenCalled();
    await expect(service.remove(id, id, 'a'.repeat(64))).rejects.toThrow('version changed');
  });

  it('binds registration to an active session family and rejects revoked sessions', async () => {
    const repository = { register: jest.fn().mockResolvedValue({ id: 'device' }) };
    const users = { isActiveNotificationRecipient: jest.fn().mockResolvedValue(true) };
    const sessions = { getActiveFamily: jest.fn().mockResolvedValueOnce('family').mockResolvedValueOnce(null) };
    const service = new DeviceTokenService(repository as never, users as never, sessions as never);
    const id = '507f1f77bcf86cd799439011';
    const input = { token: 'synthetic-token-1234567890', platform: 'web' as const };
    await service.register(id, input, id);
    expect(repository.register).toHaveBeenCalledWith(expect.objectContaining({ userId: id, sessionFamilyId: 'family' }));
    await expect(service.register(id, input, id)).rejects.toThrow('active session');
  });

  it('forwards preferred device locale when provided during registration', async () => {
    const repository = { register: jest.fn().mockResolvedValue({ id: 'device', locale: 'vi' }) };
    const users = { isActiveNotificationRecipient: jest.fn().mockResolvedValue(true) };
    const sessions = { getActiveFamily: jest.fn().mockResolvedValue('family') };
    const service = new DeviceTokenService(repository as never, users as never, sessions as never);
    const id = '507f1f77bcf86cd799439011';
    const input = { token: 'synthetic-token-1234567890', platform: 'android' as const, locale: 'vi' as const };
    await service.register(id, input, id);
    expect(repository.register).toHaveBeenCalledWith(
      expect.objectContaining({ userId: id, sessionFamilyId: 'family', platform: 'android', locale: 'vi' }),
    );
  });
});
