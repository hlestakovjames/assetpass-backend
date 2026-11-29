import { BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Asset, AssetStatus } from './entities/asset.entity';
import { AssetsService, type CreateAssetRegistrationInput } from './assets.service';

describe('AssetsService registration validation', () => {
  const service = new AssetsService({} as DataSource);
  const validate = Reflect.get(service, 'validateInput') as (input: CreateAssetRegistrationInput) => {
    name: string; condition: string; ownershipBasis: string; currencyCode: string | null;
    evidence: Array<{ evidenceType: string; objectReference: string }>;
  };

  const validInput = (): CreateAssetRegistrationInput => ({
    name: 'Laptop',
    condition: 'Good',
    ownershipBasis: 'purchase',
    evidence: [{ evidenceType: 'proof_of_ownership', objectReference: 'private/assets/evidence-123' }],
  });

  it('normalizes a valid registration payload', () => {
    const result = validate({ ...validInput(), currencyCode: 'kes' });
    expect(result.name).toBe('Laptop');
    expect(result.condition).toBe('good');
    expect(result.ownershipBasis).toBe('purchase');
    expect(result.currencyCode).toBe('KES');
  });

  it('requires evidence of ownership or a purchase receipt', () => {
    expect(() => validate({
      ...validInput(),
      evidence: [{ evidenceType: 'asset_photo', objectReference: 'private/assets/photo-1' }],
    })).toThrow(BadRequestException);
  });

  it('rejects public URLs as evidence object references', () => {
    expect(() => validate({
      ...validInput(),
      evidence: [{ evidenceType: 'proof_of_ownership', objectReference: 'https://example.com/receipt.pdf' }],
    })).toThrow(BadRequestException);
  });

  it('rejects impossible acquisition dates', () => {
    expect(() => validate({ ...validInput(), acquisitionDate: '2026-02-31' })).toThrow(BadRequestException);
  });

  it('requires at least one evidence item', () => {
    expect(() => validate({ ...validInput(), evidence: [] })).toThrow(BadRequestException);
  });
});


describe('AssetsService department-scoped organization inventory reads', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const organizationId = '22222222-2222-4222-8222-222222222222';
  const departmentA = '33333333-3333-4333-8333-333333333333';
  const departmentB = '44444444-4444-4444-8444-444444444444';

  const asset = (id: string, departmentId: string | null) => ({
    id, assetpassId: `AP-2026-${id.slice(0, 4)}`, organizationId, departmentId,
    assetTag: null, name: 'Laptop', description: null, serialNumber: null,
    manufacturer: null, model: null, acquisitionDate: null, acquisitionCost: null,
    currencyCode: null, status: AssetStatus.ACTIVE, conditionLabel: 'good',
    registeredByUserId: userId, createdAt: new Date(), updatedAt: new Date(),
  });

  function setup(scope: string[] | null, assets: any[]) {
    const repository = {
      find: jest.fn().mockResolvedValue(assets),
      findOneBy: jest.fn().mockImplementation(({ id, organizationId: targetOrg }) =>
        assets.find((item) => item.id === id && item.organizationId === targetOrg) ?? null),
    };
    const dataSource = { manager: {}, getRepository: jest.fn().mockReturnValue(repository) } as unknown as DataSource;
    const service = new AssetsService(dataSource);
    jest.spyOn(service as any, 'assertOrganizationPermission').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'getDepartmentScope').mockResolvedValue(scope);
    return { service, repository };
  }

  it('limits a department-scoped member to assets in assigned departments', async () => {
    const rows = [asset('asset-a', departmentA)];
    const { service, repository } = setup([departmentA], rows);

    const result = await service.listOrganizationAssets(userId, organizationId);

    expect(result).toHaveLength(1);
    expect(repository.find).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId, departmentId: expect.anything() },
    }));
  });

  it('returns no assets for a department-scoped member with no active department assignments', async () => {
    const { service, repository } = setup([], []);

    await expect(service.listOrganizationAssets(userId, organizationId)).resolves.toEqual([]);
    expect(repository.find).not.toHaveBeenCalled();
  });

  it('allows an organization-wide Asset Manager scope to list the organization inventory', async () => {
    const rows = [asset('asset-a', departmentA), asset('asset-b', departmentB), asset('asset-c', null)];
    const { service, repository } = setup(null, rows);

    const result = await service.listOrganizationAssets(userId, organizationId);

    expect(result).toHaveLength(3);
    expect(repository.find).toHaveBeenCalledWith({
      where: { organizationId },
      order: { createdAt: 'DESC' },
    });
  });

  it('hides assets outside the member department scope on detail reads', async () => {
    const rows = [asset('asset-b', departmentB)];
    const { service } = setup([departmentA], rows);

    await expect(service.getOrganizationAsset(userId, organizationId, 'asset-b'))
      .rejects.toThrow('Asset not found in this organization.');
  });

  it('does not expose departmentless assets to a department-scoped member', async () => {
    const rows = [asset('asset-c', null)];
    const { service } = setup([departmentA], rows);

    await expect(service.getOrganizationAsset(userId, organizationId, 'asset-c'))
      .rejects.toThrow('Asset not found in this organization.');
  });
});


