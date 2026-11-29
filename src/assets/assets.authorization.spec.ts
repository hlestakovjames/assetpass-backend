import { ForbiddenException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { OrganizationMembership, OrganizationMembershipStatus } from '../organizations/entities/organization-membership.entity';
import { AssetsService } from './assets.service';

describe('AssetsService organization authorization', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const organizationId = '22222222-2222-4222-8222-222222222222';
  const membership = { id: 'membership-1', organizationId, userId, status: OrganizationMembershipStatus.ACTIVE };

  function setup(rows: unknown[] = [{ allowed: 1 }], activeMembership: unknown = membership) {
    const membershipRepository = { findOneBy: jest.fn().mockResolvedValue(activeMembership) };
    const manager = {
      getRepository: jest.fn().mockReturnValue(membershipRepository),
      query: jest.fn().mockResolvedValue(rows),
    };
    const service = new AssetsService({} as DataSource);
    return { service, manager, membershipRepository };
  }

  it('requires active membership in the exact target organization', async () => {
    const { service, manager, membershipRepository } = setup([], null);

    await expect(
      (service as any).assertOrganizationPermission(manager as unknown as EntityManager, userId, organizationId, 'organization.assets.manage'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(membershipRepository.findOneBy).toHaveBeenCalledWith({
      organizationId, userId, status: OrganizationMembershipStatus.ACTIVE,
    });
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('requires an active, non-revoked organization-scoped role grant', async () => {
    const { service, manager } = setup([]);

    await expect(
      (service as any).assertOrganizationPermission(manager as unknown as EntityManager, userId, organizationId, 'organization.assets.manage'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('mr.revoked_at IS NULL'), [
      membership.id, organizationId, 'organization.assets.manage',
    ]);
    const sql = manager.query.mock.calls[0][0] as string;
    expect(sql).toContain('r.is_active = true');
    expect(sql).toContain('(r.organization_id IS NULL OR r.organization_id = $2)');
    expect(sql).toContain("p.scope = 'organization'");
  });

  it('accepts an active organization-scoped grant for the requested membership and organization', async () => {
    const { service, manager } = setup([{ allowed: 1 }]);

    await expect(
      (service as any).assertOrganizationPermission(manager as unknown as EntityManager, userId, organizationId, 'organization.assets.review'),
    ).resolves.toBeUndefined();

    expect(manager.query).toHaveBeenCalledWith(expect.any(String), [
      membership.id, organizationId, 'organization.assets.review',
    ]);
  });
});
