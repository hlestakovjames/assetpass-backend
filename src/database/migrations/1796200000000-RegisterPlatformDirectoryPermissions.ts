import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Registers platform permission keys already enforced by the delegated
 * platform user and organization directory controllers.
 *
 * These permissions do not bypass the independent purpose-bound sensitive
 * access grant required for private directory/evidence access.
 */
export class RegisterPlatformDirectoryPermissions1796200000000
  implements MigrationInterface {
  name = 'RegisterPlatformDirectoryPermissions1796200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO "permissions" ("key", "name", "description", "scope") VALUES
        (
          'platform.users.read',
          'Read platform user directory',
          'View the platform user directory only after the independent purpose-bound user-directory sensitive-access grant is active.',
          'platform'
        ),
        (
          'platform.organizations.read',
          'Read platform organization directory',
          'View the platform organization directory only after the independent purpose-bound organization-directory sensitive-access grant is active.',
          'platform'
        ),
        (
          'platform.organizations.review',
          'Review platform organizations and evidence',
          'Review organization status and evidence only after the independent purpose-bound sensitive-access grant for the relevant resource is active.',
          'platform'
        )
      ON CONFLICT ("key") DO UPDATE
      SET
        "name" = EXCLUDED."name",
        "description" = EXCLUDED."description",
        "scope" = EXCLUDED."scope"
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const assigned = (await queryRunner.query(`
      SELECT COUNT(*)::int AS count
      FROM "platform_role_permissions" rp
      INNER JOIN "permissions" p ON p.id = rp.permission_id
      WHERE p.key IN (
        'platform.users.read',
        'platform.organizations.read',
        'platform.organizations.review'
      )
    `)) as Array<{ count: number }>;

    if (Number(assigned[0]?.count ?? 0) > 0) {
      throw new Error(
        'Cannot roll back platform directory permissions while active or historical role grants reference them.',
      );
    }

    await queryRunner.query(`
      DELETE FROM "permissions"
      WHERE "key" IN (
        'platform.users.read',
        'platform.organizations.read',
        'platform.organizations.review'
      )
    `);
  }
}
