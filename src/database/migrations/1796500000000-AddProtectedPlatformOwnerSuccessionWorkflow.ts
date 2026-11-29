import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddProtectedPlatformOwnerSuccessionWorkflow1796500000000
  implements MigrationInterface
{
  name = 'AddProtectedPlatformOwnerSuccessionWorkflow1796500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "platform_governance_state"
      ADD COLUMN "current_owner_user_id" uuid
      REFERENCES "users"("id") ON DELETE RESTRICT
    `);

    await queryRunner.query(`
      UPDATE "platform_governance_state" state
      SET "current_owner_user_id" = role."user_id"
      FROM "platform_roles" role
      WHERE state."id" = 1
        AND role."role" = 'Global Administrator'
        AND role."revoked_at" IS NULL
    `);

    const ownerCount = (await queryRunner.query(`
      SELECT COUNT(*)::int AS count
      FROM "platform_roles"
      WHERE "role" = 'Global Administrator'
        AND "revoked_at" IS NULL
    `)) as Array<{ count: number }>;

    if (Number(ownerCount[0]?.count ?? 0) > 1) {
      throw new Error('Protected succession migration found multiple active Global Administrators.');
    }

    await queryRunner.query(`
      ALTER TABLE "platform_owner_successions"
      ADD COLUMN "accepted_at" timestamptz
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_platform_owner_succession_pending"
      ON "platform_owner_successions" ("succession_type")
      WHERE "status" IN ('pending', 'approved')
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const completed = (await queryRunner.query(`
      SELECT COUNT(*)::int AS count
      FROM "platform_owner_successions"
      WHERE "status" = 'completed'
    `)) as Array<{ count: number }>;

    if (Number(completed[0]?.count ?? 0) > 0) {
      throw new Error('Cannot roll back protected platform succession after completed governance transfers.');
    }

    await queryRunner.query(`DROP INDEX "uq_platform_owner_succession_pending"`);
    await queryRunner.query(`ALTER TABLE "platform_owner_successions" DROP COLUMN "accepted_at"`);
    await queryRunner.query(`ALTER TABLE "platform_governance_state" DROP COLUMN "current_owner_user_id"`);
  }
}
