import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Grants the operational Asset Manager the ability to maintain ordinary
 * organization profile details. Founding Owner governance appointments do
 * not receive this operational permission.
 */
export class AddOrganizationProfileManagementPermission1796400000000
  implements MigrationInterface {
  name = 'AddOrganizationProfileManagementPermission1796400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO "permissions" ("key", "name", "description", "scope")
      VALUES (
        'organization.profile.manage',
        'Manage organization profile',
        'Maintain ordinary organization display, contact, website, description and location details. Legal identity, tax identifiers, ownership and approval records remain protected.',
        'organization'
      )
      ON CONFLICT ("key") DO UPDATE
      SET "name" = EXCLUDED."name",
          "description" = EXCLUDED."description",
          "scope" = EXCLUDED."scope"
    `);
    await queryRunner.query(`
      INSERT INTO "organization_role_permissions" ("role_id", "permission_id")
      SELECT r.id, p.id
      FROM "organization_roles" r
      CROSS JOIN "permissions" p
      WHERE r.organization_id IS NULL
        AND r.key = 'asset_manager'
        AND p.key = 'organization.profile.manage'
      ON CONFLICT ("role_id", "permission_id") DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM "organization_role_permissions" rp
      USING "organization_roles" r, "permissions" p
      WHERE rp.role_id = r.id
        AND rp.permission_id = p.id
        AND r.organization_id IS NULL
        AND r.key = 'asset_manager'
        AND p.key = 'organization.profile.manage'
    `);
    const assigned = await queryRunner.query(`
      SELECT COUNT(*)::int AS count
      FROM "organization_role_permissions" rp
      INNER JOIN "permissions" p ON p.id = rp.permission_id
      WHERE p.key = 'organization.profile.manage'
    `) as Array<{ count: number }>;
    if (Number(assigned[0]?.count ?? 0) > 0) {
      throw new Error('Cannot roll back organization profile permission while custom role assignments reference it.');
    }
    await queryRunner.query(`DELETE FROM "permissions" WHERE "key" = 'organization.profile.manage'`);
  }
}
