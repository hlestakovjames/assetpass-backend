import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import dataSource from '../src/database/data-source';
import { AssetsService } from '../src/assets/assets.service';

const ids = {
  organizations: [randomUUID(), randomUUID()],
  users: [randomUUID(), randomUUID(), randomUUID(), randomUUID()],
  departments: [randomUUID(), randomUUID(), randomUUID()],
  memberships: [randomUUID(), randomUUID(), randomUUID(), randomUUID()],
};

function expectException(action: Promise<unknown>, expectedName: string) {
  return assert.rejects(action, (error: unknown) => {
    assert.equal((error as Error)?.constructor?.name, expectedName, `Expected ${expectedName}, received ${(error as Error)?.constructor?.name}: ${String((error as Error)?.message ?? error)}`);
    return true;
  });
}

async function seed() {
  for (let i = 0; i < ids.users.length; i++) {
    await dataSource.query(
      `INSERT INTO users (id, full_name, email, password_hash, status, approval_status, is_founding_asset_manager)
       VALUES ($1, $2, $3, 'integration-test-hash', 'active', 'approved', false)`,
      [ids.users[i], `Asset Registration User ${i + 1}`, `asset-registration-${ids.users[i]}@assetpass.test`],
    );
  }

  for (let i = 0; i < ids.organizations.length; i++) {
    await dataSource.query(
      `INSERT INTO organizations (id, display_name, category, contact_email, country_code, status, created_by_user_id)
       VALUES ($1, $2, 'company', $3, 'KE', 'active', $4)`,
      [ids.organizations[i], `Asset Registration Org ${i + 1}`, `asset-registration-org-${i}@assetpass.test`, ids.users[i]],
    );
    await dataSource.query(
      `INSERT INTO organization_departments (id, organization_id, code, name, status, created_by_user_id)
       VALUES ($1, $2, $3, $4, 'active', $5)`,
      [ids.departments[i], ids.organizations[i], `TEST-${i + 1}`, `Test Department ${i + 1}`, ids.users[i]],
    );
    await dataSource.query(
      `INSERT INTO organization_memberships (id, organization_id, user_id, status, invited_by_user_id, joined_at)
       VALUES ($1, $2, $3, 'active', $3, now())`,
      [ids.memberships[i], ids.organizations[i], ids.users[i]],
    );
  }

  const roles = await dataSource.query(
    `SELECT id FROM organization_roles
     WHERE organization_id IS NULL AND key = 'asset_manager' AND is_active = true`,
  );
  assert.ok(roles[0]?.id, 'The migrated Asset Manager role must exist.');
  for (const membershipId of ids.memberships.slice(0, 2)) {
    await dataSource.query(
      `INSERT INTO organization_membership_roles (id, membership_id, role_id, assigned_by_user_id)
       VALUES ($1, $2, $3, $4)`,
      [randomUUID(), membershipId, roles[0].id, ids.users[0]],
    );
  }
  // A second department in Organization 0 is deliberately outside the scoped reviewer's assignment.
  await dataSource.query(
    `INSERT INTO organization_departments (id, organization_id, code, name, status, created_by_user_id)
     VALUES ($1, $2, 'TEST-EXTRA', 'Unassigned Test Department', 'active', $3)`,
    [ids.departments[2], ids.organizations[0], ids.users[0]],
  );
  await dataSource.query(
    `INSERT INTO organization_memberships (id, organization_id, user_id, status, invited_by_user_id, joined_at)
     VALUES ($1, $2, $3, 'active', $3, now())`,
    [ids.memberships[3], ids.organizations[0], ids.users[3]],
  );
  const scopedRoleId = randomUUID();
  await dataSource.query(
    `INSERT INTO organization_roles (id, organization_id, key, name, description, is_system, is_active)
     VALUES ($1, $2, 'integration_department_reviewer', 'Integration Department Reviewer', 'Disposable integration-only scoped reviewer role', false, true)`,
    [scopedRoleId, ids.organizations[0]],
  );
  const reviewPermission = await dataSource.query(
    `SELECT id FROM permissions WHERE key = 'organization.assets.review' AND scope = 'organization'`,
  );
  assert.ok(reviewPermission[0]?.id, 'The organization asset review permission must exist.');
  await dataSource.query(
    `INSERT INTO organization_role_permissions (id, role_id, permission_id) VALUES ($1, $2, $3)`,
    [randomUUID(), scopedRoleId, reviewPermission[0].id],
  );
  const assetReadPermission = await dataSource.query(
    `SELECT id FROM permissions WHERE key = 'organization.assets.read' AND scope = 'organization'`,
  );
  assert.ok(assetReadPermission[0]?.id, 'The organization asset read permission must exist.');
  await dataSource.query(
    `INSERT INTO organization_role_permissions (id, role_id, permission_id) VALUES ($1, $2, $3)`,
    [randomUUID(), scopedRoleId, assetReadPermission[0].id],
  );
  await dataSource.query(
    `INSERT INTO organization_membership_roles (id, membership_id, role_id, assigned_by_user_id)
     VALUES ($1, $2, $3, $4)`,
    [randomUUID(), ids.memberships[3], scopedRoleId, ids.users[0]],
  );
  await dataSource.query(
    `INSERT INTO organization_membership_departments
       (id, organization_id, membership_id, department_id, assigned_by_user_id, reason)
     VALUES ($1, $2, $3, $4, $5, 'Scoped review integration fixture')`,
    [randomUUID(), ids.organizations[0], ids.memberships[3], ids.departments[0], ids.users[0]],
  );

  // Third user has an Asset Manager assignment that has been formally revoked.
  await dataSource.query(
    `INSERT INTO organization_memberships (id, organization_id, user_id, status, invited_by_user_id, joined_at)
     VALUES ($1, $2, $3, 'active', $4, now())`,
    [ids.memberships[2], ids.organizations[0], ids.users[2], ids.users[0]],
  );
  const revokedGrantId = randomUUID();
  await dataSource.query(
    `INSERT INTO organization_membership_roles (id, membership_id, role_id, assigned_by_user_id)
     VALUES ($1, $2, $3, $4)`,
    [revokedGrantId, ids.memberships[2], roles[0].id, ids.users[0]],
  );
  await dataSource.query(
    `UPDATE organization_membership_roles
     SET revoked_at = now(), revoked_by_user_id = $2, revocation_reason = 'Integration test revocation'
     WHERE id = $1`,
    [revokedGrantId, ids.users[0]],
  );
}

