import { MigrationInterface, QueryRunner } from 'typeorm';

const OWNED_PERMISSION_TABLE = 'assetpass_migration_owned_permissions_1797200000000';

export class RegisterOrganizationSaleDelegationPermission1797200000000 implements MigrationInterface {
  name = 'RegisterOrganizationSaleDelegationPermission1797200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Track only a row inserted by this migration. If the permission already
    // exists, rollback must leave that pre-existing catalogue row untouched.
    await queryRunner.query(`
      CREATE TABLE "${OWNED_PERMISSION_TABLE}" (
        "permission_id" uuid PRIMARY KEY REFERENCES "permissions"("id") ON DELETE CASCADE
      )
    `);

    const inserted = await queryRunner.query(`
      INSERT INTO "permissions" ("key", "name", "description", "scope")
      VALUES (
        'organization.assets.sale-delegation.manage',
        'Manage asset sale delegations',
        'Create, amend and revoke asset-specific sale delegations for the organisation. This permission does not grant ownership, custody, Marketplace participation or permission to grant this permission to another role.',
        'organization'
      )
      ON CONFLICT ("key") DO NOTHING
      RETURNING "id"
    `);

    if (inserted.length) {
      await queryRunner.query(`
        INSERT INTO "${OWNED_PERMISSION_TABLE}" ("permission_id")
        VALUES ($1)
      `, [inserted[0].id]);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const ownership = await queryRunner.query(`
      SELECT "permission_id" FROM "${OWNED_PERMISSION_TABLE}"
      LIMIT 1
    `);
    if (ownership.length) {
      const grants = await queryRunner.query(`
        SELECT 1 FROM "organization_role_permissions"
        WHERE "permission_id" = $1
        LIMIT 1
      `, [ownership[0].permission_id]);
      if (grants.length) {
        throw new Error('Cannot remove sale-delegation management permission while organization role grants reference it.');
      }

      await queryRunner.query(`
        DELETE FROM "permissions"
        WHERE "id" = $1
      `, [ownership[0].permission_id]);
    }

    await queryRunner.query(`DROP TABLE "${OWNED_PERMISSION_TABLE}"`);
  }
}
