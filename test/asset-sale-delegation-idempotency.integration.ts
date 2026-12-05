import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import dataSource from '../src/database/data-source';
import { AssetSaleDelegationsService } from '../src/assets/asset-sale-delegations.service';
import { AssetSaleDelegation, AssetSaleDelegationAction } from '../src/assets/entities/asset-sale-delegation.entity';
import { AssetParty, AssetPartyType } from '../src/assets/entities/asset-party.entity';
import { Asset, AssetStatus } from '../src/assets/entities/asset.entity';
import { Organization, OrganizationStatus } from '../src/organizations/entities/organization.entity';
import { User, UserApprovalStatus, UserStatus } from '../src/identity/entities/user.entity';
import { PlatformAuditLog } from '../src/audit/entities/platform-audit-log.entity';

const ids = {
  users: [randomUUID(), randomUUID()],
  organization: randomUUID(),
  assets: [randomUUID(), randomUUID()],
  parties: [randomUUID(), randomUUID()],
};

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function seed() {
  const users = dataSource.getRepository(User);
  for (let index = 0; index < ids.users.length; index++) {
    await users.save(users.create({
      id: ids.users[index],
      fullName: `Sale Delegation Idempotency User ${index + 1}`,
      email: `sale-delegation-idempotency-${ids.users[index]}@assetpass.test`,
      passwordHash: 'integration-test-hash',
      status: UserStatus.ACTIVE,
      approvalStatus: UserApprovalStatus.APPROVED,
      emailVerificationRequired: false,
      isFoundingAssetManager: false,
      deactivatedAt: null,
    }));
  }

  const organizations = dataSource.getRepository(Organization);
  await organizations.save(organizations.create({
    id: ids.organization,
    displayName: `Sale Delegation Idempotency Org ${ids.organization.slice(0, 8)}`,
    category: 'company',
    contactEmail: `sale-delegation-org-${ids.organization}@assetpass.test`,
    countryCode: 'KE',
    status: OrganizationStatus.ACTIVE,
    createdByUserId: ids.users[0],
  }));

  const assets = dataSource.getRepository(Asset);
  for (let index = 0; index < ids.assets.length; index++) {
    await assets.save(assets.create({
      id: ids.assets[index],
      assetpassId: `AP-CI-IDEMP-${randomUUID()}`,
      organizationId: ids.organization,
      name: `Idempotency test asset ${index + 1}`,
      conditionLabel: 'good',
      registeredByUserId: ids.users[0],
      status: AssetStatus.ACTIVE,
    }));
  }

  const parties = dataSource.getRepository(AssetParty);
  await parties.save([
    parties.create({
      id: ids.parties[0],
      partyType: AssetPartyType.ORGANIZATION,
      userId: null,
      organizationId: ids.organization,
      externalAssetPartyId: null,
      isAssetpassPlatformParty: false,
    }),
    parties.create({
      id: ids.parties[1],
      partyType: AssetPartyType.INDIVIDUAL,
      userId: ids.users[1],
      organizationId: null,
      externalAssetPartyId: null,
      isAssetpassPlatformParty: false,
    }),
  ]);
}

function delegationFixture(assetId: string) {
  const repository = dataSource.getRepository(AssetSaleDelegation);
  return repository.create({
    organizationId: ids.organization,
    assetId,
    organizationPartyId: ids.parties[0],
    delegatePartyId: ids.parties[1],
    action: AssetSaleDelegationAction.LIST_FOR_SALE,
    effectiveAt: new Date(Date.now() + 60_000),
    expiresAt: new Date(Date.now() + 86_400_000),
    grantedByUserId: ids.users[0],
    reason: 'CI idempotency integration fixture',
    evidenceReference: null,
    revokedAt: null,
    revokedByUserId: null,
    revocationReason: null,
  });
}

async function writeAudit(manager: any, actorUserId: string, entityId: string, requestId: string) {
  await manager.getRepository(PlatformAuditLog).save({
    actorUserId,
    action: 'organization.asset.sale_delegation.created',
    entityType: 'asset_sale_delegation',
    entityId,
    outcome: 'success',
    reason: 'CI idempotency integration fixture',
    requestId,
    sourceIp: null,
    userAgent: null,
    metadata: { integrationTest: true },
  });
}

async function cleanup() {
  if (!dataSource.isInitialized) return;
  await dataSource.query(
    'DELETE FROM platform_audit_logs WHERE request_id LIKE $1',
    ['idempotency-test:%'],
  );
  await dataSource.query('DELETE FROM asset_sale_delegation_idempotency WHERE actor_user_id = ANY($1::uuid[])', [ids.users]);
  await dataSource.query('DELETE FROM asset_sale_delegations WHERE asset_id = ANY($1::uuid[])', [ids.assets]);
  await dataSource.query('DELETE FROM asset_parties WHERE id = ANY($1::uuid[])', [ids.parties]);
  await dataSource.query('DELETE FROM assets WHERE id = ANY($1::uuid[])', [ids.assets]);
  await dataSource.query('DELETE FROM organizations WHERE id = $1', [ids.organization]);
  await dataSource.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [ids.users]);
}

