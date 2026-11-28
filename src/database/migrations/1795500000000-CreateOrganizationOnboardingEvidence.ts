import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateOrganizationOnboardingEvidence1795500000000 implements MigrationInterface {
  name = 'CreateOrganizationOnboardingEvidence1795500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "organization_onboarding_sessions"
      DROP CONSTRAINT "chk_org_onboarding_session_scopes"
    `);
    await queryRunner.query(`
      ALTER TABLE "organization_onboarding_sessions"
      ADD CONSTRAINT "chk_org_onboarding_session_scopes"
      CHECK ("scopes" <@ ARRAY[
        'application.read',
        'application.evidence.upload'
      ]::varchar[])
    `);
    await queryRunner.query(`
      CREATE TABLE "organization_onboarding_evidence" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "application_id" uuid NOT NULL REFERENCES "organization_onboarding_applications"("id") ON DELETE CASCADE,
        "evidence_type" varchar(80) NOT NULL,
        "original_file_name" varchar(255) NOT NULL,
        "content_type" varchar(120) NOT NULL,
        "file_size_bytes" integer NOT NULL,
        "object_key" varchar(512) NOT NULL UNIQUE,
        "upload_status" varchar(24) NOT NULL DEFAULT 'pending_upload',
        "review_status" varchar(24) NOT NULL DEFAULT 'pending_review',
        "uploaded_at" timestamptz,
        "reviewed_at" timestamptz,
        "reviewed_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
        "reviewer_notes" varchar(2000),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "chk_org_onboarding_evidence_type"
          CHECK ("evidence_type" IN (
            'registration_certificate',
            'establishment_instrument',
            'governing_document',
            'representative_authority',
            'other'
          )),
        CONSTRAINT "chk_org_onboarding_evidence_size"
          CHECK ("file_size_bytes" BETWEEN 1 AND 10485760),
        CONSTRAINT "chk_org_onboarding_evidence_upload_status"
          CHECK ("upload_status" IN ('pending_upload', 'uploaded', 'failed')),
        CONSTRAINT "chk_org_onboarding_evidence_review_status"
          CHECK ("review_status" IN ('pending_review', 'accepted', 'rejected'))
      )
    `);
    await queryRunner.query(
      'CREATE INDEX "idx_org_onboarding_evidence_application" ON "organization_onboarding_evidence" ("application_id", "created_at")',
    );
    await queryRunner.query(
      'CREATE INDEX "idx_org_onboarding_evidence_review" ON "organization_onboarding_evidence" ("review_status", "created_at")',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "organization_onboarding_evidence"');
    await queryRunner.query(`UPDATE "organization_onboarding_sessions" SET "scopes" = array_remove("scopes", 'application.evidence.upload')`);
    await queryRunner.query('ALTER TABLE "organization_onboarding_sessions" DROP CONSTRAINT "chk_org_onboarding_session_scopes"');
    await queryRunner.query(`
      ALTER TABLE "organization_onboarding_sessions"
      ADD CONSTRAINT "chk_org_onboarding_session_scopes"
      CHECK ("scopes" <@ ARRAY['application.read']::varchar[])
    `);
  }
}
