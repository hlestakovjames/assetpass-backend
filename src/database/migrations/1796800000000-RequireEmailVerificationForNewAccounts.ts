import { MigrationInterface, QueryRunner } from 'typeorm';

export class RequireEmailVerificationForNewAccounts1796800000000 implements MigrationInterface {
  name = 'RequireEmailVerificationForNewAccounts1796800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "users"
      ADD COLUMN IF NOT EXISTS "email_verification_required" boolean NOT NULL DEFAULT false
    `);
    await queryRunner.query(`
      UPDATE "users"
      SET "email_verification_required" = true
      WHERE "email_verified_at" IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "users"
      DROP COLUMN IF EXISTS "email_verification_required"
    `);
  }
}
