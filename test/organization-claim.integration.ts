import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import dataSource from '../src/database/data-source';
import { OrganizationOnboardingService } from '../src/organizations/organization-onboarding.service';
import { OrganizationsService } from '../src/organizations/organizations.service';
import {
  OrganizationGovernanceSuccession,
  OrganizationGovernanceSuccessionStatus,
} from '../src/organizations/entities/organization-governance-succession.entity';
import { PlatformAuditLog } from '../src/audit/entities/platform-audit-log.entity';
import {
  OrganizationOnboardingApplication,
  OrganizationOnboardingStatus,
} from '../src/organizations/entities/organization-onboarding-application.entity';
import {
  OrganizationGovernanceAppointment,
  OrganizationGovernanceAppointmentStatus,
  OrganizationGovernanceAppointmentType,
} from '../src/organizations/entities/organization-governance-appointment.entity';
import { Organization, OrganizationStatus } from '../src/organizations/entities/organization.entity';
import { OrganizationMembership, OrganizationMembershipStatus } from '../src/organizations/entities/organization-membership.entity';
import { OrganizationMembershipRole } from '../src/access-control/entities/organization-membership-role.entity';
import { OrganizationRole } from '../src/access-control/entities/organization-role.entity';
import { User, UserApprovalStatus, UserStatus } from '../src/identity/entities/user.entity';
import { OrganizationOnboardingEvidence } from '../src/organizations/entities/organization-onboarding-evidence.entity';

const ids = {
  organizations: [randomUUID(), randomUUID()],
  claimantUsers: [randomUUID(), randomUUID()],
  existingOwnerUser: randomUUID(),
  applications: [randomUUID(), randomUUID()],
};

