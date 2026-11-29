import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import dataSource from '../src/database/data-source';
import { IsNull } from 'typeorm';
import { PlatformAuditLog } from '../src/audit/entities/platform-audit-log.entity';
import { User, UserApprovalStatus, UserStatus } from '../src/identity/entities/user.entity';
import { PlatformGovernanceState } from '../src/platform-governance/entities/platform-governance-state.entity';
import { PlatformOwnerSuccession, SuccessionStatus } from '../src/platform-governance/entities/platform-owner-succession.entity';
import { PlatformRole, PlatformRoleName } from '../src/platform-governance/entities/platform-role.entity';
import { PlatformOwnerSuccessionService } from '../src/platform-governance/platform-owner-succession.service';
import { PlatformSuccessionExecutor } from '../src/platform-governance/platform-succession-executor';

const successorId = randomUUID();

async function createApprovedUser(id: string, label: string) {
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

async function expectProtectedMutationDenied(operation: Promise<unknown>, label: string) {
  await assert.rejects(operation, (error: unknown) => {
    const failure = error as { code?: string; driverError?: { code?: string } };
    return (failure?.driverError?.code ?? failure?.code) === '42501';
  }, label);
}

async function run() {
  assert.equal(process.env.CI, 'true', 'This integration test must run only against a disposable CI database.');
  await dataSource.initialize();

  const stateRepository = dataSource.getRepository(PlatformGovernanceState);
  const roleRepository = dataSource.getRepository(PlatformRole);
  const successionRepository = dataSource.getRepository(PlatformOwnerSuccession);
  const auditRepository = dataSource.getRepository(PlatformAuditLog);
  const successionExecutor = new PlatformSuccessionExecutor(
    process.env.SUCCESSION_DATABASE_URL ?? process.env.DATABASE_URL!,
  );

  try {
    // The preceding private-record integration probe establishes an approved
    // Global Administrator identity. Reuse that existing appointment rather
    // than creating another owner or invoking the one-time bootstrap path.
    const existingOwnerRole = await roleRepository.findOneBy({
      role: PlatformRoleName.GLOBAL_ADMINISTRATOR,
      revokedAt: IsNull(),
    });
    assert.ok(existingOwnerRole, 'The disposable integration database must provide its existing Global Administrator fixture.');
    const ownerId = existingOwnerRole.userId;
    const existingOwner = await dataSource.getRepository(User).findOneByOrFail({ id: ownerId });
    assert.equal(existingOwner.status, UserStatus.ACTIVE);
    assert.equal(existingOwner.approvalStatus, UserApprovalStatus.APPROVED);

    await createApprovedUser(successorId, 'Protected Succession Integration Successor');

    // The prior access-control probe seeds the active appointment but not the
    // one-time bootstrap metadata. Complete only the disposable test fixture's
    // governance state; do not create a user/role or call bootstrap.
    const governanceState = await stateRepository.findOneByOrFail({ id: 1 });
    assert.ok(
      governanceState.currentOwnerUserId === null || governanceState.currentOwnerUserId === ownerId,
      'Current-owner pointer must not conflict with the existing active appointment.',
    );
    assert.ok(
      governanceState.initialOwnerUserId === null || governanceState.initialOwnerUserId === ownerId,
      'Initial-owner reference must not conflict with the existing active appointment.',
    );
    governanceState.bootstrapCompletedAt ??= existingOwnerRole.assignedAt ?? new Date();
    governanceState.initialOwnerUserId ??= ownerId;
    governanceState.currentOwnerUserId ??= ownerId;
    await stateRepository.save(governanceState);

    // Even the isolated migration principal must not directly change or add
    // owner records after the one-time bootstrap state has been established.
    await expectProtectedMutationDenied(
      dataSource.query(
        'UPDATE platform_governance_state SET current_owner_user_id = $1 WHERE id = 1',
        [successorId],
      ),
      'Migration principal must not directly replace the current owner.',
    );
    await expectProtectedMutationDenied(
      dataSource.query(
        'UPDATE platform_roles SET revoked_at = now() WHERE id = $1',
        [existingOwnerRole.id],
      ),
      'Migration principal must not directly revoke the Global Administrator appointment.',
    );
    await expectProtectedMutationDenied(
      dataSource.query(
        `INSERT INTO platform_owner_successions
           (succession_type, status, initiated_by_user_id, outgoing_owner_user_id,
            proposed_successor_user_id, approved_by_user_id, reason)
         VALUES ('routine', 'approved', $1, $1, $2, $1, 'direct migration SQL attempt')`,
        [ownerId, successorId],
      ),
      'Migration principal must not directly create a succession case.',
    );

    const service = new PlatformOwnerSuccessionService(dataSource, successionExecutor);
    const invitation = await service.initiateRoutineSuccession(
      ownerId,
      successorId,
      'CI verified planned voluntary succession.',
    );

    assert.equal(invitation.status, SuccessionStatus.APPROVED);
    assert.equal(typeof invitation.id, 'string');
    const invitationId = invitation.id as string;
    const ownerBeforeAcceptance = await stateRepository.findOneByOrFail({ id: 1 });
    assert.equal(ownerBeforeAcceptance.currentOwnerUserId, ownerId);
    assert.equal(await roleRepository.count({
      where: { role: PlatformRoleName.GLOBAL_ADMINISTRATOR, revokedAt: IsNull() },
    }), 1, 'Initiation must not change the active Global Administrator.');

    await assert.rejects(
      service.acceptRoutineSuccession(ownerId, invitationId),
      /Only the named successor can accept this invitation/,
    );

    const result = await service.acceptRoutineSuccession(successorId, invitationId);
    assert.deepEqual(result, {
      successionId: invitation.id,
      status: SuccessionStatus.COMPLETED,
      currentGlobalAdministratorUserId: successorId,
    });

    const [ownerRole, successorRole, finalState, completed, activeOwnerCount] = await Promise.all([
      roleRepository.findOneBy({ userId: ownerId, role: PlatformRoleName.GLOBAL_ADMINISTRATOR }),
      roleRepository.findOneBy({ userId: successorId, role: PlatformRoleName.GLOBAL_ADMINISTRATOR }),
      stateRepository.findOneByOrFail({ id: 1 }),
      successionRepository.findOneByOrFail({ id: invitationId }),
      roleRepository.count({ where: { role: PlatformRoleName.GLOBAL_ADMINISTRATOR, revokedAt: IsNull() } }),
    ]);

    assert.ok(ownerRole?.revokedAt, 'Outgoing Global Administrator appointment must be retired.');
    assert.equal(successorRole?.revokedAt, null, 'Successor Global Administrator appointment must be active.');
    assert.equal(finalState.currentOwnerUserId, successorId, 'Current-owner pointer must move to the accepted successor.');
    assert.equal(finalState.initialOwnerUserId, ownerId, 'Original bootstrap identity must remain immutable.');
    assert.equal(completed.status, SuccessionStatus.COMPLETED);
    assert.ok(completed.acceptedAt);
    assert.ok(completed.completedAt);
    assert.equal(activeOwnerCount, 1, 'Exactly one active Global Administrator must remain.');

    const audits = await auditRepository.find({
      where: { entityId: invitationId },
      order: { occurredAt: 'ASC' },
    });
    assert.ok(audits.some((entry) => entry.action === 'platform.global_administrator.succession.initiated'));
    const completionAudit = audits.find((entry) => entry.action === 'platform.global_administrator.succession.completed');
    assert.ok(completionAudit, 'Completed transfer must persist its audit event.');
    assert.equal(completionAudit?.actorUserId, successorId);
    assert.equal(completionAudit?.metadata?.assetManagerGranted, false);

    console.log('PASS: routine succession initiation leaves the original Global Administrator active until successor acceptance.');
    console.log('PASS: only the named successor can complete the transfer.');
    console.log('PASS: role retirement, successor appointment, current-owner pointer, completion and audit persist atomically.');
    console.log('PASS: the original bootstrap owner reference remains unchanged and exactly one active Global Administrator remains.');
  } finally {
    // CI owns a disposable database. Preserve the completed succession and its
    // audit evidence as a coherent final state; do not rewrite append-only history.
    await successionExecutor.close();
    await dataSource.destroy();
  }
}

run().catch((error) => {
  process.stderr.write(String(error?.stack ?? error) + '\n');
  process.exitCode = 1;
});
