import { MigrationInterface, QueryRunner } from 'typeorm';

export class ExpandPermissionScopeForMarketplace1796900000000
  implements MigrationInterface {
  name = 'ExpandPermissionScopeForMarketplace1796900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Convert the closed PostgreSQL enum to a constrained string so future
    // application scopes can be introduced without unsafe enum-value use
    // inside a multi-migration transaction.
    await queryRunner.query(`
      ALTER TABLE "permissions"
      ALTER COLUMN "scope" TYPE varchar(20)
      USING "scope"::text
    `);
    await queryRunner.query(`
      ALTER TABLE "permissions"
      ADD CONSTRAINT "CHK_permissions_scope"
      CHECK ("scope" IN ('platform', 'organization', 'personal', 'marketplace'))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const marketplacePermissions = await queryRunner.query(`
      SELECT "key" FROM "permissions" WHERE "scope" = 'marketplace' LIMIT 1
    `);
    if (marketplacePermissions.length) {
      throw new Error(
        'Cannot remove the Marketplace permission scope while Marketplace permissions remain registered.',
      );
    }

    await queryRunner.query('ALTER TABLE "permissions" DROP CONSTRAINT IF EXISTS "CHK_permissions_scope"');
    await queryRunner.query(`
      ALTER TABLE "permissions"
      ALTER COLUMN "scope" TYPE "permission_scope"
      USING "scope"::"permission_scope"
    `);
  }
}
