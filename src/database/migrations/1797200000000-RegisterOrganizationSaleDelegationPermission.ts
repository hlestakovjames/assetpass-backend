import { MigrationInterface, QueryRunner } from 'typeorm';

export class RegisterOrganizationSaleDelegationPermission1797200000000 implements MigrationInterface {
  name = 'RegisterOrganizationSaleDelegationPermission1797200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO "permissions" ("key", "name", "description", "scope")
      VALUES (
        'organization.assets.sale-delegation.manage',
        'Manage asset sale delegations',
        'Create, amend and revoke asset-specific sale delegations for the organisation. This permission does not grant ownership, custody, Marketplace participation or permission to grant this permission to another role.',
        'organization'
      )
      ON CONFLICT ("key") DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const permission = await queryRunner.query(`
      SELECT "id" FROM "permissions"
      WHERE "key" = 'organization.assets.sale-delegation.manage'
      LIMIT 1
    `);
    if (!permission.length) return;

    const grants = await queryRunner.query(`
      SELECT 1 FROM "organization_role_permissions"
      WHERE "permission_id" = $1
      LIMIT 1
    `, [permission[0].id]);
    if (grants.length) {
      throw new Error('Cannot remove sale-delegation management permission while organization role grants reference it.');
    }

    await queryRunner.query(`
      DELETE FROM "permissions"
      WHERE "id" = $1
    `, [permission[0].id]);
  }
}