async function run() {
  assert.equal(process.env.CI, 'true', 'This integration test must run only against a disposable CI database.');
  await dataSource.initialize();
  const service = new AssetSaleDelegationsService(dataSource);
  const begin = Reflect.get(service, 'beginIdempotentMutation').bind(service) as (...args: any[]) => Promise<any>;
  const complete = Reflect.get(service, 'completeIdempotentMutation').bind(service) as (...args: any[]) => Promise<void>;

  try {
    await seed();

    const rawKey = `idempotency-${randomUUID()}`;
    const requestHash = hash({ delegateUserId: ids.users[1], reason: 'same command' });
    const requestId = `idempotency-test:${rawKey}`;
    const response = { delegationId: randomUUID(), status: 'created' };

    const executeDuplicate = () => dataSource.transaction(async (manager) => {
      const started = await begin(
        manager, ids.users[0], ids.organization, ids.assets[0],
        'grant', 'new', rawKey, requestHash,
      );
      if (started.replayed) return { replayed: true, response: started.response };

      // Keep the first transaction open long enough for the competing request
      // to contend on the same transaction-scoped PostgreSQL advisory lock.
      await pause(100);
      const delegation = await manager.getRepository(AssetSaleDelegation).save(
        manager.getRepository(AssetSaleDelegation).create(delegationFixture(ids.assets[0])),
      );
      await writeAudit(manager, ids.users[0], delegation.id, requestId);
      const completedResponse = { delegationId: delegation.id, status: 'created' };
      await complete(manager, started.recordId, completedResponse);
      return { replayed: false, response: completedResponse };
    });

    const duplicateResults = await Promise.all([executeDuplicate(), executeDuplicate()]);
    assert.equal(duplicateResults.filter((result) => result.replayed).length, 1,
      'Exactly one concurrent request must replay the committed response.');
    assert.equal(duplicateResults.filter((result) => !result.replayed).length, 1,
      'Exactly one concurrent request must perform the mutation.');
    const delegationCount = await dataSource.getRepository(AssetSaleDelegation).countBy({ assetId: ids.assets[0] });
    assert.equal(delegationCount, 1, 'Concurrent same-key requests must create exactly one delegation.');
    const auditCount = await dataSource.getRepository(PlatformAuditLog).countBy({
      action: 'organization.asset.sale_delegation.created',
      requestId,
    });
    assert.equal(auditCount, 1, 'Concurrent same-key requests must write exactly one audit event.');

    await assert.rejects(
      dataSource.transaction((manager) => begin(
        manager, ids.users[0], ids.organization, ids.assets[0],
        'grant', 'new', rawKey, hash({ delegateUserId: ids.users[1], reason: 'different command' }),
      )),
      /already used with a different request payload/,
      'Reusing a completed key with a different payload must conflict.',
    );

    const isolated = await dataSource.transaction(async (manager) => {
      const started = await begin(
        manager, ids.users[1], ids.organization, ids.assets[0],
        'grant', 'new', rawKey, requestHash,
      );
      assert.equal(started.replayed, false, 'The same raw key used by another actor must have an independent scope.');
      await complete(manager, started.recordId, { status: 'actor-scoped' });
      return started;
    });
    assert.equal(isolated.replayed, false);

    const rollbackKey = `idempotency-rollback-${randomUUID()}`;
    const rollbackRequestId = `idempotency-test:${rollbackKey}`;
    await assert.rejects(
      dataSource.transaction(async (manager) => {
        const started = await begin(
          manager, ids.users[0], ids.organization, ids.assets[1],
          'grant', 'new', rollbackKey, requestHash,
        );
        const delegation = await manager.getRepository(AssetSaleDelegation).save(
          manager.getRepository(AssetSaleDelegation).create(delegationFixture(ids.assets[1])),
        );
        await writeAudit(manager, ids.users[0], delegation.id, rollbackRequestId);
        await complete(manager, started.recordId, { delegationId: delegation.id, status: 'created' });
        throw new Error('intentional idempotency transaction rollback');
      }),
      /intentional idempotency transaction rollback/,
    );

    const rollbackKeyHash = createHash('sha256').update(rollbackKey).digest('hex');
    const rollbackRecords = await dataSource.query(
      'SELECT id FROM asset_sale_delegation_idempotency WHERE key_hash = $1',
      [rollbackKeyHash],
    );
    assert.equal(rollbackRecords.length, 0, 'Rollback must remove the pending idempotency row.');
    assert.equal(await dataSource.getRepository(AssetSaleDelegation).countBy({ assetId: ids.assets[1] }), 0,
      'Rollback must remove the delegation mutation.');
    assert.equal(await dataSource.getRepository(PlatformAuditLog).countBy({ requestId: rollbackRequestId }), 0,
      'Rollback must remove the audit event.');

    console.log('PASS: PostgreSQL duplicate-key serialization, payload mismatch, actor scope and transaction rollback.');
  } finally {
    await cleanup();
    await dataSource.destroy();
  }
}

run().catch((error) => {
  process.stderr.write(String(error?.stack ?? error) + '\n');
  process.exitCode = 1;
});
