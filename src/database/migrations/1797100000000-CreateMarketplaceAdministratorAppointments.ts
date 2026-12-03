import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateMarketplaceAdministratorAppointments1797100000000 implements MigrationInterface {
  name = 'CreateMarketplaceAdministratorAppointments1797100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "marketplace_administrator_appointments" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "assigned_by_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "assigned_at" timestamptz NOT NULL DEFAULT now(),
        "revoked_at" timestamptz NULL,
        "reason" text NOT NULL,
        CONSTRAINT "CHK_marketplace_admin_appointment_reason" CHECK (length(btrim("reason")) > 0)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_marketplace_admin_active_user"
      ON "marketplace_administrator_appointments" ("user_id")
      WHERE "revoked_at" IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_marketplace_admin_appointments_assigned_at"
      ON "marketplace_administrator_appointments" ("assigned_at" DESC)
    `);
    await queryRunner.query(`
      CREATE TABLE "marketplace_administrator_permissions" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "appointment_id" uuid NOT NULL REFERENCES "marketplace_administrator_appointments"("id") ON DELETE RESTRICT,
        "permission_id" uuid NOT NULL REFERENCES "permissions"("id") ON DELETE RESTRICT,
        "granted_by_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "granted_at" timestamptz NOT NULL DEFAULT now(),
        "revoked_at" timestamptz NULL,
        "revoked_by_user_id" uuid NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "revocation_reason" text NULL,
        CONSTRAINT "CHK_marketplace_admin_permission_revocation_reason"
          CHECK ("revoked_at" IS NULL OR ("revocation_reason" IS NOT NULL AND length(btrim("revocation_reason")) > 0))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_marketplace_admin_permission_active"
      ON "marketplace_administrator_permissions" ("appointment_id", "permission_id")
      WHERE "revoked_at" IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_marketplace_admin_permissions_permission"
      ON "marketplace_administrator_permissions" ("permission_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const appointments = await queryRunner.query(`
      SELECT "id" FROM "marketplace_administrator_appointments" LIMIT 1
    `);
    if (appointments.length) {
      throw new Error('Cannot roll back Marketplace Administrator appointments after assignment history has been recorded.');
    }
    await queryRunner.query('DROP TABLE "marketplace_administrator_permissions"');
    await queryRunner.query('DROP TABLE "marketplace_administrator_appointments"');
  }
}
