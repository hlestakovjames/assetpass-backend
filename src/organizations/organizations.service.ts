import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, IsNull, Not, Repository } from 'typeorm';
import { appendOrganizationMembershipEvent } from './organization-membership-events';
import { OrganizationMembershipEvent, OrganizationMembershipEventType } from './entities/organization-membership-event.entity';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { Permission, PermissionScope } from '../access-control/entities/permission.entity';
import { OrganizationMembershipRole } from '../access-control/entities/organization-membership-role.entity';
import { OrganizationRole } from '../access-control/entities/organization-role.entity';
import { OrganizationRolePermission } from '../access-control/entities/organization-role-permission.entity';
import { User, UserStatus } from '../identity/entities/user.entity';
import { Organization, OrganizationStatus } from './entities/organization.entity';
import { OrganizationMembership, OrganizationMembershipStatus } from './entities/organization-membership.entity';
import { OrganizationGovernanceAppointment, OrganizationGovernanceAppointmentStatus, OrganizationGovernanceAppointmentType } from './entities/organization-governance-appointment.entity';
import { OrganizationGovernanceSuccession, OrganizationGovernanceSuccessionStatus } from './entities/organization-governance-succession.entity';
import { OrganizationDepartment, OrganizationDepartmentStatus } from './entities/organization-department.entity';
import { OrganizationMembershipDepartment } from './entities/organization-membership-department.entity';
import { OrganizationOnboardingApplication, OrganizationOnboardingStatus } from './entities/organization-onboarding-application.entity';
import { OrganizationOnboardingSession } from './entities/organization-onboarding-session.entity';
import { LocationsService } from '../locations/locations.service';

const LEGACY_NON_ASSIGNABLE_ORGANIZATION_ROLE_KEYS = new Set([
  'organization_owner',
  'organization_admin',
  'organization_member',
]);

export interface RegisterOrganizationInput {
  displayName: string; legalName?: string; category: string; registrationNumber?: string;
  contactEmail: string; contactPhone?: string; website?: string; description?: string;
  countryCode?: string; countryName?: string; county?: string; city?: string;
}

