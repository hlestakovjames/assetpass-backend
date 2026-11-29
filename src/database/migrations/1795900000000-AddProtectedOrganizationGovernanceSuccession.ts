import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddProtectedOrganizationGovernanceSuccession1795900000000 implements MigrationInterface {
  name = 'AddProtectedOrganizationGovernanceSuccession1795900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "organization_governance_successions" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
        "succession_type" varchar(32) NOT NULL DEFAULT 'routine',
        "status" varchar(40) NOT NULL DEFAULT 'pending_approval',
        "initiated_by_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "outgoing_owner_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "proposed_successor_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "approved_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
        "governance_approval_reference" text,
        "reason" text NOT NULL,
        "initiated_at" timestamptz NOT NULL DEFAULT now(),
        "approved_at" timestamptz,
        "accepted_at" timestamptz,
        "completed_at" timestamptz,
        "rejected_at" timestamptz,
        "rejection_reason" text,
        "cancelled_at" timestamptz,
        "cancellation_reason" text,
        CONSTRAINT "CHK_org_governance_succession_type"
          CHECK ("succession_type" IN ('routine', 'recovery', 'dispute', 'compromised_account')),
        CONSTRAINT "CHK_org_governance_succession_status"
          CHECK ("status" IN ('pending_approval', 'pending_acceptance', 'completed', 'rejected', 'cancelled', 'pending_formal_governance')),
        CONSTRAINT "CHK_org_governance_succession_reason"
          CHECK (length(trim("reason")) >= 5)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_org_governance_successions_org_time"
      ON "organization_governance_successions" ("organization_id", "initiated_at" DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_org_governance_successions_successor"
      ON "organization_governance_successions" ("proposed_successor_user_id", "status")
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_org_governance_succession_pending"
      ON "organization_governance_successions" ("organization_id")
      WHERE "status" IN ('pending_approval', 'pending_acceptance', 'pending_formal_governance')
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $succession_down_guard$
      BEGIN
        IF EXISTS (SELECT 1 FROM "organization_governance_successions") THEN
          RAISE EXCEPTION 'Cannot roll back organization governance succession history after succession records have been created.';
        END IF;
      END;
      $succession_down_guard$;
    `);
    await queryRunner.query(`DROP TABLE "organization_governance_successions"`);
  }
}
