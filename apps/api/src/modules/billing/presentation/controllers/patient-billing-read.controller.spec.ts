import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ROLES_KEY } from '../../../../core/decorators/roles.decorator';
import { UserRole } from '../../../../core/domain/user.enums';
import {
  QueryPatientSubscriptionsDto,
  QueryPublishedPlansDto,
} from '../dto/patient-billing-read.dto';
import { PatientBillingReadController } from './patient-billing-read.controller';

function roles(controller: object, method: string): UserRole[] {
  const handler = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(controller),
    method,
  )?.value as object;
  return Reflect.getMetadata(ROLES_KEY, handler) as UserRole[];
}

describe('Patient Billing read route authorization and query contract', () => {
  const controller = new PatientBillingReadController({} as never);

  it('restricts all self-service reads to Patient', () => {
    expect(
      Reflect.getMetadata(ROLES_KEY, PatientBillingReadController),
    ).toEqual([UserRole.PATIENT]);
    expect(roles(controller, 'listPlans')).toBeUndefined();
    expect(roles(controller, 'subscriptions')).toBeUndefined();
    expect(roles(controller, 'usage')).toBeUndefined();
  });

  it('rejects unbounded pages and non-allowlisted Plan sort fields', async () => {
    const errors = await validate(
      plainToInstance(QueryPublishedPlansDto, {
        page: 1,
        limit: 101,
        sortBy: '$where',
        sortOrder: 1,
        patientId: '507f191e810c19729de860ea',
      }),
      { whitelist: true, forbidNonWhitelisted: true },
    );
    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['limit', 'sortBy', 'patientId']),
    );
  });

  it('accepts only Subscription status and stable-sort allowlists', async () => {
    const valid = await validate(
      plainToInstance(QueryPatientSubscriptionsDto, {
        status: 'active',
        sortBy: 'startedAt',
        sortOrder: -1,
      }),
      { whitelist: true, forbidNonWhitelisted: true },
    );
    expect(valid).toEqual([]);

    const invalid = await validate(
      plainToInstance(QueryPatientSubscriptionsDto, {
        status: 'paid',
        sortBy: 'sourceOrderId',
      }),
    );
    expect(invalid.map((error) => error.property)).toEqual(
      expect.arrayContaining(['status', 'sortBy']),
    );
  });

  it('forwards usage projection including consultations and ai counters', async () => {
    const usageResponse = {
      subscriptionId: '507f1f77bcf86cd799439011',
      cycle: {
        number: 1,
        startedAt: '2026-11-01T00:00:00.000Z',
        endsAt: '2026-12-01T00:00:00.000Z',
      },
      consultations: {
        limit: 4,
        counted: 1,
        reserved: 0,
        available: 3,
        unlimited: false,
      },
      ai: {
        period: 'day' as const,
        periodStart: '2026-11-05T00:00:00.000Z',
        requestLimit: 80,
        requestsUsed: 2,
        requestsReserved: 0,
        requestsAvailable: 78,
        tokenLimit: 250000,
        tokensUsed: 940,
      },
      asOf: '2026-11-05T06:00:00.000Z',
    };
    const mockReads = { getPatientUsage: jest.fn().mockResolvedValue(usageResponse) };
    const billingController = new PatientBillingReadController(mockReads as never);
    await expect(
      billingController.usage('507f1f77bcf86cd799439012'),
    ).resolves.toEqual(usageResponse);
  });
});
