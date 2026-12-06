import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import dataSource from '../src/database/data-source';
import { PlatformAuditLog } from '../src/audit/entities/platform-audit-log.entity';
import { PlatformRole, PlatformRoleName } from '../src/platform-governance/entities/platform-role.entity';
import { PlatformSensitiveAccessGrant, PlatformSensitiveAccessStatus } from '../src/access-control/entities/platform-sensitive-access-grant.entity';
import {
  PLATFORM_USER_DIRECTORY_RESOURCE_ID,
  PlatformSensitiveAccessService,
} from '../src/access-control/platform-sensitive-access.service';
import { Organization, OrganizationStatus } from '../src/organizations/entities/organization.entity';
import { User, UserApprovalStatus, UserStatus } from '../src/identity/entities/user.entity';

const ids = {
  requester: randomUUID(),
  globalAdministrator: randomUUID(),
  organization: randomUUID(),
};

async function createUser(id: string, label: string) {
  await dataSource.getRepository(User).save({
    id,
    fullName: label,
    email: `${label.toLowerCase().replace(/[^a-z0-9]+/g, '.')}-${id}@assetpass.test`,
    passwordHash: 'integration-test-hash',
    status: UserStatus.ACTIVE,
    approvalStatus: UserApprovalStatus.APPROVED,
    emailVerifiedAt: null,
    isFoundingAssetManager: false,
    deactivatedAt: null,
  });
}