export interface InviteOrganizationMemberInput {
  email: string;
  roleKey: string;
  reason: string;
}

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Organization) private readonly organizations: Repository<Organization>,
    @InjectRepository(OrganizationMembership) private readonly memberships: Repository<OrganizationMembership>,
    @InjectRepository(OrganizationRole) private readonly roles: Repository<OrganizationRole>,
    @InjectRepository(OrganizationMembershipRole) private readonly membershipRoles: Repository<OrganizationMembershipRole>,
    @InjectRepository(OrganizationRolePermission) private readonly rolePermissions: Repository<OrganizationRolePermission>,
    @InjectRepository(Permission) private readonly permissions: Repository<Permission>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly locations: LocationsService,
  ) {}

  async register(userId: string, input: RegisterOrganizationInput): Promise<Organization> {
    if (!input || typeof input !== 'object' || typeof input.displayName !== 'string' || typeof input.category !== 'string' || typeof input.contactEmail !== 'string') {
      throw new BadRequestException('A valid organization name, category and contact email are required.');
    }
    const displayName = input.displayName.trim();
    const category = input.category.trim();
    const contactEmail = input.contactEmail.trim().toLowerCase();
    if (!displayName || displayName.length > 200 || !category || category.length > 80 || !contactEmail || contactEmail.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
      throw new BadRequestException('A valid organization name, category and contact email are required.');
    }
    const registrationNumber = input.registrationNumber?.trim() || null;
    if (registrationNumber && await this.organizations.findOneBy({ registrationNumber })) {
      throw new ConflictException('An organization with this registration number already exists.');
    }
    return this.dataSource.transaction(async (manager) => {
      const orgRepo = manager.getRepository(Organization);
      const memberRepo = manager.getRepository(OrganizationMembership);
      const location = await this.locations.resolveSelection(manager, {
        countryCode: input.countryCode?.trim().toUpperCase() || 'KE',
        countryName: input.countryName,
        county: input.county,
        city: input.city,
      });
      const organization = await orgRepo.save(orgRepo.create({
        displayName, legalName: input.legalName?.trim() || null, category, registrationNumber,
        contactEmail, contactPhone: input.contactPhone?.trim() || null, website: input.website?.trim() || null,
        description: input.description?.trim() || null, countryCode: location.countryCode,
        regionId: location.regionId, cityId: location.cityId,
        county: location.county, city: location.city,
        status: OrganizationStatus.PENDING_REVIEW, createdByUserId: userId,
      }));
      await manager.query(
        `INSERT INTO organization_application_entitlements
           (organization_id, application_key, grant_source)
         VALUES ($1, 'assetpass_app', 'organization_registration')`,
        [organization.id],
      );
      const membership = await memberRepo.save(memberRepo.create({
        organizationId: organization.id, userId, status: OrganizationMembershipStatus.PENDING,
        invitedByUserId: null, joinedAt: null,
      }));
      await appendOrganizationMembershipEvent(manager, {
        membershipId: membership.id,
        eventType: OrganizationMembershipEventType.MEMBERSHIP_CREATED,
        previousStatus: null,
        newStatus: OrganizationMembershipStatus.PENDING,
        actorUserId: userId,
        metadata: { source: 'organization_registration' },
      });
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId: userId, action: 'organization.registration.submitted', entityType: 'organization',
        entityId: organization.id, outcome: 'success', reason: null, metadata: { status: organization.status },
      });
      return organization;
    });
  }

  async findMine(userId: string) {
    return this.memberships.createQueryBuilder('membership')
      .innerJoin('organizations', 'organization', 'organization.id = membership.organization_id')
      .where('membership.user_id = :userId', { userId })
      .andWhere('membership.status IN (:...statuses)', { statuses: [OrganizationMembershipStatus.ACTIVE, OrganizationMembershipStatus.PENDING] })
      .select([
        'membership.id AS membership_id', 'membership.status AS membership_status',
        'membership.created_at AS membership_created_at', 'organization.id AS id',
        'organization.display_name AS display_name', 'organization.category AS category',
        'organization.status AS status',
      ])
      .orderBy('membership.created_at', 'DESC').getRawMany();
  }

  async getWorkspace(userId: string, organizationId: string) {
    await this.assertPermission(userId, organizationId, 'organization.overview.read');
    const membership = await this.memberships.findOneBy({ organizationId, userId, status: OrganizationMembershipStatus.ACTIVE });
    const organization = await this.organizations.findOneBy({ id: organizationId, status: OrganizationStatus.ACTIVE });
    if (!membership || !organization) throw new NotFoundException('Active organization workspace not found.');
    const assignments = await this.membershipRoles.find({
      where: { membershipId: membership.id, revokedAt: IsNull() },
    });
    const roles = assignments.length
      ? await this.roles.createQueryBuilder('role')
          .where('role.id IN (:...roleIds)', { roleIds: assignments.map((item) => item.roleId) })
          .andWhere('role.is_active = true')
          .andWhere('(role.organization_id IS NULL OR role.organization_id = :organizationId)', { organizationId })
          .getMany()
      : [];
    const grants = roles.length ? await this.rolePermissions.find({ where: { roleId: In(roles.map((item) => item.id)) } }) : [];
    const permissionRecords = grants.length ? await this.permissions.find({ where: { id: In(grants.map((item) => item.permissionId)), scope: PermissionScope.ORGANIZATION } }) : [];
    const governanceAppointment = await this.dataSource.getRepository(OrganizationGovernanceAppointment).findOneBy({
      organizationId,
      userId,
      appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
      status: OrganizationGovernanceAppointmentStatus.ACTIVE,
    });
    const governancePermissions = governanceAppointment
      ? ['organization.overview.read', 'organization.members.read', 'organization.members.manage', 'organization.roles.read', 'organization.roles.manage', 'organization.governance.read', 'organization.governance.manage', 'organization.marketplace.participation.manage', 'organization.marketplace.representatives.manage']
      : [];
    // Workspace overview is intentionally a minimal organization summary.
    // Legal identifiers, private contacts, tax identifiers, and full addresses
    // are not disclosed to every member merely because they can open the workspace.
    const organizationSummary = {
      id: organization.id,
      displayName: organization.displayName,
      category: organization.category,
      city: organization.city,
      county: organization.county,
      status: organization.status,
    };
    return {
      organization: organizationSummary,
      membership: { id: membership.id, status: membership.status, joinedAt: membership.joinedAt },
      roles: roles.map((role) => ({ key: role.key, name: role.name })),
      governancePosition: governanceAppointment ? 'founding_owner' : null,
      permissions: [...new Set([...permissionRecords.map((permission) => permission.key), ...governancePermissions])],
    };
  }

  async listRoles(actorUserId: string, organizationId: string) {
    await this.assertPermission(actorUserId, organizationId, 'organization.roles.read');
    const roles = await this.roles.find({
      where: [
        { organizationId: IsNull(), isActive: true },
        { organizationId, isActive: true },
      ],
      order: { name: 'ASC' },
    });
    if (!roles.length) return [];
    const grants = await this.rolePermissions.find({
      where: { roleId: In(roles.map((role) => role.id)) },
    });
    const permissionIds = [...new Set(grants.map((grant) => grant.permissionId))];
    const permissions = permissionIds.length
      ? await this.permissions.find({
          where: { id: In(permissionIds), scope: PermissionScope.ORGANIZATION },
          order: { key: 'ASC' },
        })
      : [];
    const permissionMap = new Map(permissions.map((permission) => [permission.id, permission]));
    return roles.map((role) => ({
      id: role.id,
      key: role.key,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      isAssignable: !LEGACY_NON_ASSIGNABLE_ORGANIZATION_ROLE_KEYS.has(role.key),
      permissions: grants
        .filter((grant) => grant.roleId === role.id)
        .map((grant) => permissionMap.get(grant.permissionId))
        .filter((permission): permission is Permission => Boolean(permission))
        .map((permission) => ({
          key: permission.key,
          name: permission.name,
          description: permission.description,
        })),
    }));
  }

  async listOrganizationPermissions(actorUserId: string, organizationId: string) {
    await this.assertPermission(actorUserId, organizationId, 'organization.roles.read');
    return this.permissions.find({
      where: { scope: PermissionScope.ORGANIZATION },
      order: { key: 'ASC' },
    });
  }

  async createCustomRole(
    actorUserId: string,
    organizationId: string,
    input: { key?: unknown; name?: unknown; description?: unknown; reason?: unknown },
  ) {
    if (!input || typeof input.key !== 'string' || typeof input.name !== 'string') {
      throw new BadRequestException('A custom role key and display name are required.');
    }
    const key = input.key.trim().toLowerCase();
    const name = input.name.trim();
    if (!/^[a-z][a-z0-9_]{1,79}$/.test(key) || name.length < 2 || name.length > 120) {
      throw new BadRequestException('Use a role key of 2 to 80 lowercase letters, numbers or underscores and a name of 2 to 120 characters.');
    }
    if (typeof input.reason !== 'string' || input.reason.trim().length < 5 || input.reason.trim().length > 1000) {
      throw new BadRequestException('A custom role creation reason of 5 to 1000 characters is required.');
    }
    const description = typeof input.description === 'string' ? input.description.trim().slice(0, 1000) || null : null;
    return this.dataSource.transaction(async (manager) => {
      await this.assertPermission(actorUserId, organizationId, 'organization.roles.permissions.manage', manager);
      await manager.query('SELECT id FROM organizations WHERE id = $1 AND status = $2 FOR UPDATE', [
        organizationId, OrganizationStatus.ACTIVE,
      ]);
      const roleRepo = manager.getRepository(OrganizationRole);
      const duplicate = await roleRepo.findOne({ where: [
        { organizationId: IsNull(), key },
        { organizationId, key },
      ] });
      if (duplicate) throw new ConflictException('A system or organization role already uses this key.');
      const role = await roleRepo.save(roleRepo.create({
        organizationId,
        key,
        name,
        description,
        isSystem: false,
        isActive: true,
      }));
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: 'organization.role.created',
        entityType: 'organization_role',
        entityId: role.id,
        outcome: 'success',
        reason: (input.reason as string).trim(),
        metadata: { organizationId, key, name },
      });
      return { id: role.id, key: role.key, name: role.name, description: role.description, isSystem: false, permissions: [] };
    });
  }

  async replaceCustomRolePermissions(
    actorUserId: string,
    organizationId: string,
    roleId: string,
    permissionKeys: unknown,
    reason: string,
  ) {
    if (!Array.isArray(permissionKeys) || permissionKeys.length > 100
      || permissionKeys.some((key) => typeof key !== 'string' || !/^[a-z][a-z0-9_.]{1,119}$/.test(key))
      || new Set(permissionKeys).size !== permissionKeys.length) {
      throw new BadRequestException('Provide a unique list of up to 100 valid organization permission keys.');
    }
    if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 1000) {
      throw new BadRequestException('A permission-change reason of 5 to 1000 characters is required.');
    }
    const keys = permissionKeys as string[];
    const nonDelegable = new Set([
      'organization.roles.manage',
      'organization.roles.permissions.manage',
      'organization.assets.review',
      'organization.transfers.complete',
      'organization.inspections.exception.approve',
      'organization.disposal.approve',
      'organization.disposal.confirm',
      'organization.governance.manage',
      'organization.members.manage',
      'organization.departments.manage',
      'organization.departments.assign',
      'organization.marketplace.participation.manage',
      'organization.marketplace.representatives.manage',
    ]);
    const forbidden = keys.filter((key) => nonDelegable.has(key));
    if (forbidden.length) {
      throw new ForbiddenException('Custom roles cannot receive role administration, asset-registration review, transfer completion, inspection-exception approval, disposal approval/confirmation, governance, membership administration, department administration or Marketplace representation control permissions.');
    }
    const incompatiblePairs = [
      ['organization.transfers.initiate', 'organization.transfers.complete'],
      ['organization.disposal.request', 'organization.disposal.approve'],
      ['organization.disposal.approve', 'organization.disposal.confirm'],
      ['organization.disposal.request', 'organization.disposal.confirm'],
      ['organization.inspections.create', 'organization.inspections.exception.approve'],
    ];
    if (incompatiblePairs.some(([left, right]) => keys.includes(left) && keys.includes(right))) {
      throw new BadRequestException('The selected permissions violate separation-of-duties rules. Split request, approval, completion and exception-review duties across different roles.');
    }
    return this.dataSource.transaction(async (manager) => {
      await this.assertPermission(actorUserId, organizationId, 'organization.roles.permissions.manage', manager);
      await manager.query('SELECT id FROM organizations WHERE id = $1 AND status = $2 FOR UPDATE', [
        organizationId, OrganizationStatus.ACTIVE,
      ]);
      const roleRepo = manager.getRepository(OrganizationRole);
      const role = await roleRepo.findOne({
        where: { id: roleId, organizationId, isActive: true },
        lock: { mode: 'pessimistic_write' },
      });
      if (!role || role.isSystem) {
        throw new ForbiddenException('Only active organization-specific custom roles can have their permission sets changed. System roles are centrally controlled.');
      }
      const permissionRepo = manager.getRepository(Permission);
      const permissions = keys.length ? await permissionRepo.find({
        where: { key: In(keys), scope: PermissionScope.ORGANIZATION },
      }) : [];
      if (permissions.length !== keys.length) {
        throw new BadRequestException('One or more permission keys are unknown or outside the organization scope.');
      }
      const grantsRepo = manager.getRepository(OrganizationRolePermission);
      await grantsRepo.delete({ roleId });
      if (permissions.length) {
        await grantsRepo.save(permissions.map((permission) => grantsRepo.create({
          roleId,
          permissionId: permission.id,
        })));
      }
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: 'organization.role.permissions.replaced',
        entityType: 'organization_role',
        entityId: roleId,
        outcome: 'success',
        reason: reason.trim(),
        metadata: { organizationId, roleKey: role.key, permissionKeys: keys },
      });
      return { roleId, permissionKeys: keys };
    });
  }

  async deactivateCustomRole(actorUserId: string, organizationId: string, roleId: string, reason: string) {
    if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 1000) {
      throw new BadRequestException('A role deactivation reason of 5 to 1000 characters is required.');
    }
    return this.dataSource.transaction(async (manager) => {
      await this.assertPermission(actorUserId, organizationId, 'organization.roles.permissions.manage', manager);
      await manager.query('SELECT id FROM organizations WHERE id = $1 AND status = $2 FOR UPDATE', [
        organizationId, OrganizationStatus.ACTIVE,
      ]);
      const roleRepo = manager.getRepository(OrganizationRole);
      const role = await roleRepo.findOne({
        where: { id: roleId, organizationId, isActive: true },
        lock: { mode: 'pessimistic_write' },
      });
      if (!role || role.isSystem) {
        throw new ForbiddenException('Only organization-specific custom roles can be deactivated.');
      }
      const activeAssignments = await manager.getRepository(OrganizationMembershipRole).count({
        where: { roleId, revokedAt: IsNull() },
      });
      if (activeAssignments) {
        throw new ConflictException('Remove or reassign all active members before deactivating this custom role.');
      }
      role.isActive = false;
      await roleRepo.save(role);
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: 'organization.role.deactivated',
        entityType: 'organization_role',
        entityId: role.id,
        outcome: 'success',
        reason: reason.trim(),
        metadata: { organizationId, roleKey: role.key },
      });
      return { roleId, deactivated: true };
    });
  }

  async listMembers(actorUserId: string, organizationId: string) {
    await this.assertPermission(actorUserId, organizationId, 'organization.members.read');
    const memberships = await this.memberships.find({
      where: { organizationId },
      order: { createdAt: 'ASC' },
    });
    if (!memberships.length) return [];
    const users = await this.users.find({
      where: { id: In(memberships.map((membership) => membership.userId)) },
      select: { id: true, fullName: true, email: true, status: true },
    });
    const assignments = await this.membershipRoles.find({
      where: { membershipId: In(memberships.map((membership) => membership.id)), revokedAt: IsNull() },
    });
    const roles = assignments.length
      ? await this.roles.createQueryBuilder('role')
          .where('role.id IN (:...roleIds)', { roleIds: assignments.map((item) => item.roleId) })
          .andWhere('role.is_active = true')
          .andWhere('(role.organization_id IS NULL OR role.organization_id = :organizationId)', { organizationId })
          .getMany()
      : [];
    const appointments = await this.dataSource.getRepository(OrganizationGovernanceAppointment).find({
      where: {
        organizationId,
        userId: In(memberships.map((membership) => membership.userId)),
        appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
        status: OrganizationGovernanceAppointmentStatus.ACTIVE,
      },
    });
    const foundingOwnerIds = new Set(appointments.map((appointment) => appointment.userId));
    const userMap = new Map(users.map((user) => [user.id, user]));
    const roleMap = new Map(roles.map((role) => [role.id, role]));
    return memberships.map((membership) => ({
      id: membership.id,
      status: membership.status,
      joinedAt: membership.joinedAt,
      createdAt: membership.createdAt,
      user: userMap.get(membership.userId) ?? null,
      governancePosition: foundingOwnerIds.has(membership.userId) ? 'founding_owner' : null,
      roles: assignments.filter((assignment) => assignment.membershipId === membership.id)
        .map((assignment) => roleMap.get(assignment.roleId))
        .filter((role): role is OrganizationRole => Boolean(role))
        .map((role) => ({ key: role.key, name: role.name })),
    }));
  }

  async inviteMember(actorUserId: string, organizationId: string, input: InviteOrganizationMemberInput) {
    await this.assertPermission(actorUserId, organizationId, 'organization.members.manage');
    if (!input || typeof input.email !== 'string' || typeof input.roleKey !== 'string'
      || !/^[a-z][a-z0-9_]{1,79}$/.test(input.roleKey)
      || typeof input.reason !== 'string' || input.reason.trim().length < 5 || input.reason.trim().length > 1000) {
      throw new BadRequestException('Provide a valid user email, active organization role and invitation reason.');
    }
    if (LEGACY_NON_ASSIGNABLE_ORGANIZATION_ROLE_KEYS.has(input.roleKey)) {
      throw new BadRequestException('Legacy compatibility roles cannot be assigned to new members. Use one of the five operational roles or an approved custom role.');
    }
    const email = input.email.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('Enter a valid email address.');
    const user = await this.users.findOne({
      where: { email, status: UserStatus.ACTIVE, emailVerifiedAt: Not(IsNull()), deactivatedAt: IsNull() },
      select: { id: true, fullName: true, email: true, status: true, emailVerifiedAt: true, deactivatedAt: true },
    });
    if (!user) throw new NotFoundException('No active AssetPass account exists for this email. The person must have an active, email-verified AssetPass account before they can be invited.');
    const organization = await this.organizations.findOneBy({ id: organizationId, status: OrganizationStatus.ACTIVE });
    if (!organization) throw new NotFoundException('Active organization not found.');
    const role = await this.roles.findOne({ where: [
      { organizationId: IsNull(), key: input.roleKey, isActive: true },
      { organizationId, key: input.roleKey, isActive: true },
    ] });
    if (!role || (role.organizationId !== null && role.organizationId !== organizationId)) {
      throw new BadRequestException('The selected organization role is not available.');
    }
    return this.dataSource.transaction(async (manager) => {
      await this.assertPermission(actorUserId, organizationId, 'organization.members.manage', manager);
      await manager.query('SELECT id FROM organizations WHERE id = $1 FOR UPDATE', [organizationId]);
      if (input.roleKey === 'asset_manager') {
        const managerCount = await this.countActiveAssetManagers(organizationId, manager, true);
        if (managerCount >= 3) throw new ConflictException('An organization may have at most three active or pending Asset Manager appointments.');
      }
      const membershipRepo = manager.getRepository(OrganizationMembership);
      const membership = await membershipRepo.createQueryBuilder('membership')
        .setLock('pessimistic_write')
        .where('membership.organization_id = :organizationId', { organizationId })
        .andWhere('membership.user_id = :userId', { userId: user.id })
        .getOne();
      if (membership && membership.status !== OrganizationMembershipStatus.REMOVED) {
        throw new ConflictException('This user already has an organization membership or invitation.');
      }

      let savedMembership: OrganizationMembership;
      const previousStatus = membership?.status ?? null;
      if (membership) {
        savedMembership = await membershipRepo.save({
          ...membership,
          status: OrganizationMembershipStatus.PENDING,
          invitedByUserId: actorUserId,
          // Preserve the first joined_at value across re-invitation.
          joinedAt: membership.joinedAt,
        });
        await manager.getRepository(OrganizationMembershipRole).update(
          { membershipId: membership.id, revokedAt: IsNull() },
          {
            revokedAt: new Date(),
            revokedByUserId: actorUserId,
            revocationReason: 'Prior role assignments closed before membership re-invitation.',
          },
        );
      } else {
        savedMembership = await membershipRepo.save(membershipRepo.create({
          organizationId, userId: user.id, status: OrganizationMembershipStatus.PENDING,
          invitedByUserId: actorUserId, joinedAt: null,
        }));
      }

      const roleRepo = manager.getRepository(OrganizationRole);
      const currentRole = await roleRepo.findOneBy({ id: role.id, isActive: true });
      if (!currentRole || (currentRole.organizationId !== null && currentRole.organizationId !== organizationId)) {
        throw new ConflictException('The selected organization role is no longer available.');
      }
      await manager.getRepository(OrganizationMembershipRole).save(
        manager.getRepository(OrganizationMembershipRole).create({
          membershipId: savedMembership.id, roleId: currentRole.id, assignedByUserId: actorUserId,
        }),
      );
      await appendOrganizationMembershipEvent(manager, {
        membershipId: savedMembership.id,
        eventType: membership
          ? OrganizationMembershipEventType.MEMBERSHIP_REINVITED
          : OrganizationMembershipEventType.MEMBERSHIP_INVITED,
        previousStatus,
        newStatus: OrganizationMembershipStatus.PENDING,
        actorUserId,
        reason: input.reason.trim(),
        metadata: { organizationId, invitedUserId: user.id, roleKey: currentRole.key },
      });
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId, action: 'organization.member.invited', entityType: 'organization_membership',
        entityId: savedMembership.id, outcome: 'success', reason: input.reason.trim(),
        metadata: { organizationId, invitedUserId: user.id, roleKey: currentRole.key },
      });
      return { id: savedMembership.id, status: savedMembership.status, email: user.email, fullName: user.fullName, role: currentRole.name };
    });
  }

  async acceptInvitation(userId: string, organizationId: string, membershipId: string) {
    return this.dataSource.transaction(async (manager) => {
      const membershipRepo = manager.getRepository(OrganizationMembership);
      const membership = await membershipRepo.createQueryBuilder('membership')
        .setLock('pessimistic_write')
        .where('membership.id = :membershipId', { membershipId })
        .andWhere('membership.organization_id = :organizationId', { organizationId })
        .andWhere('membership.user_id = :userId', { userId })
        .getOne();
      if (!membership) throw new NotFoundException('Organization invitation not found.');
      if (membership.status !== OrganizationMembershipStatus.PENDING) throw new ConflictException('This invitation is no longer pending.');
      const organization = await manager.getRepository(Organization).findOneBy({ id: organizationId, status: OrganizationStatus.ACTIVE });
      if (!organization) throw new ConflictException('The organization is not currently active.');
      const previousStatus = membership.status;
      const isRejoin = membership.joinedAt !== null;
      membership.status = OrganizationMembershipStatus.ACTIVE;
      membership.joinedAt = membership.joinedAt ?? new Date();
      await membershipRepo.save(membership);
      await appendOrganizationMembershipEvent(manager, {
        membershipId: membership.id,
        eventType: isRejoin
          ? OrganizationMembershipEventType.MEMBERSHIP_REJOINED
          : OrganizationMembershipEventType.INVITATION_ACCEPTED,
        previousStatus,
        newStatus: OrganizationMembershipStatus.ACTIVE,
        actorUserId: userId,
        metadata: { organizationId },
      });
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId: userId, action: 'organization.invitation.accepted', entityType: 'organization_membership',
        entityId: membership.id, outcome: 'success', reason: null, metadata: { organizationId },
      });
      return { membershipId, organizationId, status: membership.status, joinedAt: membership.joinedAt };
    });
  }

  async changeMemberStatus(actorUserId: string, organizationId: string, membershipId: string, status: OrganizationMembershipStatus, reason: string) {
    if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 1000) {
      throw new BadRequestException('A membership status-change reason of 5 to 1000 characters is required.');
    }
    if (![OrganizationMembershipStatus.ACTIVE, OrganizationMembershipStatus.SUSPENDED, OrganizationMembershipStatus.REMOVED].includes(status)) {
      throw new BadRequestException('Only reactivation, suspension or removal is supported from member management.');
    }
    return this.dataSource.transaction(async (manager) => {
      await this.assertPermission(actorUserId, organizationId, 'organization.members.manage', manager);
      await manager.query('SELECT id FROM organizations WHERE id = $1 FOR UPDATE', [organizationId]);
      const membershipRepo = manager.getRepository(OrganizationMembership);
      const membership = await membershipRepo.createQueryBuilder('membership')
        .setLock('pessimistic_write')
        .where('membership.id = :membershipId', { membershipId })
        .andWhere('membership.organization_id = :organizationId', { organizationId })
        .getOne();
      if (!membership) throw new NotFoundException('Organization member not found.');
      if (membership.userId === actorUserId) throw new BadRequestException('You cannot suspend or remove your own membership.');
      if (status !== OrganizationMembershipStatus.ACTIVE) {
        const foundingOwnerAppointment = await manager.getRepository(OrganizationGovernanceAppointment).findOneBy({
          organizationId,
          userId: membership.userId,
          appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
          status: OrganizationGovernanceAppointmentStatus.ACTIVE,
        });
        if (foundingOwnerAppointment) {
          throw new ConflictException('The Founding Owner must complete the protected governance succession or recovery process before membership suspension or removal.');
        }
      }
      if (membership.status === OrganizationMembershipStatus.REMOVED || membership.status === OrganizationMembershipStatus.REJECTED) {
        throw new ConflictException('This membership is no longer eligible for status changes.');
      }
      if (membership.status === status) {
        throw new ConflictException('The membership already has the requested status.');
      }
      if (status === OrganizationMembershipStatus.ACTIVE && membership.status !== OrganizationMembershipStatus.SUSPENDED) {
        throw new ConflictException('Only a suspended membership can be reactivated.');
      }
      if (status === OrganizationMembershipStatus.SUSPENDED && membership.status !== OrganizationMembershipStatus.ACTIVE) {
        throw new ConflictException('Only an active membership can be suspended.');
      }
      if (status === OrganizationMembershipStatus.REMOVED &&
          ![OrganizationMembershipStatus.ACTIVE, OrganizationMembershipStatus.SUSPENDED].includes(membership.status)) {
        throw new ConflictException('Only an active or suspended membership can be removed.');
      }
      if (status === OrganizationMembershipStatus.ACTIVE) {
        const activeOrganization = await manager.getRepository(Organization).findOneBy({
          id: organizationId,
          status: OrganizationStatus.ACTIVE,
        });
        if (!activeOrganization) throw new ConflictException('The organization must be active before membership reactivation.');
      }

      const assignmentRepo = manager.getRepository(OrganizationMembershipRole);
      const activeAssignments = await assignmentRepo.find({
        where: { membershipId, revokedAt: IsNull() },
      });
      const assignedRoles = activeAssignments.length
        ? await manager.getRepository(OrganizationRole).createQueryBuilder('role')
            .where('role.id IN (:...roleIds)', { roleIds: activeAssignments.map((item) => item.roleId) })
            .andWhere('role.is_active = true')
            .andWhere('(role.organization_id IS NULL OR role.organization_id = :organizationId)', { organizationId })
            .getMany()
        : [];
      const isAssetManager = assignedRoles.some((role) => role.key === 'asset_manager');
      if (isAssetManager && membership.status === OrganizationMembershipStatus.ACTIVE && status !== OrganizationMembershipStatus.ACTIVE) {
        const managerCount = await this.countActiveAssetManagers(organizationId, manager);
        if (managerCount <= 1) throw new ConflictException('The organization must retain at least one active Asset Manager.');
      }
      if (isAssetManager && membership.status === OrganizationMembershipStatus.SUSPENDED && status === OrganizationMembershipStatus.ACTIVE) {
        const managerCount = await this.countActiveAssetManagers(organizationId, manager, true);
        if (managerCount >= 3) throw new ConflictException('An organization may have at most three active Asset Managers.');
      }

      const previousStatus = membership.status;
      membership.status = status;
      await membershipRepo.save(membership);
      if (status === OrganizationMembershipStatus.REMOVED) {
        await assignmentRepo.update(
          { membershipId, revokedAt: IsNull() },
          {
            revokedAt: new Date(),
            revokedByUserId: actorUserId,
            revocationReason: reason.trim(),
          },
        );
      }
      const eventType = status === OrganizationMembershipStatus.SUSPENDED
        ? OrganizationMembershipEventType.MEMBERSHIP_SUSPENDED
        : status === OrganizationMembershipStatus.REMOVED
          ? OrganizationMembershipEventType.MEMBERSHIP_REMOVED
          : OrganizationMembershipEventType.MEMBERSHIP_REACTIVATED;
      await appendOrganizationMembershipEvent(manager, {
        membershipId,
        eventType,
        previousStatus,
        newStatus: status,
        actorUserId,
        reason: reason.trim(),
        metadata: { organizationId, targetUserId: membership.userId },
      });
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: status === OrganizationMembershipStatus.SUSPENDED ? 'organization.member.suspended' : status === OrganizationMembershipStatus.REMOVED ? 'organization.member.removed' : 'organization.member.reactivated',
        entityType: 'organization_membership', entityId: membership.id, outcome: 'success', reason: reason.trim(),
        metadata: { organizationId, targetUserId: membership.userId, previousStatus, newStatus: status },
      });
      return { membershipId, status };
    });
  }

  async changeMemberRole(actorUserId: string, organizationId: string, membershipId: string, roleKey: string, reason: string) {
    if (typeof roleKey !== 'string' || !/^[a-z][a-z0-9_]{1,79}$/.test(roleKey)) {
      throw new BadRequestException('The selected organization role key is invalid.');
    }
    if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 1000) {
      throw new BadRequestException('A role-change reason of 5 to 1000 characters is required.');
    }
    if (LEGACY_NON_ASSIGNABLE_ORGANIZATION_ROLE_KEYS.has(roleKey)) {
      throw new BadRequestException('Legacy compatibility roles cannot be assigned. Use one of the five operational roles or an approved custom role.');
    }
    return this.dataSource.transaction(async (manager) => {
      await this.assertPermission(actorUserId, organizationId, 'organization.roles.manage', manager);
      await manager.query('SELECT id FROM organizations WHERE id = $1 FOR UPDATE', [organizationId]);
      const membership = await manager.getRepository(OrganizationMembership).createQueryBuilder('membership')
        .setLock('pessimistic_write')
        .where('membership.id = :membershipId', { membershipId })
        .andWhere('membership.organization_id = :organizationId', { organizationId })
        .andWhere('membership.status = :status', { status: OrganizationMembershipStatus.ACTIVE })
        .getOne();
      if (!membership) throw new NotFoundException('Active organization member not found.');
      if (membership.userId === actorUserId) {
        throw new BadRequestException('You cannot change your own organization role.');
      }
      const assignmentRepo = manager.getRepository(OrganizationMembershipRole);
      const currentAssignments = await assignmentRepo.find({
        where: { membershipId, revokedAt: IsNull() },
      });
      const currentRoles = currentAssignments.length
        ? await manager.getRepository(OrganizationRole).createQueryBuilder('role')
            .where('role.id IN (:...roleIds)', { roleIds: currentAssignments.map((item) => item.roleId) })
            .andWhere('(role.organization_id IS NULL OR role.organization_id = :organizationId)', { organizationId })
            .getMany()
        : [];
      const role = await manager.getRepository(OrganizationRole).findOne({ where: [
        { organizationId: IsNull(), key: roleKey, isActive: true },
        { organizationId, key: roleKey, isActive: true },
      ] });
      if (!role || (role.organizationId !== null && role.organizationId !== organizationId)) {
        throw new BadRequestException('The selected organization role is not available.');
      }
      const currentlyAssetManager = currentRoles.some((item) => item.key === 'asset_manager' && item.isActive);
      if (role.key === 'asset_manager' && !currentlyAssetManager) {
        const managerCount = await this.countActiveAssetManagers(organizationId, manager, true);
        if (managerCount >= 3) throw new ConflictException('An organization may have at most three active Asset Managers.');
      }
      if (currentlyAssetManager && role.key !== 'asset_manager') {
        const managerCount = await this.countActiveAssetManagers(organizationId, manager);
        if (managerCount <= 1) throw new ConflictException('The organization must retain at least one active Asset Manager.');
      }
      if (currentAssignments.length === 1 && currentAssignments[0].roleId === role.id) {
        return { membershipId, role: { key: role.key, name: role.name } };
      }
      await assignmentRepo.update(
        { membershipId, revokedAt: IsNull() },
        {
          revokedAt: new Date(),
          revokedByUserId: actorUserId,
          revocationReason: 'Role replaced by an authorized organization administrator.',
        },
      );
      await assignmentRepo.save(
        assignmentRepo.create({ membershipId, roleId: role.id, assignedByUserId: actorUserId }),
      );
      await appendOrganizationMembershipEvent(manager, {
        membershipId,
        eventType: OrganizationMembershipEventType.MEMBERSHIP_ROLE_CHANGED,
        previousStatus: OrganizationMembershipStatus.ACTIVE,
        newStatus: OrganizationMembershipStatus.ACTIVE,
        actorUserId,
        reason: reason.trim(),
        metadata: {
          organizationId,
          targetUserId: membership.userId,
          previousRoleKeys: currentRoles.map((item) => item.key),
          newRoleKey: role.key,
        },
      });
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId, action: 'organization.member.role.changed', entityType: 'organization_membership',
        entityId: membershipId, outcome: 'success', reason: reason.trim(),
        metadata: { organizationId, targetUserId: membership.userId, roleKey },
      });
      return { membershipId, role: { key: role.key, name: role.name } };
    });
  }

  async listDepartments(actorUserId: string, organizationId: string) {
    await this.assertPermission(actorUserId, organizationId, 'organization.departments.read');
    const assetManager = await this.isActiveAssetManager(this.dataSource.manager, actorUserId, organizationId);
    const repository = this.dataSource.getRepository(OrganizationDepartment);
    if (assetManager) {
      return repository.find({
        where: { organizationId },
        order: { name: 'ASC' },
      });
    }
    const membership = await this.memberships.findOneBy({
      organizationId,
      userId: actorUserId,
      status: OrganizationMembershipStatus.ACTIVE,
    });
    if (!membership) throw new ForbiddenException('An active organization membership is required.');
    const assignments = await this.dataSource.getRepository(OrganizationMembershipDepartment).find({
      where: { organizationId, membershipId: membership.id, revokedAt: IsNull() },
    });
    if (!assignments.length) return [];
    return repository.find({
      where: { organizationId, id: In(assignments.map((item) => item.departmentId)), status: OrganizationDepartmentStatus.ACTIVE },
      order: { name: 'ASC' },
    });
  }

  async createDepartment(
    actorUserId: string,
    organizationId: string,
    input: { code?: unknown; name?: unknown; description?: unknown; parentDepartmentId?: unknown },
  ) {
    if (!input || typeof input.code !== 'string' || typeof input.name !== 'string') {
      throw new BadRequestException('A department code and name are required.');
    }
    const code = input.code.trim().toUpperCase();
    const name = input.name.trim();
    if (!/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(code) || name.length < 2 || name.length > 120) {
      throw new BadRequestException('Use a department code of 2 to 40 letters, numbers, hyphens or underscores and a name of 2 to 120 characters.');
    }
    const description = typeof input.description === 'string' ? input.description.trim().slice(0, 2000) || null : null;
    const parentDepartmentId = typeof input.parentDepartmentId === 'string' && input.parentDepartmentId.trim()
      ? input.parentDepartmentId.trim()
      : null;
    return this.dataSource.transaction(async (manager) => {
      await this.assertPermission(actorUserId, organizationId, 'organization.departments.manage', manager);
      await manager.query('SELECT id FROM organizations WHERE id = $1 AND status = $2 FOR UPDATE', [
        organizationId, OrganizationStatus.ACTIVE,
      ]);
      if (parentDepartmentId) {
        const parent = await manager.getRepository(OrganizationDepartment).findOneBy({
          id: parentDepartmentId,
          organizationId,
          status: OrganizationDepartmentStatus.ACTIVE,
        });
        if (!parent) throw new BadRequestException('The parent department must be active in this organization.');
      }
      const departmentRepo = manager.getRepository(OrganizationDepartment);
      const duplicate = await departmentRepo.findOneBy({ organizationId, code });
      if (duplicate) throw new ConflictException('A department with this code already exists in the organization.');
      const department = await departmentRepo.save(departmentRepo.create({
        organizationId,
        parentDepartmentId,
        code,
        name,
        description,
        status: OrganizationDepartmentStatus.ACTIVE,
        createdByUserId: actorUserId,
      }));
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: 'organization.department.created',
        entityType: 'organization_department',
        entityId: department.id,
        outcome: 'success',
        reason: null,
        metadata: { organizationId, code, parentDepartmentId },
      });
      return department;
    });
  }

  async assignMemberToDepartment(
    actorUserId: string,
    organizationId: string,
    departmentId: string,
    membershipId: string,
    reason: string,
  ) {
    if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 1000) {
      throw new BadRequestException('A department assignment reason of 5 to 1000 characters is required.');
    }
    return this.dataSource.transaction(async (manager) => {
      await this.assertPermission(actorUserId, organizationId, 'organization.departments.assign', manager);
      await manager.query('SELECT id FROM organizations WHERE id = $1 AND status = $2 FOR UPDATE', [
        organizationId, OrganizationStatus.ACTIVE,
      ]);
      const department = await manager.getRepository(OrganizationDepartment).findOneBy({
        id: departmentId, organizationId, status: OrganizationDepartmentStatus.ACTIVE,
      });
      if (!department) throw new NotFoundException('Active department not found in this organization.');
      const membership = await manager.getRepository(OrganizationMembership).findOneBy({
        id: membershipId, organizationId, status: OrganizationMembershipStatus.ACTIVE,
      });
      if (!membership) throw new NotFoundException('Active organization membership not found.');
      const assignmentRepo = manager.getRepository(OrganizationMembershipDepartment);
      const existing = await assignmentRepo.findOneBy({
        organizationId, membershipId, departmentId, revokedAt: IsNull(),
      });
      if (existing) throw new ConflictException('This member is already assigned to the department.');
      const assignment = await assignmentRepo.save(assignmentRepo.create({
        organizationId, membershipId, departmentId, assignedByUserId: actorUserId,
        revokedAt: null, revokedByUserId: null, reason: reason.trim(),
      }));
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: 'organization.department.member.assigned',
        entityType: 'organization_membership_department',
        entityId: assignment.id,
        outcome: 'success',
        reason: reason.trim(),
        metadata: { organizationId, departmentId, membershipId, targetUserId: membership.userId },
      });
      return assignment;
    });
  }

  async revokeMemberFromDepartment(
    actorUserId: string,
    organizationId: string,
    departmentId: string,
    membershipId: string,
    reason: string,
  ) {
    if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 1000) {
      throw new BadRequestException('A department revocation reason of 5 to 1000 characters is required.');
    }
    return this.dataSource.transaction(async (manager) => {
      await this.assertPermission(actorUserId, organizationId, 'organization.departments.assign', manager);
      await manager.query('SELECT id FROM organizations WHERE id = $1 AND status = $2 FOR UPDATE', [
        organizationId, OrganizationStatus.ACTIVE,
      ]);
      const assignmentRepo = manager.getRepository(OrganizationMembershipDepartment);
      const assignment = await assignmentRepo.findOne({
        where: { organizationId, departmentId, membershipId, revokedAt: IsNull() },
        lock: { mode: 'pessimistic_write' },
      });
      if (!assignment) throw new NotFoundException('Active department assignment not found.');
      assignment.revokedAt = new Date();
      assignment.revokedByUserId = actorUserId;
      assignment.reason = reason.trim();
      await assignmentRepo.save(assignment);
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: 'organization.department.member.assignment_revoked',
        entityType: 'organization_membership_department',
        entityId: assignment.id,
        outcome: 'success',
        reason: reason.trim(),
        metadata: { organizationId, departmentId, membershipId },
      });
      return { id: assignment.id, revoked: true };
    });
  }

  async listDepartmentMembers(actorUserId: string, organizationId: string, departmentId: string) {
    await this.assertPermission(actorUserId, organizationId, 'organization.departments.read');
    await this.assertDepartmentScope(actorUserId, organizationId, departmentId);
    const assignments = await this.dataSource.getRepository(OrganizationMembershipDepartment).find({
      where: { organizationId, departmentId, revokedAt: IsNull() },
    });
    if (!assignments.length) return [];
    const memberships = await this.memberships.find({
      where: { id: In(assignments.map((item) => item.membershipId)), organizationId, status: OrganizationMembershipStatus.ACTIVE },
    });
    if (!memberships.length) return [];
    const users = await this.users.find({
      where: { id: In(memberships.map((item) => item.userId)) },
      select: { id: true, fullName: true, email: true },
    });
    const userMap = new Map(users.map((user) => [user.id, user]));
    return memberships.map((membership) => ({
      membershipId: membership.id,
      user: userMap.get(membership.userId) ?? null,
      assignedAt: assignments.find((item) => item.membershipId === membership.id)?.assignedAt ?? null,
    }));
  }

  private async assertDepartmentScope(actorUserId: string, organizationId: string, departmentId: string) {
    const department = await this.dataSource.getRepository(OrganizationDepartment).findOneBy({
      id: departmentId,
      organizationId,
      status: OrganizationDepartmentStatus.ACTIVE,
    });
    if (!department) throw new NotFoundException('Active department not found in this organization.');

    if (await this.isActiveAssetManager(this.dataSource.manager, actorUserId, organizationId)) return;
    const membership = await this.memberships.findOneBy({
      organizationId, userId: actorUserId, status: OrganizationMembershipStatus.ACTIVE,
    });
    if (!membership) throw new ForbiddenException('An active organization membership is required.');
    const assignment = await this.dataSource.getRepository(OrganizationMembershipDepartment).findOneBy({
      organizationId, membershipId: membership.id, departmentId, revokedAt: IsNull(),
    });
    if (!assignment) throw new ForbiddenException('You are not assigned to this department.');
  }

  async getMyFoundingOwnerSuccession(actorUserId: string, organizationId: string) {
    const membership = await this.memberships.findOneBy({
      organizationId, userId: actorUserId, status: OrganizationMembershipStatus.ACTIVE,
    });
    if (!membership) throw new ForbiddenException('An active organization membership is required.');
    return this.dataSource.getRepository(OrganizationGovernanceSuccession).find({
      where: {
        organizationId,
        proposedSuccessorUserId: actorUserId,
        status: OrganizationGovernanceSuccessionStatus.PENDING_ACCEPTANCE,
      },
      order: { initiatedAt: 'DESC' },
    });
  }

  async getFoundingOwnerSuccession(actorUserId: string, organizationId: string) {
    const organization = await this.organizations.findOneBy({ id: organizationId, status: OrganizationStatus.ACTIVE });
    if (!organization) throw new NotFoundException('Active organization workspace not found.');
    const [foundingOwner, assetManager] = await Promise.all([
      this.dataSource.getRepository(OrganizationGovernanceAppointment).findOneBy({
        organizationId,
        userId: actorUserId,
        appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
        status: OrganizationGovernanceAppointmentStatus.ACTIVE,
      }),
      this.isActiveAssetManager(this.dataSource.manager, actorUserId, organizationId),
    ]);
    if (!foundingOwner && !assetManager) {
      throw new ForbiddenException('Only the current Founding Owner or an active Asset Manager may view succession requests.');
    }
    const currentAppointment = await this.dataSource.getRepository(OrganizationGovernanceAppointment).findOneBy({
      organizationId,
      appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
      status: OrganizationGovernanceAppointmentStatus.ACTIVE,
    });
    const history = await this.dataSource.getRepository(OrganizationGovernanceSuccession).find({
      where: { organizationId },
      order: { initiatedAt: 'DESC' },
    });
    return { currentAppointment, history };
  }

  async initiateFoundingOwnerSuccession(
    actorUserId: string,
    organizationId: string,
    proposedSuccessorUserId: string,
    reason: string,
  ) {
    if (typeof proposedSuccessorUserId !== 'string' || !proposedSuccessorUserId.trim()
      || typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 2000) {
      throw new BadRequestException('A successor account and a reason of 5 to 2000 characters are required.');
    }
    if (proposedSuccessorUserId === actorUserId) {
      throw new BadRequestException('The current Founding Owner cannot nominate themselves as successor.');
    }
    return this.dataSource.transaction(async (manager) => {
      const locked = await manager.query(
        'SELECT id FROM organizations WHERE id = $1 AND status = $2 FOR UPDATE',
        [organizationId, OrganizationStatus.ACTIVE],
      );
      if (!locked.length) throw new NotFoundException('Active organization not found.');
      const appointmentRepo = manager.getRepository(OrganizationGovernanceAppointment);
      const current = await appointmentRepo.findOne({
        where: {
          organizationId,
          appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
          status: OrganizationGovernanceAppointmentStatus.ACTIVE,
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (!current || current.userId !== actorUserId) {
        throw new ForbiddenException('Only the current Founding Owner can initiate routine succession.');
      }
      const successor = await manager.getRepository(User).findOne({
        where: {
          id: proposedSuccessorUserId,
          status: UserStatus.ACTIVE,
          emailVerifiedAt: Not(IsNull()),
          deactivatedAt: IsNull(),
        },
        select: { id: true, status: true, emailVerifiedAt: true, deactivatedAt: true },
      });
      if (!successor) throw new NotFoundException('The proposed successor must have an active, email-verified AssetPass account.');
      const successorMembership = await manager.getRepository(OrganizationMembership).findOneBy({
        organizationId,
        userId: proposedSuccessorUserId,
        status: OrganizationMembershipStatus.ACTIVE,
      });
      if (!successorMembership) {
        throw new ConflictException('The proposed successor must first hold active membership in this organization.');
      }
      const pending = await manager.getRepository(OrganizationGovernanceSuccession).findOne({
        where: [
          { organizationId, status: OrganizationGovernanceSuccessionStatus.PENDING_APPROVAL },
          { organizationId, status: OrganizationGovernanceSuccessionStatus.PENDING_ACCEPTANCE },
          { organizationId, status: OrganizationGovernanceSuccessionStatus.PENDING_FORMAL_GOVERNANCE },
        ],
      });
      if (pending) throw new ConflictException('An organization governance succession is already pending.');
      const successionRepo = manager.getRepository(OrganizationGovernanceSuccession);
      const succession = await successionRepo.save(successionRepo.create({
        organizationId,
        successionType: 'routine',
        status: OrganizationGovernanceSuccessionStatus.PENDING_APPROVAL,
        initiatedByUserId: actorUserId,
        outgoingOwnerUserId: actorUserId,
        proposedSuccessorUserId,
        approvedByUserId: null,
        governanceApprovalReference: null,
        reason: reason.trim(),
        approvedAt: null,
        acceptedAt: null,
        completedAt: null,
        rejectedAt: null,
        rejectionReason: null,
        cancelledAt: null,
        cancellationReason: null,
      }));
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: 'organization.founding_owner.succession.initiated',
        entityType: 'organization_governance_succession',
        entityId: succession.id,
        outcome: 'success',
        reason: reason.trim(),
        metadata: { organizationId, outgoingOwnerUserId: actorUserId, proposedSuccessorUserId },
      });
      return succession;
    });
  }

  async approveFoundingOwnerSuccession(
    actorUserId: string,
    organizationId: string,
    successionId: string,
    reason: string,
  ) {
    if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 2000) {
      throw new BadRequestException('An independent approval reason of 5 to 2000 characters is required.');
    }
    return this.dataSource.transaction(async (manager) => {
      const locked = await manager.query(
        'SELECT id FROM organizations WHERE id = $1 AND status = $2 FOR UPDATE',
        [organizationId, OrganizationStatus.ACTIVE],
      );
      if (!locked.length) throw new NotFoundException('Active organization not found.');
      const successionRepo = manager.getRepository(OrganizationGovernanceSuccession);
      const succession = await successionRepo.findOne({
        where: { id: successionId, organizationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!succession) throw new NotFoundException('Organization succession request not found.');
      if (succession.status !== OrganizationGovernanceSuccessionStatus.PENDING_APPROVAL
        || succession.successionType !== 'routine') {
        throw new ConflictException('This succession request is not awaiting routine independent approval.');
      }
      if ([succession.initiatedByUserId, succession.outgoingOwnerUserId, succession.proposedSuccessorUserId].includes(actorUserId)) {
        throw new ForbiddenException('The outgoing owner, requester and proposed successor cannot independently approve this succession.');
      }
      if (!await this.isActiveAssetManager(manager, actorUserId, organizationId)) {
        throw new ForbiddenException('Routine Founding Owner succession requires an independent active Asset Manager.');
      }
      const current = await manager.getRepository(OrganizationGovernanceAppointment).findOne({
        where: {
          organizationId,
          userId: succession.outgoingOwnerUserId,
          appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
          status: OrganizationGovernanceAppointmentStatus.ACTIVE,
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (!current) throw new ConflictException('The outgoing Founding Owner appointment is no longer current.');
      succession.status = OrganizationGovernanceSuccessionStatus.PENDING_ACCEPTANCE;
      succession.approvedByUserId = actorUserId;
      succession.approvedAt = new Date();
      await successionRepo.save(succession);
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: 'organization.founding_owner.succession.approved',
        entityType: 'organization_governance_succession',
        entityId: succession.id,
        outcome: 'success',
        reason: reason.trim(),
        metadata: { organizationId, proposedSuccessorUserId: succession.proposedSuccessorUserId },
      });
      return succession;
    });
  }

  async rejectFoundingOwnerSuccession(
    actorUserId: string,
    organizationId: string,
    successionId: string,
    reason: string,
  ) {
    if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 2000) {
      throw new BadRequestException('A rejection reason of 5 to 2000 characters is required.');
    }
    return this.dataSource.transaction(async (manager) => {
      await manager.query('SELECT id FROM organizations WHERE id = $1 AND status = $2 FOR UPDATE', [
        organizationId, OrganizationStatus.ACTIVE,
      ]);
      const successionRepo = manager.getRepository(OrganizationGovernanceSuccession);
      const succession = await successionRepo.findOne({
        where: { id: successionId, organizationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!succession) throw new NotFoundException('Organization succession request not found.');
      if (succession.status !== OrganizationGovernanceSuccessionStatus.PENDING_APPROVAL
        || succession.successionType !== 'routine') {
        throw new ConflictException('This succession request is not awaiting routine independent review.');
      }
      if ([succession.initiatedByUserId, succession.outgoingOwnerUserId, succession.proposedSuccessorUserId].includes(actorUserId)) {
        throw new ForbiddenException('The outgoing owner, requester and proposed successor cannot reject or approve their own succession.');
      }
      if (!await this.isActiveAssetManager(manager, actorUserId, organizationId)) {
        throw new ForbiddenException('Only an independent active Asset Manager may reject routine Founding Owner succession.');
      }
      succession.status = OrganizationGovernanceSuccessionStatus.REJECTED;
      succession.rejectedAt = new Date();
      succession.rejectionReason = reason.trim();
      await successionRepo.save(succession);
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: 'organization.founding_owner.succession.rejected',
        entityType: 'organization_governance_succession',
        entityId: succession.id,
        outcome: 'success',
        reason: reason.trim(),
        metadata: { organizationId, proposedSuccessorUserId: succession.proposedSuccessorUserId },
      });
      return succession;
    });
  }

  private async isActiveAssetManager(manager: EntityManager, userId: string, organizationId: string): Promise<boolean> {
    const rows = await manager.query(`
      SELECT 1
      FROM organization_memberships membership
      JOIN organization_membership_roles assignment
        ON assignment.membership_id = membership.id AND assignment.revoked_at IS NULL
      JOIN organization_roles role
        ON role.id = assignment.role_id AND role.is_active = true
       AND role.key = 'asset_manager'
       AND (role.organization_id IS NULL OR role.organization_id = membership.organization_id)
      WHERE membership.organization_id = $1
        AND membership.user_id = $2
        AND membership.status = 'active'
      LIMIT 1
    `, [organizationId, userId]);
    return rows.length > 0;
  }

  async acceptFoundingOwnerSuccession(
    actorUserId: string,
    organizationId: string,
    successionId: string,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const locked = await manager.query(
        'SELECT id FROM organizations WHERE id = $1 AND status = $2 FOR UPDATE',
        [organizationId, OrganizationStatus.ACTIVE],
      );
      if (!locked.length) throw new NotFoundException('Active organization not found.');
      const successionRepo = manager.getRepository(OrganizationGovernanceSuccession);
      const succession = await successionRepo.findOne({
        where: { id: successionId, organizationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!succession) throw new NotFoundException('Organization succession request not found.');
      if (succession.proposedSuccessorUserId !== actorUserId) {
        throw new ForbiddenException('Only the proposed successor can accept this appointment.');
      }
      if (succession.status !== OrganizationGovernanceSuccessionStatus.PENDING_ACCEPTANCE
        || succession.successionType !== 'routine'
        || !succession.approvedByUserId) {
        throw new ConflictException('This succession request has not received independent approval.');
      }
      const successor = await manager.getRepository(User).findOne({
        where: {
          id: actorUserId,
          status: UserStatus.ACTIVE,
          emailVerifiedAt: Not(IsNull()),
          deactivatedAt: IsNull(),
        },
        select: { id: true, status: true, emailVerifiedAt: true, deactivatedAt: true },
      });
      if (!successor) throw new ForbiddenException('The successor account must remain active and email-verified.');
      const membership = await manager.getRepository(OrganizationMembership).findOneBy({
        organizationId,
        userId: actorUserId,
        status: OrganizationMembershipStatus.ACTIVE,
      });
      if (!membership) throw new ForbiddenException('The successor must retain active organization membership.');
      const appointmentRepo = manager.getRepository(OrganizationGovernanceAppointment);
      const outgoing = await appointmentRepo.findOne({
        where: {
          organizationId,
          userId: succession.outgoingOwnerUserId,
          appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
          status: OrganizationGovernanceAppointmentStatus.ACTIVE,
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (!outgoing) throw new ConflictException('The current Founding Owner appointment changed before acceptance.');
      const now = new Date();
      outgoing.status = OrganizationGovernanceAppointmentStatus.SUPERSEDED;
      outgoing.revokedAt = now;
      outgoing.reason = `Superseded by approved succession ${succession.id}.`;
      await appointmentRepo.save(outgoing);
      const incoming = await appointmentRepo.save(appointmentRepo.create({
        organizationId,
        userId: actorUserId,
        appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
        status: OrganizationGovernanceAppointmentStatus.ACTIVE,
        appointedByUserId: succession.approvedByUserId,
        appointedAt: now,
        revokedAt: null,
        reason: `Accepted succession ${succession.id}: ${succession.reason}`,
      }));
      succession.status = OrganizationGovernanceSuccessionStatus.COMPLETED;
      succession.acceptedAt = now;
      succession.completedAt = now;
      await successionRepo.save(succession);
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: 'organization.founding_owner.succession.completed',
        entityType: 'organization_governance_succession',
        entityId: succession.id,
        outcome: 'success',
        reason: succession.reason,
        metadata: {
          organizationId,
          outgoingOwnerUserId: succession.outgoingOwnerUserId,
          incomingOwnerUserId: actorUserId,
          approvalActorUserId: succession.approvedByUserId,
          incomingAppointmentId: incoming.id,
        },
      });
      return { successionId: succession.id, status: succession.status, foundingOwnerUserId: actorUserId, appointmentId: incoming.id };
    });
  }

  async cancelFoundingOwnerSuccession(
    actorUserId: string,
    organizationId: string,
    successionId: string,
    reason: string,
  ) {
    if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 2000) {
      throw new BadRequestException('A cancellation reason of 5 to 2000 characters is required.');
    }
    return this.dataSource.transaction(async (manager) => {
      await manager.query('SELECT id FROM organizations WHERE id = $1 FOR UPDATE', [organizationId]);
      const successionRepo = manager.getRepository(OrganizationGovernanceSuccession);
      const succession = await successionRepo.findOne({
        where: { id: successionId, organizationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!succession) throw new NotFoundException('Organization succession request not found.');
      if (succession.initiatedByUserId !== actorUserId || succession.outgoingOwnerUserId !== actorUserId) {
        throw new ForbiddenException('Only the outgoing Founding Owner who initiated the request can cancel it.');
      }
      if (![OrganizationGovernanceSuccessionStatus.PENDING_APPROVAL, OrganizationGovernanceSuccessionStatus.PENDING_ACCEPTANCE].includes(succession.status)) {
        throw new ConflictException('This succession request can no longer be cancelled.');
      }
      succession.status = OrganizationGovernanceSuccessionStatus.CANCELLED;
      succession.cancelledAt = new Date();
      succession.cancellationReason = reason.trim();
      await successionRepo.save(succession);
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: 'organization.founding_owner.succession.cancelled',
        entityType: 'organization_governance_succession',
        entityId: succession.id,
        outcome: 'success',
        reason: reason.trim(),
        metadata: { organizationId },
      });
      return succession;
    });
  }

  private async countActiveAssetManagers(
    organizationId: string,
    manager?: EntityManager,
    includePending = false,
  ): Promise<number> {
    const membershipRepository = manager?.getRepository(OrganizationMembership) ?? this.memberships;
    const query = membershipRepository.createQueryBuilder('membership')
      .innerJoin(
        OrganizationMembershipRole,
        'assignment',
        'assignment.membership_id = membership.id AND assignment.revoked_at IS NULL',
      )
      .innerJoin(
        OrganizationRole,
        'role',
        'role.id = assignment.role_id AND role.is_active = true AND role.key = :roleKey AND (role.organization_id IS NULL OR role.organization_id = membership.organization_id)',
        { roleKey: 'asset_manager' },
      )
      .where('membership.organization_id = :organizationId', { organizationId });
    query.andWhere(
      includePending ? 'membership.status IN (:...statuses)' : 'membership.status = :activeStatus',
      includePending
        ? { statuses: [OrganizationMembershipStatus.ACTIVE, OrganizationMembershipStatus.PENDING] }
        : { activeStatus: OrganizationMembershipStatus.ACTIVE },
    );
    return query.getCount();
  }

  private async assertPermission(
    userId: string,
    organizationId: string,
    permissionKey: string,
    manager?: EntityManager,
  ) {
    const organizationRepository = manager?.getRepository(Organization) ?? this.organizations;
    const membershipRepository = manager?.getRepository(OrganizationMembership) ?? this.memberships;
    const organization = await organizationRepository.findOneBy({ id: organizationId, status: OrganizationStatus.ACTIVE });
    if (!organization) throw new NotFoundException('Active organization workspace not found.');
    const rows = await membershipRepository.createQueryBuilder('membership')
      .innerJoin(
        OrganizationMembershipRole,
        'assignment',
        'assignment.membership_id = membership.id AND assignment.revoked_at IS NULL',
      )
      .innerJoin(
        OrganizationRole,
        'role',
        'role.id = assignment.role_id AND role.is_active = true AND (role.organization_id IS NULL OR role.organization_id = membership.organization_id)',
      )
      .innerJoin(OrganizationRolePermission, 'rolePermission', 'rolePermission.role_id = role.id')
      .innerJoin(Permission, 'permission', 'permission.id = rolePermission.permission_id')
      .where('membership.organization_id = :organizationId', { organizationId })
      .andWhere('membership.user_id = :userId', { userId })
      .andWhere('membership.status = :status', { status: OrganizationMembershipStatus.ACTIVE })
      .andWhere('permission.key = :permissionKey', { permissionKey })
      .andWhere('permission.scope = :scope', { scope: 'organization' })
      .getCount();
    if (rows) return;

    const foundingOwnerPermissions = new Set([
      'organization.overview.read',
      'organization.members.read',
      'organization.members.manage',
      'organization.roles.read',
      'organization.roles.manage',
      'organization.governance.read',
      'organization.governance.manage',
      'organization.marketplace.participation.manage',
      'organization.marketplace.representatives.manage',
    ]);
    if (foundingOwnerPermissions.has(permissionKey)) {
      const activeMembership = await membershipRepository.findOneBy({
        organizationId,
        userId,
        status: OrganizationMembershipStatus.ACTIVE,
      });
      if (!activeMembership) {
        throw new ForbiddenException('An active organization membership is required for governance authority.');
      }
      const appointmentRepository = manager?.getRepository(OrganizationGovernanceAppointment)
        ?? this.dataSource.getRepository(OrganizationGovernanceAppointment);
      const appointment = await appointmentRepository.findOneBy({
        organizationId,
        userId,
        appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
        status: OrganizationGovernanceAppointmentStatus.ACTIVE,
      });
      if (appointment) return;
    }
    throw new ForbiddenException('You do not have permission to perform this organization action.');
  }


  async getOrganizationProfile(actorUserId: string, organizationId: string) {
    await this.assertPermission(actorUserId, organizationId, 'organization.profile.manage');
    const organization = await this.organizations.findOneBy({
      id: organizationId,
      status: OrganizationStatus.ACTIVE,
    });
    if (!organization) throw new NotFoundException('Active organization workspace not found.');
    return {
      id: organization.id,
      displayName: organization.displayName,
      category: organization.category,
      contactEmail: organization.contactEmail,
      contactPhone: organization.contactPhone,
      website: organization.website,
      description: organization.description,
      countryCode: organization.countryCode,
      county: organization.county,
      city: organization.city,
      physicalAddress: organization.physicalAddress,
      postalAddress: organization.postalAddress,
      postalCode: organization.postalCode,
      updatedAt: organization.updatedAt,
    };
  }

  async updateOrganizationProfile(
    actorUserId: string,
    organizationId: string,
    input: {
      displayName?: unknown; category?: unknown; contactEmail?: unknown;
      contactPhone?: unknown; website?: unknown; description?: unknown;
      countryCode?: unknown; countryName?: unknown; county?: unknown; city?: unknown;
      physicalAddress?: unknown; postalAddress?: unknown; postalCode?: unknown;
    },
  ) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new BadRequestException('A valid organization profile is required.');
    }
    const updates: Partial<Organization> = {};
    const optionalText = (key: keyof typeof input, max: number, label: string) => {
      if (input[key] === undefined) return undefined;
      if (typeof input[key] !== 'string') throw new BadRequestException(`Enter a valid ${label}.`);
      const value = (input[key] as string).trim().replace(/\s+/g, ' ');
      if (value.length > max) throw new BadRequestException(`${label} must not exceed ${max} characters.`);
      return value || null;
    };
    const displayName = optionalText('displayName', 200, 'organization name');
    if (displayName !== undefined) {
      if (!displayName) throw new BadRequestException('Organization name is required.');
      updates.displayName = displayName;
    }
    const category = optionalText('category', 80, 'organization category');
    if (category !== undefined) {
      if (!category) throw new BadRequestException('Organization category is required.');
      updates.category = category;
    }
    const contactEmail = optionalText('contactEmail', 320, 'contact email');
    if (contactEmail !== undefined) {
      if (!contactEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
        throw new BadRequestException('Enter a valid organization contact email.');
      }
      updates.contactEmail = contactEmail.toLowerCase();
    }
    const contactPhone = optionalText('contactPhone', 40, 'contact phone');
    if (contactPhone !== undefined) updates.contactPhone = contactPhone;
    const website = optionalText('website', 500, 'website');
    if (website !== undefined) {
      if (website && !/^https?:\/\//i.test(website)) throw new BadRequestException('Website must start with http:// or https://.');
      updates.website = website;
    }
    const description = optionalText('description', 5000, 'description');
    if (description !== undefined) updates.description = description;
    const physicalAddress = optionalText('physicalAddress', 2000, 'physical address');
    if (physicalAddress !== undefined) updates.physicalAddress = physicalAddress;
    const postalAddress = optionalText('postalAddress', 200, 'postal address');
    if (postalAddress !== undefined) updates.postalAddress = postalAddress;
    const postalCode = optionalText('postalCode', 30, 'postal code');
    if (postalCode !== undefined) updates.postalCode = postalCode;
    const locationProvided = ['countryCode', 'countryName', 'county', 'city']
      .some((key) => Object.prototype.hasOwnProperty.call(input, key));
    if (!Object.keys(updates).length && !locationProvided) {
      throw new BadRequestException('Provide at least one organization profile field to update.');
    }

    return this.dataSource.transaction(async (manager) => {
      await this.assertPermission(actorUserId, organizationId, 'organization.profile.manage', manager);
      const organization = await manager.getRepository(Organization).findOne({
        where: { id: organizationId, status: OrganizationStatus.ACTIVE },
        lock: { mode: 'pessimistic_write' },
      });
      if (!organization) throw new NotFoundException('Active organization workspace not found.');
      if (locationProvided) {
        const location = await this.locations.resolveSelection(manager, {
          countryCode: typeof input.countryCode === 'string' ? input.countryCode : organization.countryCode,
          countryName: typeof input.countryName === 'string' ? input.countryName : undefined,
          county: typeof input.county === 'string' ? input.county : organization.county ?? undefined,
          city: typeof input.city === 'string' ? input.city : organization.city ?? undefined,
        });
        updates.countryCode = location.countryCode;
        updates.regionId = location.regionId;
        updates.cityId = location.cityId;
        updates.county = location.county;
        updates.city = location.city;
      }
      Object.assign(organization, updates);
      const saved = await manager.getRepository(Organization).save(organization);
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: 'organization.profile.updated',
        entityType: 'organization',
        entityId: organizationId,
        outcome: 'success',
        reason: null,
        metadata: { changedFields: Object.keys(updates) },
      });
      return {
        id: saved.id,
        displayName: saved.displayName,
        category: saved.category,
        contactEmail: saved.contactEmail,
        contactPhone: saved.contactPhone,
        website: saved.website,
        description: saved.description,
        countryCode: saved.countryCode,
        county: saved.county,
        city: saved.city,
        physicalAddress: saved.physicalAddress,
        postalAddress: saved.postalAddress,
        postalCode: saved.postalCode,
        updatedAt: saved.updatedAt,
      };
    });
  }

  async getMembershipHistory(actorUserId: string, organizationId: string, membershipId: string) {
    await this.assertPermission(actorUserId, organizationId, 'organization.members.read');
    const membership = await this.memberships.findOneBy({ id: membershipId, organizationId });
    if (!membership) throw new NotFoundException('Organization membership not found.');

    const [events, assignments] = await Promise.all([
      this.dataSource.getRepository(OrganizationMembershipEvent).find({
        where: { membershipId },
        order: { eventSequence: 'ASC' },
      }),
      this.membershipRoles.find({
        where: { membershipId },
        order: { assignedAt: 'ASC' },
      }),
    ]);
    const roles = assignments.length
      ? await this.roles.createQueryBuilder('role')
          .where('role.id IN (:...roleIds)', { roleIds: assignments.map((assignment) => assignment.roleId) })
          .andWhere('(role.organization_id IS NULL OR role.organization_id = :organizationId)', { organizationId })
          .getMany()
      : [];
    const roleMap = new Map(roles.map((role) => [role.id, role]));

    return {
      membership: {
        id: membership.id,
        organizationId: membership.organizationId,
        userId: membership.userId,
        status: membership.status,
        firstJoinedAt: membership.joinedAt,
        createdAt: membership.createdAt,
      },
      events,
      roleAssignments: assignments.flatMap((assignment) => {
        const role = roleMap.get(assignment.roleId);
        if (!role) return [];
        return [{
          id: assignment.id,
          role: { id: role.id, key: role.key, name: role.name },
          assignedByUserId: assignment.assignedByUserId,
          assignedAt: assignment.assignedAt,
          revokedByUserId: assignment.revokedByUserId,
          revokedAt: assignment.revokedAt,
          revocationReason: assignment.revocationReason,
          isRevoked: assignment.revokedAt !== null,
          isEffective: membership.status === OrganizationMembershipStatus.ACTIVE
            && role.isActive
            && assignment.revokedAt === null,
        }];
      }),
    };
  }

  async list(status?: OrganizationStatus) {
    if (status && !Object.values(OrganizationStatus).includes(status)) throw new BadRequestException('Invalid organization status filter.');
    return this.organizations.find({ where: status ? { status } : {}, order: { createdAt: 'DESC' } });
  }


  async reconsiderRejectedAndApprove(id: string, actorUserId: string, reason: string) {
    if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 2000) {
      throw new BadRequestException('A reconsideration reason of 5 to 2000 characters is required.');
    }
    return this.dataSource.transaction(async (manager) => {
      const rows = await manager.query(
        'SELECT id, status FROM organizations WHERE id = $1 FOR UPDATE',
        [id],
      ) as Array<{ id: string; status: OrganizationStatus }>;
      if (!rows.length) throw new NotFoundException('Organization not found.');
      if (rows[0].status !== OrganizationStatus.REJECTED) {
        throw new ConflictException('Only a rejected organization registration can be reconsidered.');
      }
      const applicationRepo = manager.getRepository(OrganizationOnboardingApplication);
      const application = await applicationRepo.findOne({
        where: { organizationId: id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!application || application.status !== OrganizationOnboardingStatus.REJECTED || !application.emailVerifiedAt) {
        throw new ConflictException('A rejected, email-verified onboarding application is required for reconsideration.');
      }
      const membershipRepo = manager.getRepository(OrganizationMembership);
      const membership = await membershipRepo.findOne({
        where: { organizationId: id, status: OrganizationMembershipStatus.REJECTED },
        order: { createdAt: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!membership) throw new ConflictException('The rejected registration has no eligible original representative membership to restore.');
      const now = new Date();
      const previousMembershipStatus = membership.status;
      membership.status = OrganizationMembershipStatus.ACTIVE;
      membership.joinedAt = membership.joinedAt ?? now;
      await membershipRepo.save(membership);
      await appendOrganizationMembershipEvent(manager, {
        membershipId: membership.id,
        eventType: OrganizationMembershipEventType.MEMBERSHIP_ACTIVATED,
        previousStatus: previousMembershipStatus,
        newStatus: OrganizationMembershipStatus.ACTIVE,
        actorUserId,
        reason: reason.trim(),
        metadata: { source: 'global_administrator_reconsideration', previousOrganizationDecision: 'rejected' },
      });
      await applicationRepo.update(application.id, {
        status: OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW,
        claimTokenHash: null,
        claimTokenExpiresAt: null,
        claimTokenIssuedAt: null,
      });
      const appointmentRepo = manager.getRepository(OrganizationGovernanceAppointment);
      const currentFoundingOwner = await appointmentRepo.findOneBy({
        organizationId: id,
        appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
        status: OrganizationGovernanceAppointmentStatus.ACTIVE,
      });
      if (!currentFoundingOwner) {
        await appointmentRepo.save(appointmentRepo.create({
          organizationId: id,
          userId: membership.userId,
          appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
          status: OrganizationGovernanceAppointmentStatus.ACTIVE,
          appointedByUserId: actorUserId,
          reason: 'Founding Owner appointment following Global Administrator reconsideration.',
        }));
      } else if (currentFoundingOwner.userId !== membership.userId) {
        throw new ConflictException('An active Founding Owner appointment already exists for this organization.');
      }
      const organizationRepo = manager.getRepository(Organization);
      await organizationRepo.update(id, {
        status: OrganizationStatus.ACTIVE,
        reviewedByUserId: actorUserId,
        reviewedAt: now,
        decisionNote: reason.trim(),
      });
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: 'organization.registration.reconsidered_and_approved',
        entityType: 'organization',
        entityId: id,
        outcome: 'success',
        reason: reason.trim(),
        metadata: {
          previousStatus: OrganizationStatus.REJECTED,
          newStatus: OrganizationStatus.ACTIVE,
          onboardingApplicationId: application.id,
          representativeMembershipId: membership.id,
          originalRejectionPreserved: true,
        },
      });
      return organizationRepo.findOneByOrFail({ id });
    });
  }

  async review(id: string, actorUserId: string, status: OrganizationStatus, note?: string) {
    if (![OrganizationStatus.ACTIVE, OrganizationStatus.REJECTED, OrganizationStatus.SUSPENDED].includes(status)) throw new BadRequestException('Unsupported organization status transition.');
    if (status === OrganizationStatus.REJECTED && !note?.trim()) throw new BadRequestException('A reason is required when rejecting an organization.');
    return this.dataSource.transaction(async (manager) => {
      const rows = await manager.query('SELECT id, status FROM organizations WHERE id = $1 FOR UPDATE', [id]) as Array<{ id: string; status: OrganizationStatus }>;
      if (!rows.length) throw new NotFoundException('Organization not found.');
      const previousStatus = rows[0].status;
      if (previousStatus === OrganizationStatus.REJECTED) throw new ConflictException('A rejected registration cannot be changed.');
      if (previousStatus === OrganizationStatus.PENDING_REVIEW && status === OrganizationStatus.SUSPENDED) throw new BadRequestException('A pending registration must be approved or rejected first.');
      const orgRepo = manager.getRepository(Organization);
      await orgRepo.update(id, { status, reviewedByUserId: actorUserId, reviewedAt: new Date(), decisionNote: note?.trim() || null });
      const memberRepo = manager.getRepository(OrganizationMembership);
      if (status === OrganizationStatus.ACTIVE) {
        const membership = await memberRepo.createQueryBuilder('membership')
          .setLock('pessimistic_write')
          .where('membership.organization_id = :organizationId', { organizationId: id })
          .andWhere('membership.status = :status', { status: OrganizationMembershipStatus.PENDING })
          .orderBy('membership.created_at', 'ASC')
          .getOne();
        if (membership) {
          const previousMembershipStatus = membership.status;
          membership.status = OrganizationMembershipStatus.ACTIVE;
          membership.joinedAt = membership.joinedAt ?? new Date();
          await memberRepo.save(membership);
          await appendOrganizationMembershipEvent(manager, {
            membershipId: membership.id,
            eventType: OrganizationMembershipEventType.MEMBERSHIP_ACTIVATED,
            previousStatus: previousMembershipStatus,
            newStatus: OrganizationMembershipStatus.ACTIVE,
            actorUserId,
            reason: note?.trim() || null,
            metadata: { source: 'organization_review_approval' },
          });
          const appointmentRepo = manager.getRepository(OrganizationGovernanceAppointment);
          const existingFoundingOwner = await appointmentRepo.findOneBy({
            organizationId: id,
            appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
            status: OrganizationGovernanceAppointmentStatus.ACTIVE,
          });
          if (!existingFoundingOwner) {
            await appointmentRepo.save(appointmentRepo.create({
              organizationId: id,
              userId: membership.userId,
              appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
              status: OrganizationGovernanceAppointmentStatus.ACTIVE,
              appointedByUserId: actorUserId,
              reason: 'Initial Founding Owner appointment on organization approval.',
            }));
          } else if (existingFoundingOwner.userId !== membership.userId) {
            throw new ConflictException('An active Founding Owner appointment already exists for this organization.');
          }
        }
      } else if (status === OrganizationStatus.REJECTED) {
        const pendingMemberships = await memberRepo.find({
          where: { organizationId: id, status: OrganizationMembershipStatus.PENDING },
        });
        for (const membership of pendingMemberships) {
          membership.status = OrganizationMembershipStatus.REJECTED;
          await memberRepo.save(membership);
          await appendOrganizationMembershipEvent(manager, {
            membershipId: membership.id,
            eventType: OrganizationMembershipEventType.MEMBERSHIP_REJECTED,
            previousStatus: OrganizationMembershipStatus.PENDING,
            newStatus: OrganizationMembershipStatus.REJECTED,
            actorUserId,
            reason: note?.trim() || null,
            metadata: { source: 'organization_review_rejection' },
          });
        }
        await manager.getRepository(OrganizationOnboardingApplication).update(
          { organizationId: id },
          { status: OrganizationOnboardingStatus.REJECTED },
        );
        const onboardingApplication = await manager.getRepository(OrganizationOnboardingApplication).findOneBy({ organizationId: id });
        if (onboardingApplication) {
          await manager.getRepository(OrganizationOnboardingSession).update(
            { applicationId: onboardingApplication.id, revokedAt: IsNull() },
            { revokedAt: new Date() },
          );
        }
      }
      if (status === OrganizationStatus.SUSPENDED) {
        const onboardingApplication = await manager.getRepository(OrganizationOnboardingApplication).findOneBy({ organizationId: id });
        if (onboardingApplication) {
          await manager.getRepository(OrganizationOnboardingSession).update(
            { applicationId: onboardingApplication.id, revokedAt: IsNull() },
            { revokedAt: new Date() },
          );
        }
      }
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId, action: 'organization.status.changed', entityType: 'organization', entityId: id,
        outcome: 'success', reason: note?.trim() || null, metadata: { previousStatus, newStatus: status },
      });
      return orgRepo.findOneByOrFail({ id });
    });
  }

}
