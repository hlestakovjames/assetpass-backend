import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddOrganizationMembershipRoleChangedEvent1796300000000
  implements MigrationInterface
{
  name = 'AddOrganizationMembershipRoleChangedEvent1796300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TYPE "organization_membership_event_type"
      ADD VALUE IF NOT EXISTS 'membership_role_changed'
    `);
  }

  public async down(_queryRunner: QueryRunner): Promise<void> {
    // PostgreSQL enum values are intentionally retained on rollback. Removing
    // this value would require rebuilding the enum and could invalidate
    // append-only membership history already recorded with this event type.
  }
}
