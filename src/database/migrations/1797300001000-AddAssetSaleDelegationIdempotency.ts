import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAssetSaleDelegationIdempotency1797300001000 implements MigrationInterface {
  name = 'AddAssetSaleDelegationIdempotency1797300001000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "asset_sale_delegation_idempotency" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "actor_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
        "asset_id" uuid NOT NULL REFERENCES "assets"("id") ON DELETE RESTRICT,
        "operation" varchar(16) NOT NULL,
        "target_id" varchar(64) NOT NULL,
        "key_hash" char(64) NOT NULL,
        "request_hash" char(64) NOT NULL,
        "response_body" jsonb NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "completed_at" timestamptz NULL,
        CONSTRAINT "CHK_asset_sale_delegation_idempotency_operation"
          CHECK ("operation" IN ('grant', 'amend', 'revoke')),
        CONSTRAINT "CHK_asset_sale_delegation_idempotency_completion"
          CHECK (("response_body" IS NULL AND "completed_at" IS NULL)
              OR ("response_body" IS NOT NULL AND "completed_at" IS NOT NULL)),
        CONSTRAINT "UQ_asset_sale_delegation_idempotency_scope"
          UNIQUE ("actor_user_id", "organization_id", "asset_id", "operation", "target_id", "key_hash")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_asset_sale_delegation_idempotency_created_at"
      ON "asset_sale_delegation_idempotency" ("created_at")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $sale_delegation_idempotency_rollback_guard$
      BEGIN
        IF EXISTS (SELECT 1 FROM "asset_sale_delegation_idempotency") THEN
          RAISE EXCEPTION 'Cannot roll back used sale-delegation idempotency records; use a forward migration.';
        END IF;
      END;
      $sale_delegation_idempotency_rollback_guard$;
    `);
    await queryRunner.query('DROP TABLE IF EXISTS "asset_sale_delegation_idempotency"');
  }
}
