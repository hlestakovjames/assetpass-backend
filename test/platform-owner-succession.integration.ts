import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import dataSource from '../src/database/data-source';
import { PlatformAuditLog } from '../src/audit/entities/platform-audit-log.entity';
import { User, UserApprovalStatus, UserStatus } from '../src/identity/entities/user.entity';
import { PlatformGovernanceState } from '../src/platform-governance/entities/platform-governance-state.entity';
import { PlatformOwnerSuccession, SuccessionStatus } from '../src/platform-governance/entities/platform-owner-succession.entity';
import { PlatformRole, PlatformRoleName } from '../src/platform-governance/entities/platform-role.entity';
import { PlatformOwnerSuccessionService } from '../src/platform-governance/platform-owner-succession.service';

const ownerId = randomUUID();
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

async function run() {
  assert.equal(process.env.CI, 'true', 'This integration test must run only against a disposable CI database.');
  await dataSource.initialize();

  const stateRepository = dataSource.getRepository(PlatformGovernanceState);
  const roleRepository = dataSource.getRepository(PlatformRole);
  const successionRepository = dataSource.getRepository(PlatformOwnerSuccession);
  const auditRepository = dataSource.getRepository(PlatformAuditLog);
  const previousState = await stateRepository.findOneBy({ id: 1 });
  let successionId: string | null = null;

  try {
    const existingOwners = await roleRepository.count({
      where: { role: PlatformRoleName.GLOBAL_ADMINISTRATOR, revokedAt: null },
    });
    assert.equal(existingOwners, 0, 'Disposable integration database must not contain an existing Global Administrator.');

    await createApprovedUser(ownerId, 'Protected Succession Integration Owner');
    await createApprovedUser(successorId, 'Protected Succession Integration Successor');

    await roleRepository.save(roleRepository.create({
      userId: ownerId,
      role: PlatformRoleName.GLOBAL_ADMINISTRATOR,
      assignedByUserId: null,
      revokedAt: null,
      reason: 'Isolated CI governance fixture.',
    }));

    await stateRepository.save(stateRepository.create({
      id: 1,
      bootstrapCompletedAt: new Date(),
      initialOwnerUserId: ownerId,
      currentOwnerUserId: ownerId,
    }));

    const service = new PlatformOwnerSuccessionService(dataSource);
    const invitation = await service.initiateRoutineSuccession(
      ownerId,
      successorId,
      'CI verified planned voluntary succession.',
    );
    successionId = invitation.id;

    assert.equal(invitation.status, SuccessionStatus.APPROVED);
    const ownerBeforeAcceptance = await stateRepository.findOneByOrFail({ id: 1 });
    assert.equal(ownerBeforeAcceptance.currentOwnerUserId, ownerId);
    assert.equal(await roleRepository.count({
      where: { role: PlatformRoleName.GLOBAL_ADMINISTRATOR, revokedAt: null },
    }), 1, 'Initiation must not change the active Global Administrator.');

    await assert.rejects(
      service.acceptRoutineSuccession(ownerId, invitation.id),
      /Only the named successor can accept this invitation/,
    );

    const result = await service.acceptRoutineSuccession(successorId, invitation.id);
    assert.deepEqual(result, {
      successionId: invitation.id,
      status: SuccessionStatus.COMPLETED,
      currentGlobalAdministratorUserId: successorId,
    });

    const [ownerRole, successorRole, finalState, completed, activeOwnerCount] = await Promise.all([
      roleRepository.findOneBy({ userId: ownerId, role: PlatformRoleName.GLOBAL_ADMINISTRATOR }),
      roleRepository.findOneBy({ userId: successorId, role: PlatformRoleName.GLOBAL_ADMINISTRATOR }),
      stateRepository.findOneByOrFail({ id: 1 }),
      successionRepository.findOneByOrFail({ id: invitation.id }),
      roleRepository.count({ where: { role: PlatformRoleName.GLOBAL_ADMINISTRATOR, revokedAt: null } }),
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
      where: { entityId: invitation.id },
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
    if (successionId) {
      await auditRepository.delete({ entityId: successionId });
      await successionRepository.delete({ id: successionId });
    }
    await roleRepository.delete({ userId: ownerId });
    await roleRepository.delete({ userId: successorId });
    if (previousState) {
      await stateRepository.save(previousState);
    } else {
      await stateRepository.delete({ id: 1 });
    }
    await dataSource.getRepository(User).delete([ownerId, successorId]);
    await dataSource.destroy();
  }
}

run().catch((error) => {
  process.stderr.write(String(error?.stack ?? error) + '\n');
  process.exitCode = 1;
});
