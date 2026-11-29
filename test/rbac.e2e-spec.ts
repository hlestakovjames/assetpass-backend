import {
  CanActivate,
  ExecutionContext,
  INestApplication,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { Request } from 'express';
import request = require('supertest');

import { JwtAuthGuard } from '../src/auth/guards/jwt-auth.guard';
import { CookieCsrfGuard } from '../src/auth/guards/cookie-csrf.guard';
import { ApplicationEntitlementsService } from '../src/auth/application-entitlements.service';
import { OrganizationsController } from '../src/organizations/organizations.controller';
import { OrganizationsService } from '../src/organizations/organizations.service';
import { PlatformRoleAssignmentsController } from '../src/access-control/platform-role-assignments.controller';
import { PlatformAccessController } from '../src/access-control/platform-access.controller';
import { PlatformSensitiveAccessController } from '../src/access-control/platform-sensitive-access.controller';
import { PlatformSensitiveAccessService } from '../src/access-control/platform-sensitive-access.service';
import { PlatformPermissionGuard } from '../src/access-control/platform-permission.guard';
import { PlatformRole, PlatformRoleName } from '../src/platform-governance/entities/platform-role.entity';
import { PlatformRolePermission } from '../src/access-control/entities/platform-role-permission.entity';
import { Permission, PermissionScope } from '../src/access-control/entities/permission.entity';
import { User, UserApprovalStatus, UserStatus } from '../src/identity/entities/user.entity';
import { PlatformAuditLog } from '../src/audit/entities/platform-audit-log.entity';

const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
const TARGET_ID = '22222222-2222-4222-8222-222222222222';
const ASSIGNMENT_ID = '33333333-3333-4333-8333-333333333333';
const ORGANIZATION_ID = '44444444-4444-4444-8444-444444444444';

@Injectable()
class IntegrationIdentityGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request & { user?: unknown }>();
    req.user = {
      id: ACTOR_ID,
      fullName: 'Global Administrator',
      email: 'global-admin@example.test',
      status: UserStatus.ACTIVE,
    };
    return true;
  }
}

@Injectable()
class AllowPlatformPermissionGuard implements CanActivate {
  canActivate(): boolean {
    return true;
  }
}