const evidence = (suffix: string) => [{
  evidenceType: 'proof_of_ownership',
  objectReference: `private/asset-registration-integration/${suffix}/ownership.pdf`,
}];

async function run() {
  assert.equal(process.env.CI, 'true', 'This integration test must run only against a disposable CI database.');
  await dataSource.initialize();
  try {
    await seed();
    const assets = new AssetsService(dataSource);

    const created = await assets.createOrganizationRegistration(ids.users[0], ids.organizations[0], {
      name: 'Department-owned integration asset',
      condition: 'good',
      ownershipBasis: 'purchase',
      evidence: evidence('valid'),
      departmentId: ids.departments[0],
    });
    const persisted = await dataSource.query(
      `SELECT department_id, status FROM asset_registration_applications WHERE id = $1`,
      [created.id],
    );
    assert.equal(persisted[0]?.department_id, ids.departments[0]);
    assert.equal(persisted[0]?.status, 'under_review');
    console.log('PASS: valid same-organization department is persisted on the registration.');
    const outsideDepartment = await assets.createOrganizationRegistration(ids.users[0], ids.organizations[0], {
      name: 'Unassigned department integration asset',
      condition: 'good',
      ownershipBasis: 'purchase',
      evidence: evidence('unassigned-department'),
      departmentId: ids.departments[2],
    });
    const scopedQueue = await assets.listOrganizationRegistrations(ids.users[3], ids.organizations[0]);
    assert.ok(scopedQueue.some((item) => item.id === created.id), 'Scoped reviewer must see registrations in their assigned department.');
    assert.ok(!scopedQueue.some((item) => item.id === outsideDepartment.id), 'Scoped reviewer must not see registrations in unassigned departments.');
    await expectException(
      assets.reviewOrganizationRegistration(ids.users[3], ids.organizations[0], outsideDepartment.id, {
        decision: 'reject',
        reason: 'Attempt to review an unassigned department asset.',
      }),
      'NotFoundException',
    );
    console.log('PASS: department-scoped reviewer sees only assigned-department registrations and cannot review an unassigned department.');



    const beforeForeignDepartment = await dataSource.query(
      'SELECT COUNT(*)::int AS count FROM asset_registration_applications',
    );
    await expectException(
      assets.createOrganizationRegistration(ids.users[0], ids.organizations[0], {
        name: 'Cross-organization department attempt',
        condition: 'good',
        ownershipBasis: 'purchase',
        evidence: evidence('foreign-department'),
        departmentId: ids.departments[1],
      }),
      'BadRequestException',
    );
    const afterForeignDepartment = await dataSource.query(
      'SELECT COUNT(*)::int AS count FROM asset_registration_applications',
    );
    assert.equal(afterForeignDepartment[0].count, beforeForeignDepartment[0].count);
    console.log('PASS: department from another organization is rejected without creating an application.');

    await expectException(
      assets.createOrganizationRegistration(ids.users[2], ids.organizations[0], {
        name: 'Revoked grant attempt',
        condition: 'good',
        ownershipBasis: 'purchase',
        evidence: evidence('revoked-grant'),
        departmentId: ids.departments[0],
      }),
      'ForbiddenException',
    );
    console.log('PASS: revoked Asset Manager grant no longer authorizes registration creation.');

    await expectException(
      assets.reviewOrganizationRegistration(ids.users[1], ids.organizations[1], created.id, {
        decision: 'approve',
        reason: 'Cross-organization review attempt',
      }),
      'NotFoundException',
    );
    const beforeValidReview = await dataSource.query(
      `SELECT status, reviewed_at, approved_asset_id FROM asset_registration_applications WHERE id = $1`,
      [created.id],
    );
    assert.equal(beforeValidReview[0].status, 'under_review');
    assert.equal(beforeValidReview[0].reviewed_at, null);
    assert.equal(beforeValidReview[0].approved_asset_id, null);
    console.log("PASS: another organization's reviewer cannot access or decide this application.");

    const approved = await assets.reviewOrganizationRegistration(ids.users[0], ids.organizations[0], created.id, {
      decision: 'approve',
      reason: 'Ownership evidence checked by integration test.',
    });
    const approvalResult = approved as { asset?: { id: string; assetpassId: string } };
    assert.ok(approvalResult.asset?.assetpassId);
    const approvalState = await dataSource.query(
      `SELECT a.status, a.approved_asset_id, e.verification_status,
              asset.organization_id, asset.department_id, ownership.owner_party_id,
              record.registration_context_party_id
       FROM asset_registration_applications a
       JOIN asset_registration_evidence e ON e.application_id = a.id
       JOIN assets asset ON asset.id = a.approved_asset_id
       JOIN asset_ownership ownership ON ownership.asset_id = asset.id AND ownership.valid_to IS NULL
       JOIN asset_registration_records record ON record.asset_id = asset.id
       WHERE a.id = $1`,
      [created.id],
    );
    assert.equal(approvalState[0].status, 'approved');
    assert.equal(approvalState[0].verification_status, 'verified');
    assert.equal(approvalState[0].organization_id, ids.organizations[0]);
    assert.equal(approvalState[0].department_id, ids.departments[0]);
    assert.ok(approvalState[0].owner_party_id);
    assert.equal(approvalState[0].registration_context_party_id, approvalState[0].owner_party_id);
    const approvalAudit = await dataSource.query(
      `SELECT COUNT(*)::int AS count FROM platform_audit_logs
       WHERE action = 'asset.registration.approved' AND entity_id = $1 AND outcome = 'success'`,
      [approvalResult.asset!.id],
    );
    assert.equal(approvalAudit[0].count, 1);
    console.log('PASS: approval atomically creates the asset, ownership and registration record, verifies evidence and audits.');

    const outsideApproval = await assets.reviewOrganizationRegistration(ids.users[0], ids.organizations[0], outsideDepartment.id, {
      decision: 'approve',
      reason: 'Approved by organization-wide Asset Manager for inventory scope test.',
    });
    const outsideApprovalResult = outsideApproval as { asset?: { id: string } };
    assert.ok(outsideApprovalResult.asset?.id, 'The unassigned-department application should be approved by the organization-wide Asset Manager.');
    const scopedInventory = await assets.listOrganizationAssets(ids.users[3], ids.organizations[0]);
    assert.ok(scopedInventory.some((item) => item.id === approvalResult.asset!.id), 'Department reviewer must see an asset in the assigned department.');
    assert.ok(!scopedInventory.some((item) => item.id === outsideApprovalResult.asset!.id), 'Department reviewer must not see an asset in an unassigned department.');
    await expectException(
      assets.getOrganizationAsset(ids.users[3], ids.organizations[0], outsideApprovalResult.asset!.id),
      'NotFoundException',
    );
    assert.ok(
      (await assets.getOrganizationAsset(ids.users[3], ids.organizations[0], approvalResult.asset!.id)).id === approvalResult.asset!.id,
      'Department reviewer must be able to open an asset in the assigned department.',
    );
    const managerInventory = await assets.listOrganizationAssets(ids.users[0], ids.organizations[0]);
    assert.ok(managerInventory.some((item) => item.id === approvalResult.asset!.id));
    assert.ok(managerInventory.some((item) => item.id === outsideApprovalResult.asset!.id));
    console.log('PASS: PostgreSQL organization inventory list/detail enforces assigned-department visibility and preserves organization-wide Asset Manager access.');

    const updatedScopedAsset = await assets.updateOrganizationAsset(ids.users[3], ids.organizations[0], approvalResult.asset!.id, {
      name: 'Updated department-owned integration asset',
      assetTag: 'DEPT-IT-001',
      condition: 'excellent',
    });
    assert.equal(updatedScopedAsset.name, 'Updated department-owned integration asset');
    assert.equal(updatedScopedAsset.assetTag, 'DEPT-IT-001');
    assert.equal(updatedScopedAsset.condition, 'excellent');
    await expectException(
      assets.updateOrganizationAsset(ids.users[3], ids.organizations[0], outsideApprovalResult.asset!.id, { name: 'Unauthorized cross-department edit' }),
      'NotFoundException',
    );
    const managerUpdatedAsset = await assets.updateOrganizationAsset(ids.users[0], ids.organizations[0], outsideApprovalResult.asset!.id, {
      name: 'Manager-updated organization asset',
    });
    assert.equal(managerUpdatedAsset.name, 'Manager-updated organization asset');
    const updateAudit = await dataSource.query(
      `SELECT COUNT(*)::int AS count FROM platform_audit_logs
       WHERE action = 'asset.organization.details.updated'
         AND entity_type = 'asset' AND entity_id IN ($1, $2) AND outcome = 'success'`,
      [approvalResult.asset!.id, outsideApprovalResult.asset!.id],
    );
    assert.equal(updateAudit[0].count, 2);
    console.log('PASS: PostgreSQL asset detail updates enforce department scope, preserve organization-wide Asset Manager access and write audit events.');


    const rejectedApplication = await assets.createOrganizationRegistration(ids.users[0], ids.organizations[0], {
      name: 'Rejected integration asset',
      condition: 'fair',
      ownershipBasis: 'other',
      evidence: evidence('reject'),
    });
    await assets.reviewOrganizationRegistration(ids.users[0], ids.organizations[0], rejectedApplication.id, {
      decision: 'reject',
      reason: 'Ownership evidence is insufficient.',
    });
    const rejectionState = await dataSource.query(
      `SELECT a.status, e.verification_status, a.decision_reason
       FROM asset_registration_applications a
       JOIN asset_registration_evidence e ON e.application_id = a.id
       WHERE a.id = $1`,
      [rejectedApplication.id],
    );
    assert.equal(rejectionState[0].status, 'rejected');
    assert.equal(rejectionState[0].verification_status, 'rejected');
    assert.equal(rejectionState[0].decision_reason, 'Ownership evidence is insufficient.');
    console.log('PASS: rejection persists its reason and marks evidence rejected.');
  } finally {
    // The CI database is disposable. Append-only role and audit history is intentionally retained.
    await dataSource.destroy();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