function hash(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function governanceService() {
  return new OrganizationsService(
    dataSource,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

function service() {
  return new OrganizationOnboardingService(
    dataSource,
    dataSource.getRepository(OrganizationOnboardingApplication),
    dataSource.getRepository(OrganizationOnboardingEvidence),
    {} as never,
    {} as never,
    {} as never,
  );
}

async function createUser(id: string, email: string) {
  await dataSource.getRepository(User).save({
    id,
    fullName: 'Organization Claim Integration User',
    email,
    passwordHash: 'integration-test-hash',
    status: UserStatus.ACTIVE,
    approvalStatus: UserApprovalStatus.APPROVED,
    emailVerifiedAt: new Date(),
    emailVerificationRequired: true,
    isFoundingAssetManager: false,
    deactivatedAt: null,
  });
}

async function createOrganization(id: string, createdByUserId: string, email: string) {
  await dataSource.getRepository(Organization).save({
    id,
    displayName: 'Claim Integration Organization',
    category: 'company',
    contactEmail: email,
    countryCode: 'KE',
    status: OrganizationStatus.ACTIVE,
    createdByUserId,
  });
}

async function createClaimApplication(
  id: string,
  organizationId: string,
  representativeEmail: string,
  token: string,
) {
  await dataSource.getRepository(OrganizationOnboardingApplication).save({
    id,
    representativeFirstName: 'Claim',
    representativeLastName: 'Representative',
    representativeEmail,
    representativePosition: 'Authorized Representative',
    registrationRelationship: 'legal_representative',
    authorityConfirmedAt: new Date(),
    privacyNoticeAcknowledgedAt: new Date(),
    privacyNoticeVersion: '2026-11-28.v1',
    organizationData: { displayName: 'Claim Integration Organization', category: 'company', countryCode: 'KE' },
    verificationTokenHash: hash('verification-token-' + id),
    verificationExpiresAt: new Date(Date.now() + 60 * 60_000),
    emailVerifiedAt: new Date(),
    countryCode: 'KE',
    sourceApplication: 'assetpass_app',
    organizationId,
    claimTokenHash: hash(token),
    claimTokenExpiresAt: new Date(Date.now() + 60 * 60_000),
    claimTokenIssuedAt: new Date(),
    status: OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW,
  });
}

async function run() {
  assert.equal(process.env.CI, 'true', 'This integration test must run only against a disposable CI database.');
  await dataSource.initialize();
  try {
    const claimantEmails = ids.claimantUsers.map((id) => `claim-${id}@assetpass.test`);
    const existingOwnerEmail = `existing-owner-${ids.existingOwnerUser}@assetpass.test`;
    for (let i = 0; i < ids.claimantUsers.length; i++) await createUser(ids.claimantUsers[i], claimantEmails[i]);
    await createUser(ids.existingOwnerUser, existingOwnerEmail);

    const appointments = dataSource.getRepository(OrganizationGovernanceAppointment);
    const memberships = dataSource.getRepository(OrganizationMembership);
    const membershipRoles = dataSource.getRepository(OrganizationMembershipRole);
    const applications = dataSource.getRepository(OrganizationOnboardingApplication);

    // Successful verified claim: the membership, operational Asset Manager role,
    // Founding Owner governance appointment and claimed application must commit together.
    await createOrganization(ids.organizations[0], ids.claimantUsers[0], claimantEmails[0]);
    const successToken = 'claim-success-' + randomUUID() + '-long-enough-token';
    await createClaimApplication(ids.applications[0], ids.organizations[0], claimantEmails[0], successToken);

    const success = await service().claimWithToken(ids.claimantUsers[0], successToken);
    assert.equal(success.organizationId, ids.organizations[0]);
    assert.equal(success.status, OrganizationMembershipStatus.ACTIVE);

    const successMembership = await memberships.findOneBy({
      organizationId: ids.organizations[0], userId: ids.claimantUsers[0],
    });
    assert.ok(successMembership);
    assert.equal(successMembership.status, OrganizationMembershipStatus.ACTIVE);
    const assignments = await membershipRoles.createQueryBuilder('assignment')
      .innerJoin(OrganizationRole, 'role', 'role.id = assignment.role_id')
      .where('assignment.membership_id = :membershipId', { membershipId: successMembership.id })
      .andWhere('assignment.revoked_at IS NULL')
      .andWhere('role.key = :key', { key: 'asset_manager' })
      .getMany();
    assert.equal(assignments.length, 1, 'The verified claimant must receive exactly one operational Asset Manager assignment.');
    const founder = await appointments.findOneBy({
      organizationId: ids.organizations[0],
      userId: ids.claimantUsers[0],
      appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
      status: OrganizationGovernanceAppointmentStatus.ACTIVE,
    });
    assert.ok(founder, 'The verified claimant must receive the separate Founding Owner governance appointment.');
    const claimedApplication = await applications.findOneBy({ id: ids.applications[0] });
    assert.equal(claimedApplication?.status, OrganizationOnboardingStatus.CLAIMED);
    assert.equal(claimedApplication?.claimTokenHash, null);
    console.log('PASS: verified organization claim atomically creates membership, Asset Manager assignment, Founding Owner appointment and claimed application.');

    // The Founding Owner governance appointment is separate from the
    // operational Asset Manager role. A routine transfer requires the current
    // holder, a different active Asset Manager reviewer and named-successor
    // acceptance; it must not grant Asset Manager to the incoming Founding Owner.
    const reviewerMembership = await memberships.save(memberships.create({
      organizationId: ids.organizations[0],
      userId: ids.claimantUsers[1],
      status: OrganizationMembershipStatus.ACTIVE,
      invitedByUserId: ids.claimantUsers[0],
      joinedAt: new Date(),
    }));
    const successorMembership = await memberships.save(memberships.create({
      organizationId: ids.organizations[0],
      userId: ids.existingOwnerUser,
      status: OrganizationMembershipStatus.ACTIVE,
      invitedByUserId: ids.claimantUsers[0],
      joinedAt: new Date(),
    }));
    const assetManagerRole = await dataSource.getRepository(OrganizationRole).findOneBy({
      key: 'asset_manager',
      isActive: true,
    });
    assert.ok(assetManagerRole, 'The system Asset Manager role must be seeded.');
    await membershipRoles.save(membershipRoles.create({
      membershipId: reviewerMembership.id,
      roleId: assetManagerRole.id,
      assignedByUserId: ids.claimantUsers[0],
      revokedAt: null,
      revokedByUserId: null,
      revocationReason: null,
    }));

    const governance = governanceService();
    await assert.rejects(
      governance.initiateFoundingOwnerSuccession(
        ids.claimantUsers[1],
        ids.organizations[0],
        ids.existingOwnerUser,
        'Unauthorized non-holder request.',
      ),
      /Only the current Founding Owner can initiate routine succession/i,
    );
    const succession = await governance.initiateFoundingOwnerSuccession(
      ids.claimantUsers[0],
      ids.organizations[0],
      ids.existingOwnerUser,
      'Planned and approved Founding Owner transition.',
    );
    assert.equal(succession.status, OrganizationGovernanceSuccessionStatus.PENDING_APPROVAL);
    assert.equal(
      await appointments.countBy({
        organizationId: ids.organizations[0],
        status: OrganizationGovernanceAppointmentStatus.ACTIVE,
      }),
      1,
      'Initiation must not replace the active Founding Owner.',
    );
    await assert.rejects(
      governance.approveFoundingOwnerSuccession(
        ids.claimantUsers[0],
        ids.organizations[0],
        succession.id,
        'Outgoing holder cannot approve.',
      ),
      /cannot independently approve/i,
    );
    await assert.rejects(
      governance.approveFoundingOwnerSuccession(
        ids.existingOwnerUser,
        ids.organizations[0],
        succession.id,
        'Proposed successor cannot approve.',
      ),
      /cannot independently approve/i,
    );
    const approved = await governance.approveFoundingOwnerSuccession(
      ids.claimantUsers[1],
      ids.organizations[0],
      succession.id,
      'Independent Asset Manager review completed.',
    );
    assert.equal(approved.status, OrganizationGovernanceSuccessionStatus.PENDING_ACCEPTANCE);
    await assert.rejects(
      governance.acceptFoundingOwnerSuccession(
        ids.claimantUsers[1],
        ids.organizations[0],
        succession.id,
      ),
      /Only the proposed successor can accept/i,
    );
    const accepted = await governance.acceptFoundingOwnerSuccession(
      ids.existingOwnerUser,
      ids.organizations[0],
      succession.id,
    );
    assert.equal(accepted.status, OrganizationGovernanceSuccessionStatus.COMPLETED);
    assert.equal(accepted.foundingOwnerUserId, ids.existingOwnerUser);

    const [outgoingAppointment, incomingAppointment, completedSuccession, activeFounders] = await Promise.all([
      appointments.findOneBy({
        organizationId: ids.organizations[0],
        userId: ids.claimantUsers[0],
        appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
      }),
      appointments.findOneBy({
        organizationId: ids.organizations[0],
        userId: ids.existingOwnerUser,
        appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
        status: OrganizationGovernanceAppointmentStatus.ACTIVE,
      }),
      dataSource.getRepository(OrganizationGovernanceSuccession).findOneByOrFail({ id: succession.id }),
      appointments.countBy({
        organizationId: ids.organizations[0],
        appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
        status: OrganizationGovernanceAppointmentStatus.ACTIVE,
      }),
    ]);
    assert.equal(outgoingAppointment?.status, OrganizationGovernanceAppointmentStatus.SUPERSEDED);
    assert.ok(outgoingAppointment?.revokedAt);
    assert.ok(incomingAppointment);
    assert.equal(completedSuccession.status, OrganizationGovernanceSuccessionStatus.COMPLETED);
    assert.ok(completedSuccession.acceptedAt);
    assert.ok(completedSuccession.completedAt);
    assert.equal(activeFounders, 1, 'Exactly one active Founding Owner appointment must remain.');

    const successorOperationalAssignments = await membershipRoles.createQueryBuilder('assignment')
      .innerJoin(OrganizationRole, 'role', 'role.id = assignment.role_id')
      .where('assignment.membership_id = :membershipId', { membershipId: successorMembership.id })
      .andWhere('assignment.revoked_at IS NULL')
      .andWhere('role.key = :key', { key: 'asset_manager' })
      .getCount();
    assert.equal(successorOperationalAssignments, 0, 'Founding Owner succession must not grant Asset Manager.');
    const founderOperationalAssignments = await membershipRoles.createQueryBuilder('assignment')
      .innerJoin(OrganizationRole, 'role', 'role.id = assignment.role_id')
      .where('assignment.membership_id = :membershipId', { membershipId: successMembership.id })
      .andWhere('assignment.revoked_at IS NULL')
      .andWhere('role.key = :key', { key: 'asset_manager' })
      .getCount();
    assert.equal(founderOperationalAssignments, 1, 'Outgoing Founding Owner retains only the separately assigned operational role.');
    const successionAudits = await dataSource.getRepository(PlatformAuditLog).find({
      where: { entityId: succession.id },
      order: { occurredAt: 'ASC' },
    });
    assert.ok(successionAudits.some((entry) => entry.action === 'organization.founding_owner.succession.initiated'));
    assert.ok(successionAudits.some((entry) => entry.action === 'organization.founding_owner.succession.approved'));
    assert.ok(successionAudits.some((entry) => entry.action === 'organization.founding_owner.succession.completed'));
    console.log('PASS: Founding Owner succession requires current-holder initiation, independent Asset Manager approval and named-successor acceptance.');
    console.log('PASS: Founding Owner appointment changes atomically, preserves exactly one active appointment and does not grant or revoke Asset Manager.');

    // Conflict after membership and role writes: the transaction must roll those
    // writes back when an active Founding Owner already exists.
    await createOrganization(ids.organizations[1], ids.claimantUsers[1], claimantEmails[1]);
    await appointments.save(appointments.create({
      organizationId: ids.organizations[1],
      userId: ids.existingOwnerUser,
      appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
      status: OrganizationGovernanceAppointmentStatus.ACTIVE,
      appointedByUserId: null,
      revokedAt: null,
      reason: 'Pre-existing Founding Owner for atomic rollback test.',
    }));
    const conflictToken = 'claim-conflict-' + randomUUID() + '-long-enough-token';
    await createClaimApplication(ids.applications[1], ids.organizations[1], claimantEmails[1], conflictToken);

    await assert.rejects(
      service().claimWithToken(ids.claimantUsers[1], conflictToken),
      /already has an active Founding Owner appointment/i,
    );
    assert.equal(await memberships.countBy({
      organizationId: ids.organizations[1], userId: ids.claimantUsers[1],
    }), 0, 'A failed claim must not leave a membership behind.');
    assert.equal(await membershipRoles.createQueryBuilder('assignment')
      .innerJoin(OrganizationMembership, 'membership', 'membership.id = assignment.membership_id')
      .where('membership.organization_id = :organizationId', { organizationId: ids.organizations[1] })
      .andWhere('membership.user_id = :userId', { userId: ids.claimantUsers[1] })
      .getCount(), 0, 'A failed claim must not leave an operational role assignment behind.');
    const unchangedApplication = await applications.findOneBy({ id: ids.applications[1] });
    assert.equal(unchangedApplication?.status, OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW);
    assert.equal(unchangedApplication?.claimTokenHash, hash(conflictToken));
    assert.equal(await appointments.countBy({
      organizationId: ids.organizations[1],
      userId: ids.claimantUsers[1],
      appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
    }), 0, 'A failed claim must not create a competing Founding Owner appointment.');
    console.log('PASS: conflicting initial claim rolls back membership and role writes and preserves the unclaimed application.');
  } finally {
    await dataSource.destroy();
  }
}

run().catch((error) => {
  process.stderr.write(String(error?.stack ?? error) + '\n');
  process.exitCode = 1;
});
