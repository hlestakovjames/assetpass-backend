import { BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AssetSaleDelegationsService } from './asset-sale-delegations.service';
import { AssetStatus } from './entities/asset.entity';

describe('AssetSaleDelegationsService validation and authority decisions', () => {
  const actorUserId = '11111111-1111-4111-8111-111111111111';
  const assetId = '22222222-2222-4222-8222-222222222222';
  const organizationId = '33333333-3333-4333-8333-333333333333';
  const delegateUserId = '44444444-4444-4444-8444-444444444444';

  function serviceWithManager(manager: any) {
    const dataSource = {
      transaction: jest.fn(async (callback: (manager: any) => Promise<any>) => callback(manager)),
    } as unknown as DataSource;
    return new AssetSaleDelegationsService(dataSource);
  }

  function validGrant() {
    return {
      delegateUserId,
      effectiveAt: new Date(Date.now() + 60_000).toISOString(),
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      reason: 'Approved asset sale delegation',
    };
  }

  it('accepts a bounded grant with a named delegate and explicit validity interval', () => {
    const service = new AssetSaleDelegationsService({} as DataSource);
    const validate = Reflect.get(service, 'validateGrantInput') as (input: unknown) => any;
    const result = validate.call(service, validGrant());
    expect(result.delegateUserId).toBe(delegateUserId);
    expect(result.effectiveAt).toBeInstanceOf(Date);
    expect(result.expiresAt.getTime()).toBeGreaterThan(result.effectiveAt.getTime());
    expect(result.reason).toBe('Approved asset sale delegation');
  });

  it('rejects a grant without an explicit expiry or reason', () => {
    const service = new AssetSaleDelegationsService({} as DataSource);
    const validate = Reflect.get(service, 'validateGrantInput') as (input: unknown) => any;
    expect(() => validate.call(service, { ...validGrant(), expiresAt: undefined })).toThrow(BadRequestException);
    expect(() => validate.call(service, { ...validGrant(), reason: 'no' })).toThrow(BadRequestException);
  });

  it('requires a reason for every amendment', () => {
    const service = new AssetSaleDelegationsService({} as DataSource);
    const validate = Reflect.get(service, 'validateAmendInput') as (input: unknown) => any;
    expect(() => validate.call(service, { expiresAt: new Date(Date.now() + 172_800_000).toISOString() })).toThrow(BadRequestException);
    expect(validate.call(service, {
      expiresAt: new Date(Date.now() + 172_800_000).toISOString(),
      reason: 'Extend delegation validity',
    }).reason).toBe('Extend delegation validity');
  });

  it('fails closed for a direct individual owner while authoritative restriction checks are unavailable', async () => {
    const audit = { save: jest.fn().mockResolvedValue(undefined) };
    const manager = {
      query: jest.fn()
        .mockResolvedValueOnce([{
        asset_id: assetId,
        status: AssetStatus.ACTIVE,
        deactivated_at: null,
        updated_at: new Date(),
        ownership_id: '55555555-5555-4555-8555-555555555555',
        owner_party_id: '66666666-6666-4666-8666-666666666666',
        ownership_version: new Date(),
        party_type: 'individual',
        user_id: actorUserId,
        organization_id: null,
      }])
        .mockResolvedValueOnce([{ '?column?': 1 }]),
      getRepository: jest.fn().mockReturnValue(audit),
    };
    const service = serviceWithManager(manager);

    const result = await service.evaluateSellerAuthority(actorUserId, assetId);

    expect(result.decision).toBe('deny');
    expect(result.reasonCode).toBe('RESTRICTION_CHECK_UNAVAILABLE');
    expect(result.ownershipVersion).toBeInstanceOf(Date);
    expect(audit.save).toHaveBeenCalledWith(expect.objectContaining({
      action: 'asset.sale_authority.evaluated',
      outcome: 'denied',
    }));
  });

  it('fails closed for an organisation delegate even when a current delegation is found', async () => {
    const audit = { save: jest.fn().mockResolvedValue(undefined) };
    const manager = {
      query: jest.fn()
        .mockResolvedValueOnce([{
          asset_id: assetId,
          status: AssetStatus.ACTIVE,
          deactivated_at: null,
          updated_at: new Date(),
          ownership_id: '55555555-5555-4555-8555-555555555555',
          owner_party_id: '66666666-6666-4666-8666-666666666666',
          ownership_version: new Date(),
          party_type: 'organization',
          user_id: null,
          organization_id: organizationId,
        }])
        .mockResolvedValueOnce([{ '?column?': 1 }])
        .mockResolvedValueOnce([{ id: '77777777-7777-4777-8777-777777777777' }]),
      getRepository: jest.fn().mockReturnValue(audit),
    };
    const service = serviceWithManager(manager);

    const result = await service.evaluateSellerAuthority(actorUserId, assetId, organizationId);

    expect(manager.query).toHaveBeenCalledTimes(3);
    expect(result.decision).toBe('deny');
    expect(result.reasonCode).toBe('RESTRICTION_CHECK_UNAVAILABLE');
    const delegationLookupSql = (manager.query as jest.Mock).mock.calls[2][0] as string;
    expect(delegationLookupSql).toContain('delegation.granted_by_user_id');
    expect(delegationLookupSql).toContain('organization.assets.sale-delegation.manage');
    expect(delegationLookupSql).toContain('grantor_membership.status = \'active\'');
  });


  it('requires individual Marketplace participation before treating ownership as seller authority', async () => {
    const audit = { save: jest.fn().mockResolvedValue(undefined) };
    const manager = {
      query: jest.fn()
        .mockResolvedValueOnce([{
          asset_id: assetId,
          status: AssetStatus.ACTIVE,
          deactivated_at: null,
          updated_at: new Date(),
          ownership_id: '55555555-5555-4555-8555-555555555555',
          owner_party_id: '66666666-6666-4666-8666-666666666666',
          ownership_version: new Date(),
          party_type: 'individual',
          user_id: actorUserId,
          organization_id: null,
        }])
        .mockResolvedValueOnce([]),
      getRepository: jest.fn().mockReturnValue(audit),
    };
    const service = serviceWithManager(manager);

    const result = await service.evaluateSellerAuthority(actorUserId, assetId);

    expect(result.decision).toBe('deny');
    expect(result.reasonCode).toBe('MARKETPLACE_PARTICIPATION_REQUIRED');
  });

  it('returns only the purpose-specific seller projection and marks unresolved restrictions ineligible', async () => {
    const dataSource = {
      query: jest.fn().mockResolvedValue([{
        assetId, assetpassId: 'AP-2026-00000001', name: 'Laptop',
        manufacturer: 'Example', model: 'M1', status: AssetStatus.ACTIVE,
        condition: 'good', deactivatedAt: null, sellerPartyId: '66666666-6666-4666-8666-666666666666',
        sellerPartyType: 'individual', organizationId: null, ownershipReference: '55555555-5555-4555-8555-555555555555',
        sellerAuthorityBasis: 'direct_owner',
      }]),
    } as unknown as DataSource;
    const service = new AssetSaleDelegationsService(dataSource);

    const result = await service.listSellerAssets(actorUserId);

    expect(result[0].sellerEligibility).toEqual(expect.objectContaining({
      decision: 'deny',
      reasonCode: 'RESTRICTION_CHECK_UNAVAILABLE',
    }));
    const sql = (dataSource.query as jest.Mock).mock.calls[0][0] as string;
    expect(sql).not.toContain('serial_number');
    expect(sql).not.toContain('acquisition_cost');
    expect(sql).not.toContain('description');
    expect(sql).toContain('user_application_entitlements');
    expect(sql).toContain('organization_application_entitlements');
  });

  it('denies an ineligible asset before checking delegation', async () => {
    const audit = { save: jest.fn().mockResolvedValue(undefined) };
    const manager = {
      query: jest.fn().mockResolvedValue([{
        asset_id: assetId,
        status: AssetStatus.UNDER_MAINTENANCE,
        deactivated_at: null,
        updated_at: new Date(),
        ownership_id: '55555555-5555-4555-8555-555555555555',
        owner_party_id: '66666666-6666-4666-8666-666666666666',
        ownership_version: new Date(),
        party_type: 'organization',
        organization_id: organizationId,
      }]),
      getRepository: jest.fn().mockReturnValue(audit),
    };
    const service = serviceWithManager(manager);

    const result = await service.evaluateSellerAuthority(actorUserId, assetId, organizationId);

    expect(result.reasonCode).toBe('ASSET_INELIGIBLE');
    expect(manager.query).toHaveBeenCalledTimes(1);
  });

  it('denies an asset without a current owner', async () => {
    const audit = { save: jest.fn().mockResolvedValue(undefined) };
    const manager = {
      query: jest.fn().mockResolvedValue([{
        asset_id: assetId,
        status: AssetStatus.ACTIVE,
        deactivated_at: null,
        updated_at: new Date(),
        ownership_id: null,
        owner_party_id: null,
        ownership_version: null,
        party_type: null,
      }]),
      getRepository: jest.fn().mockReturnValue(audit),
    };
    const service = serviceWithManager(manager);

    const result = await service.evaluateSellerAuthority(actorUserId, assetId);

    expect(result.reasonCode).toBe('NO_CURRENT_OWNER');
  });
  describe('sale-delegation idempotency contract', () => {
    const actor = actorUserId;
    const target = '55555555-5555-4555-8555-555555555555';
    const requestHash = 'a'.repeat(64);

    function idempotencyMethod(service: AssetSaleDelegationsService) {
      return Reflect.get(service, 'beginIdempotentMutation') as (...args: any[]) => Promise<any>;
    }

    it('serializes a new scoped key and creates one pending record in the transaction', async () => {
      const manager = {
        query: jest.fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ id: '88888888-8888-4888-8888-888888888888' }]),
      };
      const service = new AssetSaleDelegationsService({} as DataSource);
      const result = await idempotencyMethod(service)(
        manager, actor, organizationId, assetId, 'grant', 'new', 'request-key-0001', requestHash,
      );
      expect(manager.query).toHaveBeenCalledTimes(3);
      expect(manager.query.mock.calls[0][0]).toContain('pg_advisory_xact_lock');
      expect(manager.query.mock.calls[1][0]).toContain('FOR UPDATE');
      expect(result).toEqual({ replayed: false, recordId: '88888888-8888-4888-8888-888888888888' });
    });

    it('replays the stored response for the same scoped key and payload', async () => {
      const response = { id: target, status: 'revoked' };
      const manager = {
        query: jest.fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ id: '99999999-9999-4999-8999-999999999999', request_hash: requestHash, response_body: response }]),
      };
      const service = new AssetSaleDelegationsService({} as DataSource);
      const result = await idempotencyMethod(service)(
        manager, actor, organizationId, assetId, 'revoke', target, 'request-key-0002', requestHash,
      );
      expect(result).toEqual({ replayed: true, response });
      expect(manager.query).toHaveBeenCalledTimes(2);
    });

    it('rejects reuse of a scoped key with a different payload', async () => {
      const manager = {
        query: jest.fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ id: target, request_hash: 'b'.repeat(64), response_body: { id: target } }]),
      };
      const service = new AssetSaleDelegationsService({} as DataSource);
      await expect(idempotencyMethod(service)(
        manager, actor, organizationId, assetId, 'amend', target, 'request-key-0003', requestHash,
      )).rejects.toThrow('already used with a different request payload');
    });

    it('requires a bounded Idempotency-Key value', async () => {
      const service = new AssetSaleDelegationsService({} as DataSource);
      await expect(idempotencyMethod(service)(
        { query: jest.fn() }, actor, organizationId, assetId, 'grant', 'new', 'short', requestHash,
      )).rejects.toThrow('Idempotency-Key');
    });
  });

  describe('authorization before idempotency replay', () => {
    const target = '55555555-5555-4555-8555-555555555555';
    async function expectDeniedBeforeReplay(
      invoke: (service: AssetSaleDelegationsService) => Promise<unknown>,
    ) {
      const dataSource = {
        transaction: jest.fn(async (callback: (manager: any) => Promise<unknown>) => callback({})),
      } as unknown as DataSource;
      const service = new AssetSaleDelegationsService(dataSource);
      const permissionCheck = jest.spyOn(service as any, 'assertManagePermission')
        .mockRejectedValue(new Error('current sale-delegation permission has been revoked'));
      const replayLookup = jest.spyOn(service as any, 'beginIdempotentMutation')
        .mockResolvedValue({ replayed: true, response: { id: 'previously-stored-response' } });

      await expect(invoke(service)).rejects.toThrow('permission has been revoked');
      expect(permissionCheck).toHaveBeenCalledTimes(1);
      expect(replayLookup).not.toHaveBeenCalled();
    }

    it('rechecks current permission before replaying a grant response', async () => {
      await expectDeniedBeforeReplay((service) =>
        service.create(actorUserId, organizationId, assetId, validGrant(), 'grant-replay-key-0001'));
    });

    it('rechecks current permission before replaying an amendment response', async () => {
      await expectDeniedBeforeReplay((service) =>
        service.amend(actorUserId, organizationId, assetId, target, {
          effectiveAt: new Date(Date.now() + 120_000).toISOString(),
          expiresAt: new Date(Date.now() + 172_800_000).toISOString(),
          reason: 'Updated delegation validity',
        }, 'amend-replay-key-0001'));
    });

    it('rechecks current permission before replaying a revocation response', async () => {
      await expectDeniedBeforeReplay((service) =>
        service.revoke(actorUserId, organizationId, assetId, target,
          'Revocation retry after permission removal', 'revoke-replay-key-0001'));
    });
  });

});
