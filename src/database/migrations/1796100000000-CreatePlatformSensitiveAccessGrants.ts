import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePlatformSensitiveAccessGrants1796100000000 implements MigrationInterface {
  name = 'CreatePlatformSensitiveAccessGrants1796100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "platform_sensitive_access_grants" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "requester_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "approver_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
        "resource_type" varchar(60) NOT NULL,
        "resource_id" uuid NOT NULL,
        "organization_id" uuid REFERENCES "organizations"("id") ON DELETE RESTRICT,
        "purpose" varchar(40) NOT NULL,
        "case_reference" varchar(150) NOT NULL,
        "reason" text NOT NULL,
        "status" varchar(20) NOT NULL DEFAULT 'pending',
        "requested_duration_minutes" smallint NOT NULL,
        "requested_at" timestamptz NOT NULL DEFAULT now(),
        "approved_at" timestamptz,
        "expires_at" timestamptz,
        "denied_at" timestamptz,
        "denial_reason" text,
        "revoked_at" timestamptz,
        "revocation_reason" text,
        CONSTRAINT "CHK_platform_sensitive_access_resource" CHECK (
          ("resource_type" = 'organization_evidence' AND "organization_id" IS NOT NULL AND "resource_id" = "organization_id")
          OR ("resource_type" = 'platform_user_directory' AND "organization_id" IS NULL
              AND "resource_id" = '00000000-0000-4000-8000-000000000001'::uuid)
          OR ("resource_type" = 'platform_organization_directory' AND "organization_id" IS NULL
              AND "resource_id" = '00000000-0000-4000-8000-000000000002'::uuid)
        ),
        CONSTRAINT "CHK_platform_sensitive_access_purpose" CHECK ("purpose" IN ('security_incident', 'fraud_investigation', 'legal_compliance', 'dispute_resolution', 'user_support', 'data_subject_request')),
        CONSTRAINT "CHK_platform_sensitive_access_status" CHECK ("status" IN ('pending', 'approved', 'denied', 'revoked')),
        CONSTRAINT "CHK_platform_sensitive_access_duration" CHECK ("requested_duration_minutes" BETWEEN 5 AND 30),
        CONSTRAINT "CHK_platform_sensitive_access_reason" CHECK (length(trim("reason")) >= 5),
        CONSTRAINT "CHK_platform_sensitive_access_expiry" CHECK ("expires_at" IS NULL OR ("approved_at" IS NOT NULL AND "expires_at" > "approved_at"))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_platform_sensitive_access_pending"
      ON "platform_sensitive_access_grants" ("requester_user_id", "resource_type", "resource_id")
      WHERE "status" = 'pending'
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_platform_sensitive_access_actor_resource"
      ON "platform_sensitive_access_grants" ("requester_user_id", "resource_type", "resource_id", "status")
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_platform_sensitive_access_expiry"
      ON "platform_sensitive_access_grants" ("status", "expires_at")
    `);
    await queryRunner.query(`
      INSERT INTO "permissions" ("key", "name", "description", "scope") VALUES
        ('platform.sensitive_access.request', 'Request sensitive record access', 'Request purpose-bound, case-referenced and time-limited access to a protected private record.', 'platform'),
        ('platform.sensitive_access.approve', 'Approve sensitive record access', 'Independently approve or deny a sensitive-record access request; requester cannot approve their own request.', 'platform'),
        ('platform.sensitive_access.audit', 'Audit sensitive record access', 'Review sensitive access requests, approvals, expirations and access-use audit events.', 'platform')
      ON CONFLICT ("key") DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $sensitive_access_down_guard$
      BEGIN
        IF EXISTS (SELECT 1 FROM "platform_sensitive_access_grants") THEN
          RAISE EXCEPTION 'Cannot roll back sensitive access grants after request history exists.';
        END IF;
        IF EXISTS (
          SELECT 1
          FROM "platform_role_permissions" grant_row
          JOIN "permissions" permission ON permission.id = grant_row.permission_id
          WHERE permission.key IN (
            'platform.sensitive_access.request',
            'platform.sensitive_access.approve',
            'platform.sensitive_access.audit'
          )
        ) THEN
          RAISE EXCEPTION 'Cannot roll back sensitive access permissions while platform role assignments reference them.';
        END IF;
      END;
      $sensitive_access_down_guard$;
    `);
    await queryRunner.query(`DELETE FROM "permissions" WHERE "key" IN ('platform.sensitive_access.request', 'platform.sensitive_access.approve', 'platform.sensitive_access.audit')`);
    await queryRunner.query(`DROP TABLE "platform_sensitive_access_grants"`);
  }
}
