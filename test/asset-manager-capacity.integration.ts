import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import dataSource from '../src/database/data-source';
import { OrganizationsService } from '../src/organizations/organizations.service';
import { Organization } from '../src/organizations/entities/organization.entity';
import { OrganizationMembership, OrganizationMembershipStatus } from '../src/organizations/entities/organization-membership.entity';
import { OrganizationRole } from '../src/access-control/entities/organization-role.entity';
import { OrganizationMembershipRole } from '../src/access-control/entities/organization-membership-role.entity';
import { OrganizationRolePermission } from '../src/access-control/entities/organization-role-permission.entity';
import { Permission } from '../src/access-control/entities/permission.entity';
import { User } from '../src/identity/entities/user.entity';
import { LocationsService } from '../src/locations/locations.service';

const ids = {
  organizations: Array.from({ length: 6 }, () => randomUUID()),
  users: Array.from({ length: 22 }, () => randomUUID()),
  assetManagerRole: '',
  auditorRole: '',
};
const membershipIds = new Map<string, string>();

function service(): OrganizationsService {
  return new OrganizationsService(
    dataSource,
    dataSource.getRepository(Organization),
    dataSource.getRepository(OrganizationMembership),
    dataSource.getRepository(OrganizationRole),
    dataSource.getRepository(OrganizationMembershipRole),
    dataSource.getRepository(OrganizationRolePermission),
    dataSource.getRepository(Permission),
    dataSource.getRepository(User),
    {} as LocationsService,
  );
}

