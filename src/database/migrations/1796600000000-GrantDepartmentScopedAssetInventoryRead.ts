import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Department Managers may read only inventory within their active department
 * assignments. The corresponding API enforces that scope for list and detail
 * queries; this grant must not be treated as organization-wide asset access.
 */
export class GrantDepartmentScopedAssetInventoryRead1796600000000
  implements MigrationInterface {
  name = 'GrantDepartmentScopedAssetInventoryRead1796600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const roles = await queryRunner.query(`
      SELECT id FROM "organization_roles"
      WHERE "organization_id" IS NULL
        AND "key" = 'department_manager'
        AND "is_active" = true
    `);
    const permissions = await queryRunner.query(`
      SELECT id FROM "permissions"
      WHERE "key" = 'organization.assets.read'
        AND "scope" = 'organization'
    `);
    if (!roles.length || !permissions.length) {
      throw new Error('Department-scoped asset read requires the system Department Manager role and organization.assets.read permission.');
    }

    await queryRunner.query(`
      INSERT INTO "organization_role_permissions" ("role_id", "permission_id")
      VALUES ($1, $2)
      ON CONFLICT ("role_id", "permission_id") DO NOTHING
    `, [roles[0].id, permissions[0].id]);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM "organization_role_permissions"
      WHERE "role_id" IN (
        SELECT id FROM "organization_roles"
        WHERE "organization_id" IS NULL
          AND "key" = 'department_manager'
      )
      AND "permission_id" IN (
        SELECT id FROM "permissions"
        WHERE "key" = 'organization.assets.read'
          AND "scope" = 'organization'
      )
    `);
  }
}
