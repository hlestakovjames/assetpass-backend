import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import dataSource from '../src/database/data-source';
import { MapLegacyPlatformRolesToGlobalAdministrator1794900000000 } from '../src/database/migrations/1794900000000-MapLegacyPlatformRolesToGlobalAdministrator';

async function run() {
  assert.equal(process.env.CI, 'true', 'This migration continuity probe must run only against disposable CI PostgreSQL.');
  await dataSource.initialize();
  const queryRunner = dataSource.createQueryRunner();
  await queryRunner.connect();
  await queryRunner.startTransaction();
  try {
    const userId = randomUUID();
    const roleId = randomUUID();
    const email = `role-continuity-${userId}@example.test`;

    // Recreate the legacy pre-migration state inside a transaction. The
    // database-boundary trigger is disabled only for this isolated migration
    // simulation because the real role-name migration runs before that trigger
    // is introduced in the ordered migration chain.
    await queryRunner.query(
      'ALTER TABLE platform_roles DISABLE TRIGGER trg_protect_global_administrator_role',
    );
    await queryRunner.query(
      'ALTER TABLE platform_roles DROP CONSTRAINT IF EXISTS "CHK_platform_roles_role"',
    );
    await queryRunner.query(
      `INSERT INTO users (id, full_name, email, password_hash, status, approval_status)
       VALUES ($1, 'Legacy Platform Owner Fixture', $2, 'ci-fixture-hash', 'active', 'approved')`,
      [userId, email],
    );
    await queryRunner.query(
      `INSERT INTO platform_roles (id, user_id, role, assigned_by_user_id, reason)
       VALUES ($1, $2, 'Platform Owner', NULL, 'Legacy role migration continuity fixture')`,
      [roleId, userId],
    );

    const permission = await queryRunner.query(
      `SELECT id FROM permissions
       WHERE key = 'platform.users.review' AND scope = 'platform'
       LIMIT 1`,
    ) as Array<{ id: string }>;
    assert.equal(permission.length, 1, 'Expected the existing platform permission catalogue fixture.');

    const grantRows = await queryRunner.query(
      `INSERT INTO platform_role_permissions (platform_role_id, permission_id, granted_by_user_id)
       VALUES ($1, $2, $3)
       RETURNING id, platform_role_id, permission_id, granted_by_user_id, granted_at`,
      [roleId, permission[0].id, userId],
    ) as Array<{
      id: string;
      platform_role_id: string;
      permission_id: string;
      granted_by_user_id: string;
      granted_at: Date;
    }>;
    const grantBefore = grantRows[0];
    const roleBefore = await queryRunner.query(
      'SELECT id, user_id, assigned_at, revoked_at FROM platform_roles WHERE id = $1',
      [roleId],
    ) as Array<{ id: string; user_id: string; assigned_at: Date; revoked_at: Date | null }>;
    assert.equal(roleBefore.length, 1);

    const migration = new MapLegacyPlatformRolesToGlobalAdministrator1794900000000();
    await migration.up(queryRunner);

    const converted = await queryRunner.query(
      'SELECT id, user_id, role, assigned_at, revoked_at FROM platform_roles WHERE id = $1',
      [roleId],
    ) as Array<{ id: string; user_id: string; role: string; assigned_at: Date; revoked_at: Date | null }>;
    assert.equal(converted.length, 1);
    assert.equal(converted[0].id, roleBefore[0].id);
    assert.equal(converted[0].user_id, userId);
    assert.equal(converted[0].role, 'Global Administrator');
    assert.equal(converted[0].assigned_at.toISOString(), roleBefore[0].assigned_at.toISOString());
    assert.equal(converted[0].revoked_at, null);

    const grantAfter = await queryRunner.query(
      `SELECT id, platform_role_id, permission_id, granted_by_user_id, granted_at
       FROM platform_role_permissions WHERE id = $1`,
      [grantBefore.id],
    ) as typeof grantRows;
    assert.equal(grantAfter.length, 1);
    assert.equal(grantAfter[0].id, grantBefore.id);
    assert.equal(grantAfter[0].platform_role_id, roleId);
    assert.equal(grantAfter[0].permission_id, grantBefore.permission_id);
    assert.equal(grantAfter[0].granted_by_user_id, userId);
    assert.equal(grantAfter[0].granted_at.toISOString(), grantBefore.granted_at.toISOString());

    await migration.down(queryRunner);
    const restored = await queryRunner.query(
      'SELECT id, user_id, role FROM platform_roles WHERE id = $1',
      [roleId],
    ) as Array<{ id: string; user_id: string; role: string }>;
    assert.deepEqual(restored, [{ id: roleId, user_id: userId, role: 'Platform Owner' }]);

    const grantRestored = await queryRunner.query(
      'SELECT id, platform_role_id, permission_id FROM platform_role_permissions WHERE id = $1',
      [grantBefore.id],
    ) as Array<{ id: string; platform_role_id: string; permission_id: string }>;
    assert.equal(grantRestored.length, 1);
    assert.equal(grantRestored[0].id, grantBefore.id);
    assert.equal(grantRestored[0].platform_role_id, roleId);
    assert.equal(grantRestored[0].permission_id, grantBefore.permission_id);

    console.log('PASS: legacy Platform Owner is renamed in place to Global Administrator; user/role IDs, assignment timestamp and exact permission-grant row remain unchanged.');
    console.log('PASS: role-name migration rollback restores the legacy label without losing or replacing permission grants.');
  } finally {
    await queryRunner.rollbackTransaction();
    await queryRunner.release();
    await dataSource.destroy();
  }
}

run().catch((error) => {
  process.stderr.write(String(error?.stack ?? error) + '\n');
  process.exitCode = 1;
});
