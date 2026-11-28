import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateOrganizationMarketplaceConsentHistory1795600000000
  implements MigrationInterface
{
  name = 'CreateOrganizationMarketplaceConsentHistory1795600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "organization_marketplace_consents" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
        "actor_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "entitlement_id" uuid NOT NULL REFERENCES "organization_application_entitlements"("id") ON DELETE RESTRICT,
        "source_application" varchar(30) NOT NULL,
        "authority_membership_id" uuid NOT NULL,
        "authority_role_key" varchar(80) NOT NULL,
        "action" varchar(20) NOT NULL,
        "consent_version" varchar(40),
        "acknowledgement_accepted" boolean NOT NULL,
        "acknowledgement_text" text,
        "reason" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "FK_organization_marketplace_consent_authority"
          FOREIGN KEY ("authority_membership_id", "organization_id", "actor_user_id")
          REFERENCES "organization_memberships"("id", "organization_id", "user_id")
          ON DELETE RESTRICT,
        CONSTRAINT "CHK_organization_marketplace_consent_source"
          CHECK ("source_application" IN ('assetpass_app', 'marketplace')),
        CONSTRAINT "CHK_organization_marketplace_consent_action"
          CHECK (
            ("action" = 'opted_in'
              AND "acknowledgement_accepted" = TRUE
              AND NULLIF(BTRIM("consent_version"), '') IS NOT NULL
              AND NULLIF(BTRIM("acknowledgement_text"), '') IS NOT NULL
              AND "reason" IS NULL)
            OR
            ("action" = 'opted_out'
              AND "acknowledgement_accepted" = FALSE
              AND "consent_version" IS NULL
              AND "acknowledgement_text" IS NULL
              AND NULLIF(BTRIM("reason"), '') IS NOT NULL)
          )
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_organization_marketplace_consents_history"
      ON "organization_marketplace_consents" ("organization_id", "created_at" DESC)
    `);
    await queryRunner.query(`
      CREATE FUNCTION "guard_organization_marketplace_consent_history"()
      RETURNS trigger AS $consent_history$
      BEGIN
        RAISE EXCEPTION 'Organisation Marketplace consent history is append-only'
          USING ERRCODE = '55000';
      END;
      $consent_history$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER "trg_organization_marketplace_consent_history"
      BEFORE UPDATE OR DELETE ON "organization_marketplace_consents"
      FOR EACH ROW EXECUTE FUNCTION "guard_organization_marketplace_consent_history"()
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $consent_rollback_guard$
      BEGIN
        IF EXISTS (SELECT 1 FROM "organization_marketplace_consents") THEN
          RAISE EXCEPTION 'Cannot roll back organisation Marketplace consent history after consent records exist; use a forward migration.';
        END IF;
      END;
      $consent_rollback_guard$;
    `);
    await queryRunner.query(`DROP TRIGGER "trg_organization_marketplace_consent_history" ON "organization_marketplace_consents"`);
    await queryRunner.query(`DROP FUNCTION "guard_organization_marketplace_consent_history"()`);
    await queryRunner.query(`DROP INDEX "idx_organization_marketplace_consents_history"`);
    await queryRunner.query(`DROP TABLE "organization_marketplace_consents"`);
  }
}