async function addMembership(
  organizationId: string,
  userId: string,
  status: OrganizationMembershipStatus,
  assignAssetManager = false,
) {
  const membershipId = randomUUID();
  await dataSource.query(
    `INSERT INTO organization_memberships (id, organization_id, user_id, status, invited_by_user_id, joined_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [membershipId, organizationId, userId, status, ids.users[0], status === OrganizationMembershipStatus.ACTIVE ? new Date() : null],
  );
  membershipIds.set(`${organizationId}:${userId}`, membershipId);
  if (assignAssetManager) {
    await dataSource.query(
      `INSERT INTO organization_membership_roles (id, membership_id, role_id, assigned_by_user_id)
       VALUES ($1, $2, $3, $4)`,
      [randomUUID(), membershipId, ids.assetManagerRole, ids.users[0]],
    );
  }
  return membershipId;
}

async function createFixtures() {
  for (let i = 0; i < ids.users.length; i++) {
    await dataSource.query(
      `INSERT INTO users (
         id, full_name, email, password_hash, status, approval_status,
         email_verified_at, email_verification_required, is_founding_asset_manager
       )
       VALUES ($1, $2, $3, 'integration-test-hash', 'active', 'approved', NOW(), true, false)`,
      [ids.users[i], `Capacity Test User ${i + 1}`, `capacity-${ids.users[i]}@assetpass.test`],
    );
  }

  for (const organizationId of ids.organizations) {
    await dataSource.query(
      `INSERT INTO organizations (id, display_name, category, contact_email, country_code, status, created_by_user_id)
       VALUES ($1, 'Capacity Integration Test', 'company', 'capacity-test@assetpass.test', 'KE', 'active', $2)`,
      [organizationId, ids.users[0]],
    );
    // The actor is a Founding Owner with an active membership, but has no
    // operational Asset Manager role assignment.
    await addMembership(organizationId, ids.users[0], OrganizationMembershipStatus.ACTIVE);
    await dataSource.query(
      `INSERT INTO organization_governance_appointments
         (id, organization_id, user_id, appointment_type, status, appointed_by_user_id, reason)
       VALUES ($1, $2, $3, 'founding_owner', 'active', $3, 'Integration fixture only')`,
      [randomUUID(), organizationId, ids.users[0]],
    );
  }

  const roles = await dataSource.query(
    `SELECT id, key FROM organization_roles
     WHERE organization_id IS NULL AND is_active = true AND key IN ('asset_manager', 'auditor')`,
  );
  ids.assetManagerRole = roles.find((role: { key: string }) => role.key === 'asset_manager')?.id;
  ids.auditorRole = roles.find((role: { key: string }) => role.key === 'auditor')?.id;
  assert.ok(ids.assetManagerRole, 'The migrated system Asset Manager role must exist.');
  assert.ok(ids.auditorRole, 'The migrated system Auditor role must exist.');

  // Organization A: two active, one pending and one suspended Asset Manager.
  await addMembership(ids.organizations[0], ids.users[1], OrganizationMembershipStatus.ACTIVE, true);
  await addMembership(ids.organizations[0], ids.users[2], OrganizationMembershipStatus.ACTIVE, true);
  await addMembership(ids.organizations[0], ids.users[3], OrganizationMembershipStatus.PENDING, true);
  await addMembership(ids.organizations[0], ids.users[4], OrganizationMembershipStatus.SUSPENDED, true);

  // Organization B: two active managers for the serialized reservation test.
  await addMembership(ids.organizations[1], ids.users[5], OrganizationMembershipStatus.ACTIVE, true);
  await addMembership(ids.organizations[1], ids.users[6], OrganizationMembershipStatus.ACTIVE, true);

  // Organization C: exactly one active Asset Manager for last-manager guards.
  await addMembership(ids.organizations[2], ids.users[8], OrganizationMembershipStatus.ACTIVE, true);

  // Organization D: isolated two-manager capacity fixture for the concurrent service race.
  await addMembership(ids.organizations[3], ids.users[12], OrganizationMembershipStatus.ACTIVE, true);
  await addMembership(ids.organizations[3], ids.users[13], OrganizationMembershipStatus.ACTIVE, true);

  // Organization E: two active managers and two active Auditors competing for
  // the final Asset Manager appointment through the real role-change service.
  await addMembership(ids.organizations[4], ids.users[14], OrganizationMembershipStatus.ACTIVE, true);
  await addMembership(ids.organizations[4], ids.users[15], OrganizationMembershipStatus.ACTIVE, true);
  const auditorOne = await addMembership(ids.organizations[4], ids.users[16], OrganizationMembershipStatus.ACTIVE);
  const auditorTwo = await addMembership(ids.organizations[4], ids.users[17], OrganizationMembershipStatus.ACTIVE);
  await dataSource.query(
    `INSERT INTO organization_membership_roles (id, membership_id, role_id, assigned_by_user_id)
     VALUES ($1, $2, $3, $4), ($5, $6, $3, $4)`,
    [randomUUID(), auditorOne, ids.auditorRole, ids.users[0], randomUUID(), auditorTwo],
  );

  // Organization F: two active Asset Managers and two suspended Asset Managers
  // racing to reactivate into the final available operational appointment.
  await addMembership(ids.organizations[5], ids.users[18], OrganizationMembershipStatus.ACTIVE, true);
  await addMembership(ids.organizations[5], ids.users[19], OrganizationMembershipStatus.ACTIVE, true);
  await addMembership(ids.organizations[5], ids.users[20], OrganizationMembershipStatus.SUSPENDED, true);
  await addMembership(ids.organizations[5], ids.users[21], OrganizationMembershipStatus.SUSPENDED, true);
}

async function expectConflict(action: Promise<unknown>, message: RegExp) {
  await assert.rejects(action, (error: unknown) => {
    assert.match(String((error as Error)?.message ?? error), message);
    return true;
  });
}

async function run() {
  assert.equal(process.env.CI, 'true', 'This integration test must run only against a disposable CI database.');
  await dataSource.initialize();
  try {
    await createFixtures();
    const organizations = service() as any;
    const [activeCount, reservedCount] = await Promise.all([
      organizations.countActiveAssetManagers(ids.organizations[0]),
      organizations.countActiveAssetManagers(ids.organizations[0], undefined, true),
    ]);
    assert.equal(activeCount, 2, 'Only active Asset Manager role assignments should count as active capacity.');
    assert.equal(reservedCount, 3, 'Pending Asset Manager invitations must reserve capacity.');
    console.log('PASS: active/pending counts; Founding Owner governance is excluded.');

    await expectConflict(
      organizations.inviteMember(ids.users[0], ids.organizations[0], {
        email: `capacity-${ids.users[9]}@assetpass.test`,
        roleKey: 'asset_manager',
        reason: 'Capacity limit integration test',
      }),
      /at most three active or pending Asset Manager appointments/i,
    );
    console.log('PASS: service invitation path rejects a fourth active-or-pending Asset Manager appointment.');

    const suspendedMembershipId = membershipIds.get(`${ids.organizations[0]}:${ids.users[4]}`)!;
    await expectConflict(
      organizations.changeMemberStatus(
        ids.users[0], ids.organizations[0], suspendedMembershipId,
        OrganizationMembershipStatus.ACTIVE, 'Capacity reactivation integration test',
      ),
      /at most three active Asset Managers/i,
    );
    console.log('PASS: service reactivation path rejects when active plus pending capacity is full.');

    const onlyManagerMembershipId = membershipIds.get(`${ids.organizations[2]}:${ids.users[8]}`)!;
    await expectConflict(
      organizations.changeMemberStatus(
        ids.users[0], ids.organizations[2], onlyManagerMembershipId,
        OrganizationMembershipStatus.SUSPENDED, 'Last manager suspension integration test',
      ),
      /retain at least one active Asset Manager/i,
    );
    await expectConflict(
      organizations.changeMemberStatus(
        ids.users[0], ids.organizations[2], onlyManagerMembershipId,
        OrganizationMembershipStatus.REMOVED, 'Last manager removal integration test',
      ),
      /retain at least one active Asset Manager/i,
    );
    await expectConflict(
      organizations.changeMemberRole(
        ids.users[0], ids.organizations[2], onlyManagerMembershipId,
        'auditor', 'Last manager role demotion integration test',
      ),
      /retain at least one active Asset Manager/i,
    );
    console.log('PASS: last active Asset Manager cannot be suspended, removed or demoted.');

    const concurrentInvitations = await Promise.allSettled([
      organizations.inviteMember(ids.users[0], ids.organizations[3], {
        email: `capacity-${ids.users[10]}@assetpass.test`,
        roleKey: 'asset_manager',
        reason: 'Concurrent Asset Manager invitation race test A',
      }),
      organizations.inviteMember(ids.users[0], ids.organizations[3], {
        email: `capacity-${ids.users[11]}@assetpass.test`,
        roleKey: 'asset_manager',
        reason: 'Concurrent Asset Manager invitation race test B',
      }),
    ]);
    assert.equal(
      concurrentInvitations.filter((result) => result.status === 'fulfilled').length,
      1,
      'Exactly one concurrent Asset Manager invitation may reserve the final capacity slot.',
    );
    const rejectedInvitation = concurrentInvitations.find((result) => result.status === 'rejected');
    assert.ok(rejectedInvitation && rejectedInvitation.status === 'rejected');
    assert.match(
      String(rejectedInvitation.reason?.message ?? rejectedInvitation.reason),
      /at most three active or pending Asset Manager appointments/i,
    );
    assert.equal(
      await organizations.countActiveAssetManagers(ids.organizations[3], undefined, true),
      3,
      'Concurrent service invitations must leave exactly three active-or-pending appointments.',
    );
    console.log('PASS: concurrent real-service Asset Manager invitations serialize; only one reserves the final slot.');

    const promotionResults = await Promise.allSettled([
      organizations.changeMemberRole(
        ids.users[0], ids.organizations[4], membershipIds.get(`${ids.organizations[4]}:${ids.users[16]}`)!, 'asset_manager',
        'Concurrent Asset Manager promotion race test A',
      ),
      organizations.changeMemberRole(
        ids.users[0], ids.organizations[4], membershipIds.get(`${ids.organizations[4]}:${ids.users[17]}`)!, 'asset_manager',
        'Concurrent Asset Manager promotion race test B',
      ),
    ]);
    assert.equal(
      promotionResults.filter((result) => result.status === 'fulfilled').length,
      1,
      'Exactly one concurrent promotion may reserve the final Asset Manager appointment.',
    );
    const rejectedPromotion = promotionResults.find((result) => result.status === 'rejected');
    assert.ok(rejectedPromotion && rejectedPromotion.status === 'rejected');
    assert.match(
      String(rejectedPromotion.reason?.message ?? rejectedPromotion.reason),
      /at most three active Asset Managers/i,
    );
    assert.equal(
      await organizations.countActiveAssetManagers(ids.organizations[4], undefined, true),
      3,
      'Concurrent role promotions must leave exactly three active-or-pending Asset Manager appointments.',
    );
    console.log('PASS: concurrent real-service Asset Manager promotions serialize; only one receives the final slot.');

    const reactivationResults = await Promise.allSettled([
      organizations.changeMemberStatus(
        ids.users[0], ids.organizations[5], membershipIds.get(`${ids.organizations[5]}:${ids.users[20]}`)!,
        OrganizationMembershipStatus.ACTIVE, 'Concurrent Asset Manager reactivation race test A',
      ),
      organizations.changeMemberStatus(
        ids.users[0], ids.organizations[5], membershipIds.get(`${ids.organizations[5]}:${ids.users[21]}`)!,
        OrganizationMembershipStatus.ACTIVE, 'Concurrent Asset Manager reactivation race test B',
      ),
    ]);
    assert.equal(
      reactivationResults.filter((result) => result.status === 'fulfilled').length,
      1,
      'Exactly one concurrent reactivation may reserve the final Asset Manager appointment.',
    );
    const rejectedReactivation = reactivationResults.find((result) => result.status === 'rejected');
    assert.ok(rejectedReactivation && rejectedReactivation.status === 'rejected');
    assert.match(
      String(rejectedReactivation.reason?.message ?? rejectedReactivation.reason),
      /at most three active Asset Managers/i,
    );
    assert.equal(
      await organizations.countActiveAssetManagers(ids.organizations[5], undefined, true),
      3,
      'Concurrent membership reactivations must leave exactly three active-or-pending Asset Manager appointments.',
    );
    console.log('PASS: concurrent real-service Asset Manager reactivations serialize; only one receives the final slot.');

    const first = dataSource.createQueryRunner();
    const second = dataSource.createQueryRunner();
    await first.connect();
    await second.connect();
    try {
      await first.startTransaction();
      await first.query('SELECT id FROM organizations WHERE id = $1 FOR UPDATE', [ids.organizations[1]]);

      await second.startTransaction();
      let secondLockAcquired = false;
      const secondLock = second.query(
        'SELECT id FROM organizations WHERE id = $1 FOR UPDATE',
        [ids.organizations[1]],
      ).then((result) => {
        secondLockAcquired = true;
        return result;
      });

      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(secondLockAcquired, false, 'The second transaction must wait for the organization row lock.');

      const pendingMembershipId = randomUUID();
      await first.query(
        `INSERT INTO organization_memberships (id, organization_id, user_id, status, invited_by_user_id)
         VALUES ($1, $2, $3, 'pending', $4)`,
        [pendingMembershipId, ids.organizations[1], ids.users[7], ids.users[0]],
      );
      await first.query(
        `INSERT INTO organization_membership_roles (id, membership_id, role_id, assigned_by_user_id)
         VALUES ($1, $2, $3, $4)`,
        [randomUUID(), pendingMembershipId, ids.assetManagerRole, ids.users[0]],
      );
      await first.commitTransaction();

      await secondLock;
      const afterSerializedReservation = await organizations.countActiveAssetManagers(
        ids.organizations[1], second.manager, true,
      );
      assert.equal(afterSerializedReservation, 3, 'The second transaction must observe the first committed reservation.');
      await second.commitTransaction();
      console.log('PASS: PostgreSQL organization row lock serializes competing reservations at the three-appointment limit.');
    } finally {
      if (first.isTransactionActive) await first.rollbackTransaction();
      if (second.isTransactionActive) await second.rollbackTransaction();
      await first.release();
      await second.release();
    }
  } finally {
    // The migrated schema deliberately makes membership events and role assignments append-only,
    // and membership history has restrictive foreign keys. Fixtures therefore remain in this
    // disposable CI database, which is destroyed with the workflow service container.
    await dataSource.destroy();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