describe('AssetsService department-scoped organization asset updates', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const organizationId = '22222222-2222-4222-8222-222222222222';
  const departmentA = '33333333-3333-4333-8333-333333333333';
  const departmentB = '44444444-4444-4444-8444-444444444444';
  const row = {
    id: '55555555-5555-4555-8555-555555555555', assetpassId: 'AP-2026-00000001',
    organizationId, departmentId: departmentA, assetTag: 'OLD-TAG', name: 'Laptop',
    description: null, serialNumber: null, manufacturer: null, model: null,
    acquisitionDate: null, acquisitionCost: null, currencyCode: null,
    status: AssetStatus.ACTIVE, conditionLabel: 'good', registeredByUserId: userId,
    retiredAt: null, disposedAt: null, deactivatedAt: null, createdAt: new Date(), updatedAt: new Date(),
  };
  function setup(scope: string[] | null, asset = { ...row }) {
    const repository = { findOne: jest.fn().mockResolvedValue(asset), save: jest.fn().mockImplementation(async (value) => value) };
    const audit = { save: jest.fn().mockResolvedValue(undefined) };
    const manager = { getRepository: jest.fn((entity) => entity === Asset ? repository : entity.name === 'PlatformAuditLog' ? audit : repository) };
    const dataSource = { transaction: jest.fn(async (callback) => callback(manager)) } as unknown as DataSource;
    const service = new AssetsService(dataSource);
    jest.spyOn(service as any, 'assertOrganizationPermission').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'getDepartmentScope').mockResolvedValue(scope);
    return { service, repository, audit };
  }
  it('updates allowed descriptive fields only within assigned department scope and audits the change', async () => {
    const { service, repository, audit } = setup([departmentA]);
    const result = await service.updateOrganizationAsset(userId, organizationId, row.id, { name: 'Updated laptop', assetTag: 'IT-042', condition: 'Excellent' });
    expect(result.name).toBe('Updated laptop');
    expect(result.assetTag).toBe('IT-042');
    expect(result.condition).toBe('excellent');
    expect(repository.save).toHaveBeenCalled();
    expect(audit.save).toHaveBeenCalledWith(expect.objectContaining({ action: 'asset.organization.details.updated', entityId: row.id }));
  });
  it('hides assets outside assigned departments from mutation', async () => {
    const { service } = setup([departmentB]);
    await expect(service.updateOrganizationAsset(userId, organizationId, row.id, { name: 'Changed' })).rejects.toThrow('Asset not found in this organization.');
  });
  it('rejects protected ownership and lifecycle fields', async () => {
    const { service } = setup(null);
    await expect(service.updateOrganizationAsset(userId, organizationId, row.id, { status: AssetStatus.DISPOSED } as any)).rejects.toThrow(BadRequestException);
  });
  it('rejects disposed assets from descriptive edits', async () => {
    const { service } = setup(null, { ...row, status: AssetStatus.DISPOSED });
    await expect(service.updateOrganizationAsset(userId, organizationId, row.id, { name: 'Changed' })).rejects.toThrow('Disposed or deactivated assets cannot be edited.');
  });
});
