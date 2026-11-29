import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import dataSource from '../src/database/data-source';
import { OrganizationsService } from '../src/organizations/organizations.service';
import { Organization } from '../src/organizations/entities/organization.entity';
import { OrganizationMembership } from '../src/organizations/entities/organization-membership.entity';
import { OrganizationMembershipRole } from '../src/access-control/entities/organization-membership-role.entity';
import { OrganizationRole } from '../src/access-control/entities/organization-role.entity';
import { OrganizationRolePermission } from '../src/access-control/entities/organization-role-permission.entity';
import { Permission } from '../src/access-control/entities/permission.entity';
import { User } from '../src/identity/entities/user.entity';
import { LocationsService } from '../src/locations/locations.service';

const ids = {
  organizations: [randomUUID(), randomUUID()],
  users: Array.from({ length: 8 }, () => randomUUID()),
  role: '',
};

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

async function createFixtures() {
  for (let i = 0; i < ids.users.length; i++) {
    await dataSource.query(
      `INSERT INTO users (id, full_name, email, password_hash, status, approval_status, is_founding_asset_manager)
       VALUES ($1, $2, $3, 'integration-test-hash', 'active', 'approved', false)`,
      [ids.users[i], `Capacity Test User ${i + 1}`, `capacity-${ids.users[i]}@assetpass.test`],
    );
  }

  for (const organizationId of ids.organizations) {
    await dataSource.query(
      `INSERT INTO organizations (id, display_name, category, contact_email, country_code, status, created_by_user_id)
       VALUES ($1, 'Capacity Integration Test', 'company', 'capacity-test@assetpass.test', 'KE', 'active', $2)`,
      [organizationId, ids.users[0]],
    );
  }

  const assetManagerRole = await dataSource.query(
    `SELECT id FROM organization_roles WHERE organization_id IS NULL AND key = 'asset_manager' AND is_active = true`,
  );
  assert.equal(assetManagerRole.length, 1, 'The active system Asset Manager role must exist after migrations.');
  ids.role = assetManagerRole[0].id;

  // Org A verifies active/pending counting and confirms governance appointments
  // do not become operational Asset Manager assignments.
  for (const [index, status] of ['active', 'active', 'pending'].entries()) {
    const membershipId = randomUUID();
    await dataSource.query(
      `INSERT INTO organization_memberships (id, organization_id, user_id, status, invited_by_user_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [membershipId, ids.organizations[0], ids.users[index + 1], status, ids.users[0]],
    );
    await dataSource.query(
      `INSERT INTO organization_membership_roles (id, membership_id, role_id, assigned_by_user_id)
       VALUES ($1, $2, $3, $4)`,
      [randomUUID(), membershipId, ids.role, ids.users[0]],
    );
  }
  await dataSource.query(
    `INSERT INTO organization_governance_appointments
       (id, organization_id, user_id, appointment_type, status, appointed_by_user_id, reason)
     VALUES ($1, $2, $3, 'founding_owner', 'active', $4, 'Integration fixture only')`,
    [randomUUID(), ids.organizations[0], ids.users[7], ids.users[0]],
  );

  // Org B starts with two active managers for the concurrent-capacity probe.
  for (let index = 0; index < 2; index++) {
    const membershipId = randomUUID();
    await dataSource.query(
      `INSERT INTO organization_memberships (id, organization_id, user_id, status, invited_by_user_id)
       VALUES ($1, $2, $3, 'active', $4)`,
      [membershipId, ids.organizations[1], ids.users[index + 4], ids.users[0]],
    );
    await dataSource.query(
      `INSERT INTO organization_membership_roles (id, membership_id, role_id, assigned_by_user_id)
       VALUES ($1, $2, $3, $4)`,
      [randomUUID(), membershipId, ids.role, ids.users[0]],
    );
  }
}

async function cleanup() {
  await dataSource.query('DELETE FROM organization_membership_roles WHERE membership_id IN (SELECT id FROM organization_memberships WHERE organization_id = ANY($1::uuid[]))', [ids.organizations]);
  await dataSource.query('DELETE FROM organization_governance_appointments WHERE organization_id = ANY($1::uuid[])', [ids.organizations]);
  await dataSource.query('DELETE FROM organization_memberships WHERE organization_id = ANY($1::uuid[])', [ids.organizations]);
  await dataSource.query('DELETE FROM organizations WHERE id = ANY($1::uuid[])', [ids.organizations]);
  await dataSource.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [ids.users]);
}

async function run() {
  await dataSource.initialize();
  try {
    await createFixtures();
    const organizations = service() as any;

    const activeCount = await organizations.countActiveAssetManagers(ids.organizations[0]);
    const reservedCount = await organizations.countActiveAssetManagers(ids.organizations[0], undefined, true);
    assert.equal(activeCount, 2, 'Only active Asset Manager role assignments should count as active capacity.');
    assert.equal(reservedCount, 3, 'Pending Asset Manager invitations must reserve capacity.');
    console.log('PASS: active and pending Asset Manager counts; Founding Owner governance is excluded.');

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

      // Give the second connection time to reach the row-lock wait and prove
      // it cannot pass the organization lock while the first transaction holds it.
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(secondLockAcquired, false, 'The second transaction must wait for the organization row lock.');

      const newMembershipId = randomUUID();
      await first.query(
        `INSERT INTO organization_memberships (id, organization_id, user_id, status, invited_by_user_id)
         VALUES ($1, $2, $3, 'pending', $4)`,
        [newMembershipId, ids.organizations[1], ids.users[6], ids.users[0]],
      );
      await first.query(
        `INSERT INTO organization_membership_roles (id, membership_id, role_id, assigned_by_user_id)
         VALUES ($1, $2, $3, $4)`,
        [randomUUID(), newMembershipId, ids.role, ids.users[0]],
      );
      await first.commitTransaction();

      await secondLock;
      const afterSerializedReservation = await organizations.countActiveAssetManagers(
        ids.organizations[1],
        second.manager,
        true,
      );
      assert.equal(afterSerializedReservation, 3, 'The second transaction must observe the first committed reservation.');
      await second.commitTransaction();
      console.log('PASS: organization row locking serializes concurrent capacity reservations at the three-appointment limit.');
    } finally {
      if (first.isTransactionActive) await first.rollbackTransaction();
      if (second.isTransactionActive) await second.rollbackTransaction();
      await first.release();
      await second.release();
    }
  } finally {
    await cleanup();
    await dataSource.destroy();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
