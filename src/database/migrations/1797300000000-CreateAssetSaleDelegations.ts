import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAssetSaleDelegations1797300000000 implements MigrationInterface {
  name = 'CreateAssetSaleDelegations1797300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "asset_sale_delegations" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
        "asset_id" uuid NOT NULL REFERENCES "assets"("id") ON DELETE RESTRICT,
        "organization_party_id" uuid NOT NULL REFERENCES "asset_parties"("id") ON DELETE RESTRICT,
        "delegate_party_id" uuid NOT NULL REFERENCES "asset_parties"("id") ON DELETE RESTRICT,
        "action" varchar(40) NOT NULL DEFAULT 'list_for_sale',
        "effective_at" timestamptz NOT NULL,
        "expires_at" timestamptz NOT NULL,
        "granted_by_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "reason" text NOT NULL,
        "evidence_reference" text NULL,
        "revoked_at" timestamptz NULL,
        "revoked_by_user_id" uuid NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "revocation_reason" text NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_asset_sale_delegations_action" CHECK ("action" = 'list_for_sale'),
        CONSTRAINT "CHK_asset_sale_delegations_validity" CHECK ("expires_at" > "effective_at"),
        CONSTRAINT "CHK_asset_sale_delegations_revocation" CHECK (
          ("revoked_at" IS NULL AND "revoked_by_user_id" IS NULL AND "revocation_reason" IS NULL)
          OR ("revoked_at" IS NOT NULL AND "revoked_by_user_id" IS NOT NULL AND "revocation_reason" IS NOT NULL)
        )
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_asset_sale_delegations_org_asset"
      ON "asset_sale_delegations" ("organization_id", "asset_id", "created_at")
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_asset_sale_delegations_delegate_validity"
      ON "asset_sale_delegations" ("delegate_party_id", "effective_at", "expires_at")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $sale_delegation_rollback_guard$
      BEGIN
        IF EXISTS (SELECT 1 FROM "asset_sale_delegations") THEN
          RAISE EXCEPTION 'Cannot roll back asset sale delegation history after records exist; use a forward migration.';
        END IF;
      END;
      $sale_delegation_rollback_guard$;
    `);
    await queryRunner.query('DROP TABLE IF EXISTS "asset_sale_delegations"');
  }
}