describe('Phase 1 RBAC HTTP integration (e2e)', () => {
  let app: INestApplication;

  const rolesRepository = {
    find: jest.fn(),
    findOne: jest.fn(),
    findOneBy: jest.fn(),
    create: jest.fn((value) => value),
    save: jest.fn(),
  };
  const roleGrantsRepository = {
    find: jest.fn(),
    findOne: jest.fn(),
    manager: {
      transaction: jest.fn(async (callback: (manager: unknown) => Promise<unknown>) => callback({
        getRepository: (entity: unknown) => entity === PlatformRolePermission
          ? {
              delete: jest.fn().mockResolvedValue({ affected: 1 }),
              insert: jest.fn().mockResolvedValue({ identifiers: [] }),
            }
          : { save: permissionAuditSave },
      })),
    },
  };
  const permissionsRepository = {
    find: jest.fn(),
  };
  const usersRepository = {
    find: jest.fn(),
    findOne: jest.fn(),
  };
  const auditRepository = {
    save: jest.fn().mockResolvedValue({}),
  };
  const permissionAuditSave = jest.fn().mockResolvedValue({});
  const organizationsService = {
    findMine: jest.fn(),
    getWorkspace: jest.fn(),
    listRoles: jest.fn(),
    listMembers: jest.fn(),
    getMembershipHistory: jest.fn(),
    inviteMember: jest.fn(),
    acceptInvitation: jest.fn(),
    changeMemberStatus: jest.fn(),
    changeMemberRole: jest.fn(),
    listOrganizationPermissions: jest.fn(),
    createCustomRole: jest.fn(),
    replaceCustomRolePermissions: jest.fn(),
    deactivateCustomRole: jest.fn(),
    listDepartments: jest.fn(),
    createDepartment: jest.fn(),
    listDepartmentMembers: jest.fn(),
    assignMemberToDepartment: jest.fn(),
    revokeMemberFromDepartment: jest.fn(),
    getFoundingOwnerSuccession: jest.fn(),
    getMyFoundingOwnerSuccession: jest.fn(),
    initiateFoundingOwnerSuccession: jest.fn(),
    approveFoundingOwnerSuccession: jest.fn(),
    rejectFoundingOwnerSuccession: jest.fn(),
    acceptFoundingOwnerSuccession: jest.fn(),
    cancelFoundingOwnerSuccession: jest.fn(),
  };
  const sensitiveAccessService = {
    assertActiveGrant: jest.fn(),
    requestAccess: jest.fn(),
    listMyRequests: jest.fn(),
    listRequests: jest.fn(),
    approve: jest.fn(),
    deny: jest.fn(),
    revoke: jest.fn(),
  };
  const applicationEntitlements = {};
  const configService = {
    get: jest.fn(),
    getOrThrow: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [
        PlatformRoleAssignmentsController,
        PlatformAccessController,
        PlatformSensitiveAccessController,
        OrganizationsController,
      ],
      providers: [
        { provide: getRepositoryToken(PlatformRole), useValue: rolesRepository },
        { provide: getRepositoryToken(PlatformRolePermission), useValue: roleGrantsRepository },
        { provide: getRepositoryToken(Permission), useValue: permissionsRepository },
        { provide: getRepositoryToken(User), useValue: usersRepository },
        { provide: getRepositoryToken(PlatformAuditLog), useValue: auditRepository },
        { provide: OrganizationsService, useValue: organizationsService },
        { provide: PlatformSensitiveAccessService, useValue: sensitiveAccessService },
        { provide: ApplicationEntitlementsService, useValue: applicationEntitlements },
        { provide: ConfigService, useValue: configService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(IntegrationIdentityGuard)
      .overrideGuard(PlatformPermissionGuard)
      .useClass(AllowPlatformPermissionGuard)
      .overrideGuard(CookieCsrfGuard)
      .useClass(AllowPlatformPermissionGuard)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    rolesRepository.findOne.mockResolvedValue(null);
    rolesRepository.findOneBy.mockResolvedValue({ id: ASSIGNMENT_ID, role: PlatformRoleName.MODERATOR, userId: TARGET_ID, revokedAt: null });
    rolesRepository.create.mockImplementation((value) => value);
    rolesRepository.save.mockImplementation(async (value) => ({ ...value, id: ASSIGNMENT_ID, assignedAt: new Date('2026-11-29T00:00:00.000Z') }));
    usersRepository.findOne.mockResolvedValue({ id: TARGET_ID, status: UserStatus.ACTIVE, approvalStatus: UserApprovalStatus.APPROVED, deactivatedAt: null });
    permissionsRepository.find.mockResolvedValue([{ id: 'permission-1', key: 'platform.marketplace.moderate', name: 'Moderate Marketplace', scope: PermissionScope.PLATFORM }]);
    roleGrantsRepository.manager.transaction.mockImplementation(async (callback) => callback({
      getRepository: (entity: unknown) => entity === PlatformRolePermission
        ? {
            delete: jest.fn().mockResolvedValue({ affected: 1 }),
            insert: jest.fn().mockResolvedValue({ identifiers: [] }),
          }
        : { save: permissionAuditSave },
    }));
    auditRepository.save.mockResolvedValue({});
    organizationsService.findMine.mockResolvedValue([]);
    organizationsService.getWorkspace.mockResolvedValue({
      organization: { id: ORGANIZATION_ID, displayName: 'Example Organization', category: 'company', city: 'Nairobi', county: 'Nairobi', status: 'active' },
      membership: { id: 'membership-1', status: 'active', joinedAt: null },
      roles: [{ key: 'asset_manager', name: 'Asset Manager' }],
      permissions: ['organization.overview.read'],
    });
    organizationsService.listRoles.mockResolvedValue([]);
    organizationsService.listMembers.mockResolvedValue([]);
    organizationsService.getMembershipHistory.mockResolvedValue({ membership: { id: 'membership-1' }, events: [], roleAssignments: [] });
    organizationsService.inviteMember.mockResolvedValue({ id: 'membership-1', status: 'pending', email: 'new.member@example.test' });
    organizationsService.acceptInvitation.mockResolvedValue({ membershipId: 'membership-1', organizationId: ORGANIZATION_ID, status: 'active' });
    organizationsService.changeMemberStatus.mockResolvedValue({ membershipId: 'membership-1', status: 'suspended' });
    organizationsService.changeMemberRole.mockResolvedValue({ membershipId: 'membership-1', role: { key: 'auditor', name: 'Auditor' } });
    organizationsService.listOrganizationPermissions.mockResolvedValue([{
      key: 'organization.assets.read', name: 'Read assets', description: 'Read organization assets.', scope: 'organization',
    }]);
    organizationsService.createCustomRole.mockResolvedValue({
      id: 'custom-role-1', key: 'inventory_coordinator', name: 'Inventory Coordinator', isSystem: false, permissions: [],
    });
    organizationsService.replaceCustomRolePermissions.mockResolvedValue({
      roleId: 'custom-role-1', permissionKeys: ['organization.assets.read'],
    });
    organizationsService.deactivateCustomRole.mockResolvedValue({ roleId: 'custom-role-1', deactivated: true });
    organizationsService.listDepartments.mockResolvedValue([{ id: 'department-1', code: 'FIN', name: 'Finance' }]);
    organizationsService.createDepartment.mockResolvedValue({ id: 'department-1', code: 'FIN', name: 'Finance' });
    organizationsService.listDepartmentMembers.mockResolvedValue([]);
    organizationsService.assignMemberToDepartment.mockResolvedValue({ id: 'assignment-1' });
    organizationsService.revokeMemberFromDepartment.mockResolvedValue({ id: 'assignment-1', revoked: true });
    sensitiveAccessService.assertActiveGrant.mockResolvedValue({ id: 'directory-grant-1' });
    sensitiveAccessService.requestAccess.mockResolvedValue({ id: 'sensitive-grant-1', status: 'pending' });
    sensitiveAccessService.listMyRequests.mockResolvedValue([]);
    sensitiveAccessService.listRequests.mockResolvedValue([]);
    sensitiveAccessService.approve.mockResolvedValue({ id: 'sensitive-grant-1', status: 'approved' });
    sensitiveAccessService.deny.mockResolvedValue({ id: 'sensitive-grant-1', status: 'denied' });
    sensitiveAccessService.revoke.mockResolvedValue({ id: 'sensitive-grant-1', status: 'revoked' });
    organizationsService.getFoundingOwnerSuccession.mockResolvedValue({ currentAppointment: null, history: [] });
    organizationsService.getMyFoundingOwnerSuccession.mockResolvedValue([]);
    organizationsService.initiateFoundingOwnerSuccession.mockResolvedValue({ id: 'succession-1', status: 'pending_approval' });
    organizationsService.approveFoundingOwnerSuccession.mockResolvedValue({ id: 'succession-1', status: 'pending_acceptance' });
    organizationsService.rejectFoundingOwnerSuccession.mockResolvedValue({ id: 'succession-1', status: 'rejected' });
    organizationsService.acceptFoundingOwnerSuccession.mockResolvedValue({ successionId: 'succession-1', status: 'completed' });
    organizationsService.cancelFoundingOwnerSuccession.mockResolvedValue({ id: 'succession-1', status: 'cancelled' });
  });

  afterAll(async () => {
    await app.close();
  });

  it('exposes only approved active minimal platform role candidates', async () => {
    usersRepository.find.mockResolvedValue([{
      id: TARGET_ID, fullName: 'Eligible Candidate', status: UserStatus.ACTIVE,
      approvalStatus: UserApprovalStatus.APPROVED,
    }]);
    const response = await request(app.getHttpServer())
      .get('/api/v1/platform/role-candidates')
      .expect(200);

    expect(usersRepository.find).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ status: UserStatus.ACTIVE, approvalStatus: UserApprovalStatus.APPROVED }),
      select: expect.objectContaining({ id: true, fullName: true }),
    }));
    expect(response.body[0]).toMatchObject({ id: TARGET_ID, fullName: 'Eligible Candidate' });
    expect(response.body[0].email).toBeUndefined();
    expect(sensitiveAccessService.assertActiveGrant).toHaveBeenCalledWith(
      ACTOR_ID, 'platform_user_directory',
      '00000000-0000-4000-8000-000000000001', null,
    );
  });

  it('protects platform role assignment identity lists with the user-directory grant', async () => {
    rolesRepository.find.mockResolvedValue([{
      id: ASSIGNMENT_ID, userId: TARGET_ID, role: PlatformRoleName.MODERATOR,
      assignedAt: new Date('2026-11-29T00:00:00.000Z'), reason: 'Moderation duties.', revokedAt: null,
    }]);
    usersRepository.find.mockResolvedValue([{
      id: TARGET_ID, fullName: 'Eligible Candidate', status: UserStatus.ACTIVE,
    }]);
    roleGrantsRepository.find.mockResolvedValue([]);

    await request(app.getHttpServer())
      .get('/api/v1/platform/role-assignments')
      .expect(200);

    expect(sensitiveAccessService.assertActiveGrant).toHaveBeenCalledWith(
      ACTOR_ID, 'platform_user_directory',
      '00000000-0000-4000-8000-000000000001', null,
    );
  });

  it('protects the legacy administrator directory with the purpose-bound user-directory grant', async () => {
    rolesRepository.find.mockResolvedValue([{
      id: 'administrator-assignment', userId: TARGET_ID,
      role: PlatformRoleName.CENTRAL_PLATFORM_ADMINISTRATOR, revokedAt: null,
    }]);
    usersRepository.find.mockResolvedValue([{
      id: TARGET_ID, fullName: 'Delegated Administrator', email: 'admin@example.test', status: UserStatus.ACTIVE,
    }]);
    roleGrantsRepository.find.mockResolvedValue([]);
    permissionsRepository.find.mockResolvedValue([]);

    await request(app.getHttpServer())
      .get('/api/v1/platform/administrators')
      .expect(200);

    expect(sensitiveAccessService.assertActiveGrant).toHaveBeenCalledWith(
      ACTOR_ID, 'platform_user_directory',
      '00000000-0000-4000-8000-000000000001', null,
    );
  });

  it('rejects pending or deactivated targets through the legacy administrator assignment route', async () => {
    usersRepository.findOne.mockResolvedValue({
      id: TARGET_ID, status: UserStatus.ACTIVE,
      approvalStatus: UserApprovalStatus.PENDING, deactivatedAt: null,
    });

    await request(app.getHttpServer())
      .post('/api/v1/platform/administrators')
      .send({ userId: TARGET_ID, reason: 'Delegated administration appointment.' })
      .expect(404);
    expect(rolesRepository.save).not.toHaveBeenCalled();
  });

  it('requires a reason when revoking a legacy administrator assignment', async () => {
    rolesRepository.findOne.mockResolvedValue({
      id: ASSIGNMENT_ID, userId: TARGET_ID,
      role: PlatformRoleName.CENTRAL_PLATFORM_ADMINISTRATOR, revokedAt: null,
    });

    await request(app.getHttpServer())
      .delete(`/api/v1/platform/administrators/${TARGET_ID}`)
      .send({})
      .expect(400);
    expect(rolesRepository.save).not.toHaveBeenCalled();
  });

  it('requires an audited reason when replacing legacy administrator permissions', async () => {
    rolesRepository.findOne.mockResolvedValue({
      id: ASSIGNMENT_ID, userId: TARGET_ID,
      role: PlatformRoleName.CENTRAL_PLATFORM_ADMINISTRATOR, revokedAt: null,
    });

    await request(app.getHttpServer())
      .put(`/api/v1/platform/administrators/${TARGET_ID}/permissions`)
      .send({ permissionKeys: ['platform.marketplace.moderate'] })
      .expect(400);
    expect(roleGrantsRepository.manager.transaction).not.toHaveBeenCalled();
  });

  it('exposes all eight platform role definitions through the protected catalogue route', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/platform/roles')
      .expect(200);

    expect(response.body).toHaveLength(8);
    expect(response.body.map((role: { role: string }) => role.role)).toEqual([
      PlatformRoleName.GLOBAL_ADMINISTRATOR,
      PlatformRoleName.CENTRAL_PLATFORM_ADMINISTRATOR,
      PlatformRoleName.EXECUTIVE_CORPORATE_MANAGEMENT,
      PlatformRoleName.DEPARTMENT_BUSINESS_UNIT_MANAGER,
      PlatformRoleName.APPLICATION_ADMINISTRATOR,
      PlatformRoleName.FUNCTIONAL_MANAGER,
      PlatformRoleName.PLATFORM_OFFICER_STAFF,
      PlatformRoleName.MODERATOR,
    ]);
  });

  it('assigns a non-global platform role with a reason and records the audit event', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/platform/role-assignments')
      .send({ userId: TARGET_ID, role: PlatformRoleName.MODERATOR, reason: 'Trust and safety moderation duties.' })
      .expect(201);

    expect(response.body).toMatchObject({ id: ASSIGNMENT_ID, userId: TARGET_ID, role: PlatformRoleName.MODERATOR });
    expect(rolesRepository.save).toHaveBeenCalledWith(expect.objectContaining({
      userId: TARGET_ID,
      role: PlatformRoleName.MODERATOR,
      assignedByUserId: ACTOR_ID,
      reason: 'Trust and safety moderation duties.',
    }));
    expect(auditRepository.save).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: ACTOR_ID,
      action: 'platform.role.assigned',
    }));
  });

  it('revokes a delegated platform role with a reason and records the audit event', async () => {
    rolesRepository.findOne.mockResolvedValue({
      id: ASSIGNMENT_ID,
      role: PlatformRoleName.MODERATOR,
      userId: TARGET_ID,
      revokedAt: null,
    });

    const response = await request(app.getHttpServer())
      .delete(`/api/v1/platform/role-assignments/${ASSIGNMENT_ID}`)
      .send({ reason: 'Moderation appointment ended after the assigned duties concluded.' })
      .expect(200);

    expect(response.body).toEqual({ id: ASSIGNMENT_ID, revoked: true });
    expect(rolesRepository.save).toHaveBeenCalledWith(expect.objectContaining({
      id: ASSIGNMENT_ID,
      revokedAt: expect.any(Date),
    }));
    expect(auditRepository.save).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: ACTOR_ID,
      action: 'platform.role.revoked',
      entityId: ASSIGNMENT_ID,
      reason: 'Moderation appointment ended after the assigned duties concluded.',
    }));
  });

  it('prevents generic revocation of the protected Global Administrator appointment', async () => {
    rolesRepository.findOne.mockResolvedValue({
      id: ASSIGNMENT_ID,
      role: PlatformRoleName.GLOBAL_ADMINISTRATOR,
      userId: TARGET_ID,
      revokedAt: null,
    });

    const response = await request(app.getHttpServer())
      .delete(`/api/v1/platform/role-assignments/${ASSIGNMENT_ID}`)
      .send({ reason: 'Attempted generic removal of the protected appointment.' })
      .expect(400);

    expect(response.body.message).toContain('protected governance process');
    expect(rolesRepository.save).not.toHaveBeenCalled();
    expect(auditRepository.save).not.toHaveBeenCalledWith(expect.objectContaining({
      action: 'platform.role.revoked',
    }));
  });

  it('rejects platform role appointments for users who are not approved and active', async () => {
    usersRepository.findOne.mockResolvedValue(null);
    const response = await request(app.getHttpServer())
      .post('/api/v1/platform/role-assignments')
      .send({ userId: TARGET_ID, role: PlatformRoleName.MODERATOR, reason: 'Attempted appointment before approval.' })
      .expect(404);

    expect(response.body.message).toContain('active user account');
    expect(rolesRepository.save).not.toHaveBeenCalled();
  });

  it('rejects generic Global Administrator appointments', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/platform/role-assignments')
      .send({ userId: TARGET_ID, role: PlatformRoleName.GLOBAL_ADMINISTRATOR, reason: 'Attempted generic appointment.' })
      .expect(400);

    expect(response.body.message).toContain('protected governance process');
    expect(rolesRepository.save).not.toHaveBeenCalled();
  });

  it('replaces permission grants only with platform-scoped permission keys', async () => {
    const response = await request(app.getHttpServer())
      .put(`/api/v1/platform/role-assignments/${ASSIGNMENT_ID}/permissions`)
      .send({ permissionKeys: ['platform.marketplace.moderate'], reason: 'Required moderation duties.' })
      .expect(200);

    expect(response.body).toEqual({ id: ASSIGNMENT_ID, permissionKeys: ['platform.marketplace.moderate'] });
    expect(roleGrantsRepository.manager.transaction).toHaveBeenCalledTimes(1);
  });

  it('records the reason for delegated permission changes', async () => {
    await request(app.getHttpServer())
      .put(`/api/v1/platform/role-assignments/${ASSIGNMENT_ID}/permissions`)
      .send({ permissionKeys: ['platform.marketplace.moderate'], reason: 'Required moderation duties.' })
      .expect(200);

    expect(roleGrantsRepository.manager.transaction).toHaveBeenCalledTimes(1);
    expect(permissionAuditSave).toHaveBeenCalledWith(expect.objectContaining({
      reason: 'Required moderation duties.',
      action: 'platform.role.permissions.replaced',
    }));
  });

  it('restricts Department/Business Unit Manager to aggregate overview grants until department scoping exists', async () => {
    rolesRepository.findOneBy.mockResolvedValue({
      id: ASSIGNMENT_ID,
      role: PlatformRoleName.DEPARTMENT_BUSINESS_UNIT_MANAGER,
      userId: TARGET_ID,
      revokedAt: null,
    });
    permissionsRepository.find.mockResolvedValue([{
      id: 'permission-users-read',
      key: 'platform.users.read',
      name: 'Read users',
      scope: PermissionScope.PLATFORM,
    }]);

    const response = await request(app.getHttpServer())
      .put(`/api/v1/platform/role-assignments/${ASSIGNMENT_ID}/permissions`)
      .send({ permissionKeys: ['platform.users.read'], reason: 'Attempted broad department grant.' })
      .expect(400);

    expect(response.body.message).toContain('outside the Department/Business Unit Manager authority ceiling');
    expect(roleGrantsRepository.manager.transaction).not.toHaveBeenCalled();
  });

  it('rejects organization-scoped keys from a platform assignment grant', async () => {
    permissionsRepository.find.mockResolvedValue([]);
    const response = await request(app.getHttpServer())
      .put(`/api/v1/platform/role-assignments/${ASSIGNMENT_ID}/permissions`)
      .send({ permissionKeys: ['organization.assets.read'], reason: 'Attempted cross-scope grant.' })
      .expect(400);

    expect(response.body.message).toContain('not platform-scoped');
    expect(roleGrantsRepository.manager.transaction).not.toHaveBeenCalled();
  });

  it('routes department listing and creation to organization-scoped service methods', async () => {
    const list = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${ORGANIZATION_ID}/departments`)
      .expect(200);
    expect(list.body[0]).toMatchObject({ code: 'FIN', name: 'Finance' });
    expect(organizationsService.listDepartments).toHaveBeenCalledWith(ACTOR_ID, ORGANIZATION_ID);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${ORGANIZATION_ID}/departments`)
      .send({ code: 'FIN', name: 'Finance', description: 'Finance department' })
      .expect(201);
    expect(organizationsService.createDepartment).toHaveBeenCalledWith(ACTOR_ID, ORGANIZATION_ID, {
      code: 'FIN', name: 'Finance', description: 'Finance department',
    });
  });

  it('routes department member assignment and revocation with documented reasons', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${ORGANIZATION_ID}/departments/department-1/members/membership-1`)
      .send({ reason: 'Assign finance department duties.' })
      .expect(201);
    await request(app.getHttpServer())
      .delete(`/api/v1/organizations/${ORGANIZATION_ID}/departments/department-1/members/membership-1`)
      .send({ reason: 'Department responsibilities changed.' })
      .expect(200);

    expect(organizationsService.assignMemberToDepartment).toHaveBeenCalledWith(
      ACTOR_ID, ORGANIZATION_ID, 'department-1', 'membership-1', 'Assign finance department duties.',
    );
    expect(organizationsService.revokeMemberFromDepartment).toHaveBeenCalledWith(
      ACTOR_ID, ORGANIZATION_ID, 'department-1', 'membership-1', 'Department responsibilities changed.',
    );
  });

  it('exposes only the authenticated successor inbox route', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${ORGANIZATION_ID}/governance/succession/mine`)
      .expect(200);

    expect(organizationsService.getMyFoundingOwnerSuccession).toHaveBeenCalledWith(ACTOR_ID, ORGANIZATION_ID);
    expect(response.body).toEqual([]);
  });

  it('exposes Founding Owner succession history through the organization governance route', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${ORGANIZATION_ID}/governance/succession`)
      .expect(200);

    expect(organizationsService.getFoundingOwnerSuccession).toHaveBeenCalledWith(ACTOR_ID, ORGANIZATION_ID);
    expect(response.body).toEqual({ currentAppointment: null, history: [] });
  });

  it('routes routine Founding Owner succession initiation with a reason', async () => {
    const response = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${ORGANIZATION_ID}/governance/succession`)
      .send({ successorUserId: TARGET_ID, reason: 'Planned governance transition.' })
      .expect(201);

    expect(organizationsService.initiateFoundingOwnerSuccession).toHaveBeenCalledWith(
      ACTOR_ID, ORGANIZATION_ID, TARGET_ID, 'Planned governance transition.',
    );
    expect(response.body.status).toBe('pending_approval');
  });

  it('routes independent Asset Manager rejection with a documented reason', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${ORGANIZATION_ID}/governance/succession/succession-1/reject`)
      .send({ reason: 'The proposed successor is not eligible.' })
      .expect(201);

    expect(organizationsService.rejectFoundingOwnerSuccession).toHaveBeenCalledWith(
      ACTOR_ID, ORGANIZATION_ID, 'succession-1', 'The proposed successor is not eligible.',
    );
  });

  it('routes independent Asset Manager approval and successor acceptance', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${ORGANIZATION_ID}/governance/succession/succession-1/approve`)
      .send({ reason: 'Independent Asset Manager approval.' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${ORGANIZATION_ID}/governance/succession/succession-1/accept`)
      .expect(201);

    expect(organizationsService.approveFoundingOwnerSuccession).toHaveBeenCalledWith(
      ACTOR_ID, ORGANIZATION_ID, 'succession-1', 'Independent Asset Manager approval.',
    );
    expect(organizationsService.acceptFoundingOwnerSuccession).toHaveBeenCalledWith(
      ACTOR_ID, ORGANIZATION_ID, 'succession-1',
    );
  });

  it('routes outgoing Founding Owner cancellation with a documented reason', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${ORGANIZATION_ID}/governance/succession/succession-1/cancel`)
      .send({ reason: 'The transition is no longer required.' })
      .expect(201);

    expect(organizationsService.cancelFoundingOwnerSuccession).toHaveBeenCalledWith(
      ACTOR_ID, ORGANIZATION_ID, 'succession-1', 'The transition is no longer required.',
    );
  });

  it('routes purpose-bound sensitive access requests and requester-only status reads', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/platform/sensitive-access/requests')
      .send({
        resourceType: 'organization_evidence',
        resourceId: ORGANIZATION_ID,
        organizationId: ORGANIZATION_ID,
        purpose: 'legal_compliance',
        caseReference: 'CASE-2026-0042',
        reason: 'Review evidence for the documented compliance case.',
        durationMinutes: 15,
      })
      .expect(201);
    await request(app.getHttpServer())
      .get('/api/v1/platform/sensitive-access/requests/mine')
      .expect(200);

    expect(sensitiveAccessService.requestAccess).toHaveBeenCalledWith(ACTOR_ID, expect.objectContaining({
      resourceType: 'organization_evidence',
      resourceId: ORGANIZATION_ID,
      organizationId: ORGANIZATION_ID,
      durationMinutes: 15,
    }));
    expect(sensitiveAccessService.listMyRequests).toHaveBeenCalledWith(ACTOR_ID);
  });

  it('routes independent sensitive access approval, denial and revocation', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/platform/sensitive-access/requests/grant-1/approve')
      .send({ reason: 'Independent security approval.' })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/v1/platform/sensitive-access/requests/grant-1/deny')
      .send({ reason: 'The case reference is insufficient.' })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/v1/platform/sensitive-access/requests/grant-1/revoke')
      .send({ reason: 'The approved review has concluded.' })
      .expect(201);

    expect(sensitiveAccessService.approve).toHaveBeenCalledWith(ACTOR_ID, 'grant-1', 'Independent security approval.');
    expect(sensitiveAccessService.deny).toHaveBeenCalledWith(ACTOR_ID, 'grant-1', 'The case reference is insufficient.');
    expect(sensitiveAccessService.revoke).toHaveBeenCalledWith(ACTOR_ID, 'grant-1', 'The approved review has concluded.');
  });

  it('exposes the organization-scoped permission catalogue', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${ORGANIZATION_ID}/permissions`)
      .expect(200);

    expect(organizationsService.listOrganizationPermissions).toHaveBeenCalledWith(ACTOR_ID, ORGANIZATION_ID);
    expect(response.body).toMatchObject([{ key: 'organization.assets.read', scope: 'organization' }]);
  });

  it('creates an organization-specific custom role with a documented reason', async () => {
    const response = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${ORGANIZATION_ID}/roles`)
      .send({
        key: 'inventory_coordinator',
        name: 'Inventory Coordinator',
        description: 'Coordinates assigned inventory records.',
        reason: 'Documented operational separation for inventory coordination.',
      })
      .expect(201);

    expect(organizationsService.createCustomRole).toHaveBeenCalledWith(ACTOR_ID, ORGANIZATION_ID, expect.objectContaining({
      key: 'inventory_coordinator',
      name: 'Inventory Coordinator',
      reason: 'Documented operational separation for inventory coordination.',
    }));
    expect(response.body).toMatchObject({ key: 'inventory_coordinator', isSystem: false });
  });

  it('replaces custom role permissions and deactivates the custom role through audited routes', async () => {
    const permissionResponse = await request(app.getHttpServer())
      .put(`/api/v1/organizations/${ORGANIZATION_ID}/roles/custom-role-1/permissions`)
      .send({
        permissionKeys: ['organization.assets.read'],
        reason: 'Documented least-privilege permission adjustment.',
      })
      .expect(200);
    expect(permissionResponse.body).toEqual({
      roleId: 'custom-role-1',
      permissionKeys: ['organization.assets.read'],
    });
    expect(organizationsService.replaceCustomRolePermissions).toHaveBeenCalledWith(
      ACTOR_ID, ORGANIZATION_ID, 'custom-role-1',
      ['organization.assets.read'], 'Documented least-privilege permission adjustment.',
    );

    const deactivateResponse = await request(app.getHttpServer())
      .delete(`/api/v1/organizations/${ORGANIZATION_ID}/roles/custom-role-1`)
      .send({ reason: 'Role no longer required by this organization.' })
      .expect(200);
    expect(deactivateResponse.body).toEqual({ roleId: 'custom-role-1', deactivated: true });
    expect(organizationsService.deactivateCustomRole).toHaveBeenCalledWith(
      ACTOR_ID, ORGANIZATION_ID, 'custom-role-1', 'Role no longer required by this organization.',
    );
  });

  it('routes organization member invitation and acceptance through the authenticated identity', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${ORGANIZATION_ID}/invitations`)
      .send({ email: 'new.member@example.test', roleKey: 'technician', reason: 'Assign technical maintenance duties.' })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${ORGANIZATION_ID}/members/membership-1/accept`)
      .send({})
      .expect(201);

    expect(organizationsService.inviteMember).toHaveBeenCalledWith(ACTOR_ID, ORGANIZATION_ID, expect.objectContaining({
      email: 'new.member@example.test', roleKey: 'technician',
    }));
    expect(organizationsService.acceptInvitation).toHaveBeenCalledWith(ACTOR_ID, ORGANIZATION_ID, 'membership-1');
  });

  it('routes membership suspension, reactivation, removal and role changes with documented reasons', async () => {
    for (const status of ['suspended', 'active', 'removed']) {
      await request(app.getHttpServer())
        .patch(`/api/v1/organizations/${ORGANIZATION_ID}/members/membership-1/status`)
        .send({ status, reason: `Documented membership status change to ${status}.` })
        .expect(200);
    }

    await request(app.getHttpServer())
      .put(`/api/v1/organizations/${ORGANIZATION_ID}/members/membership-1/role`)
      .send({ roleKey: 'auditor', reason: 'Reassign member to independent audit duties.' })
      .expect(200);

    expect(organizationsService.changeMemberStatus).toHaveBeenNthCalledWith(
      1, ACTOR_ID, ORGANIZATION_ID, 'membership-1', 'suspended', 'Documented membership status change to suspended.',
    );
    expect(organizationsService.changeMemberStatus).toHaveBeenNthCalledWith(
      2, ACTOR_ID, ORGANIZATION_ID, 'membership-1', 'active', 'Documented membership status change to active.',
    );
    expect(organizationsService.changeMemberStatus).toHaveBeenNthCalledWith(
      3, ACTOR_ID, ORGANIZATION_ID, 'membership-1', 'removed', 'Documented membership status change to removed.',
    );
    expect(organizationsService.changeMemberRole).toHaveBeenCalledWith(
      ACTOR_ID, ORGANIZATION_ID, 'membership-1', 'auditor', 'Reassign member to independent audit duties.',
    );
  });

  it('exposes membership history only through the organization-scoped route', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${ORGANIZATION_ID}/members/membership-1/history`)
      .expect(200);

    expect(response.body.membership.id).toBe('membership-1');
    expect(organizationsService.getMembershipHistory).toHaveBeenCalledWith(ACTOR_ID, ORGANIZATION_ID, 'membership-1');
  });

  it('exposes the organization role catalogue and permission mapping endpoint', async () => {
    organizationsService.listRoles.mockResolvedValue([{
      id: 'role-1',
      key: 'auditor',
      name: 'Auditor',
      permissions: [{ key: 'organization.assets.read', name: 'Read assets', description: 'Read-only.' }],
    }]);

    const response = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${ORGANIZATION_ID}/roles`)
      .expect(200);

    expect(organizationsService.listRoles).toHaveBeenCalledWith(ACTOR_ID, ORGANIZATION_ID);
    expect(response.body[0]).toMatchObject({ key: 'auditor', permissions: [{ key: 'organization.assets.read' }] });
  });
});