async function run() {
  assert.equal(process.env.CI, 'true', 'This integration test must run only against a disposable CI database.');
  await dataSource.initialize();
  try {
    await createUser(ids.requester, 'Sensitive Access Requester');
    await createUser(ids.globalAdministrator, 'Sensitive Access Global Administrator');

    await dataSource.getRepository(PlatformRole).save([
      {
        userId: ids.requester,
        role: PlatformRoleName.CENTRAL_PLATFORM_ADMINISTRATOR,
        assignedByUserId: null,
        revokedAt: null,
        reason: 'Isolated integration-test platform appointment.',
      },
      {
        userId: ids.globalAdministrator,
        role: PlatformRoleName.GLOBAL_ADMINISTRATOR,
        assignedByUserId: null,
        revokedAt: null,
        reason: 'Isolated integration-test approval appointment.',
      },
    ]);

    await dataSource.getRepository(Organization).save({
      id: ids.organization,
      displayName: 'Sensitive Access Integration Organization',
      category: 'company',
      contactEmail: `sensitive-${ids.organization}@assetpass.test`,
      countryCode: 'KE',
      status: OrganizationStatus.ACTIVE,
      createdByUserId: ids.requester,
    });

    const service = new PlatformSensitiveAccessService(dataSource);
    const grants = dataSource.getRepository(PlatformSensitiveAccessGrant);
    const audits = dataSource.getRepository(PlatformAuditLog);

    const request = await service.requestAccess(ids.requester, {
      resourceType: 'organization_evidence',
      resourceId: ids.organization,
      organizationId: ids.organization,
      purpose: 'legal_compliance',
      caseReference: 'CI-PRIVATE-ACCESS-001',
      reason: 'Review the organization evidence for the documented compliance case.',
      durationMinutes: 10,
    });
    assert.equal(request.status, PlatformSensitiveAccessStatus.PENDING);
    assert.equal(request.requesterUserId, ids.requester);
    assert.equal(request.organizationId, ids.organization);

    await assert.rejects(
      service.approve(ids.requester, request.id, 'Attempted self approval.'),
      /requester cannot approve or deny/i,
    );
    const pendingAfterSelfApproval = await grants.findOneBy({ id: request.id });
    assert.equal(pendingAfterSelfApproval?.status, PlatformSensitiveAccessStatus.PENDING);

    const approved = await service.approve(
      ids.globalAdministrator,
      request.id,
      'Independent Global Administrator approval for the documented case.',
    );
    assert.equal(approved.status, PlatformSensitiveAccessStatus.APPROVED);
    assert.equal(approved.approverUserId, ids.globalAdministrator);
    assert.ok(approved.expiresAt && approved.expiresAt.getTime() > Date.now());

    const activeGrant = await service.assertActiveGrant(
      ids.requester,
      'organization_evidence',
      ids.organization,
      ids.organization,
    );
    assert.ok(activeGrant, 'a non-Global-Administrator requester must receive the independently approved evidence grant');
    assert.equal(activeGrant.id, request.id);

    await assert.rejects(
      service.assertActiveGrant(ids.requester, 'organization_evidence', ids.organization, randomUUID()),
      /purpose-bound access grant is required/i,
    );

    const revoked = await service.revoke(
      ids.requester,
      request.id,
      'The compliance evidence review has been completed.',
    );
    assert.equal(revoked.status, PlatformSensitiveAccessStatus.REVOKED);
    await assert.rejects(
      service.assertActiveGrant(ids.requester, 'organization_evidence', ids.organization, ids.organization),
      /purpose-bound access grant is required/i,
    );

    const expiredRequest = await service.requestAccess(ids.requester, {
      resourceType: 'platform_user_directory',
      resourceId: PLATFORM_USER_DIRECTORY_RESOURCE_ID,
      organizationId: null,
      purpose: 'security_incident',
      caseReference: 'CI-PRIVATE-ACCESS-002',
      reason: 'Investigate the documented platform security incident.',
      durationMinutes: 5,
    });
    await service.approve(
      ids.globalAdministrator,
      expiredRequest.id,
      'Independent approval for the documented security investigation.',
    );
    await dataSource.query(
      'UPDATE platform_sensitive_access_grants SET approved_at = now() - interval \'6 minutes\', expires_at = now() - interval \'1 minute\' WHERE id = $1',
      [expiredRequest.id],
    );
    await assert.rejects(
      service.assertActiveGrant(
        ids.requester,
        'platform_user_directory',
        PLATFORM_USER_DIRECTORY_RESOURCE_ID,
        null,
      ),
      /purpose-bound access grant is required/i,
    );
    const expired = await grants.findOneBy({ id: expiredRequest.id });
    assert.equal(expired?.status, PlatformSensitiveAccessStatus.APPROVED);
    assert.ok(expired?.expiresAt && expired.expiresAt.getTime() < Date.now());

    const deniedRequest = await service.requestAccess(ids.requester, {
      resourceType: 'organization_evidence',
      resourceId: ids.organization,
      organizationId: ids.organization,
      purpose: 'dispute_resolution',
      caseReference: 'CI-PRIVATE-ACCESS-003',
      reason: 'Assess the organization evidence for the documented dispute.',
      durationMinutes: 5,
    });
    const denied = await service.deny(
      ids.globalAdministrator,
      deniedRequest.id,
      'The submitted case does not authorize this evidence review.',
    );
    assert.equal(denied.status, PlatformSensitiveAccessStatus.DENIED);
    assert.ok(denied.deniedAt);
    assert.equal(denied.denialReason, 'The submitted case does not authorize this evidence review.');

    const grantRows = await grants.find({
      where: [
        { id: request.id },
        { id: expiredRequest.id },
        { id: deniedRequest.id },
      ],
    });
    assert.equal(grantRows.length, 3);

    const auditRows = await audits.find({
      where: [
        { entityId: request.id },
        { entityId: expiredRequest.id },
        { entityId: deniedRequest.id },
        { entityId: ids.organization },
        { entityId: PLATFORM_USER_DIRECTORY_RESOURCE_ID },
      ],
      order: { occurredAt: 'ASC' },
    });
    const actions = auditRows.map((row) => row.action);
    for (const action of [
      'platform.sensitive_access.requested',
      'platform.sensitive_access.approved',
      'platform.sensitive_access.used',
      'platform.sensitive_access.denied',
      'platform.sensitive_access.revoked',
    ]) assert.ok(actions.includes(action), `Expected persisted audit action: ${action}`);

    const usedAudit = auditRows.find((row) => row.action === 'platform.sensitive_access.used');
    assert.equal(usedAudit?.actorUserId, ids.requester);
    assert.equal(usedAudit?.metadata?.grantId, request.id);
    assert.equal(usedAudit?.metadata?.caseReference, 'CI-PRIVATE-ACCESS-001');

    console.log('PASS: private evidence grants require an independent decision; self-approval is rejected.');
    console.log('PASS: active grants are bound to the exact requester, resource and organization.');
    console.log('PASS: revocation and expiry deny subsequent private-record access.');
    console.log('PASS: denied, approved, requested, used and revoked decisions persist their audit events.');
  } finally {
    await dataSource.destroy();
  }
}

run().catch((error) => {
  process.stderr.write(String(error?.stack ?? error) + '\n');
  process.exitCode = 1;
});
