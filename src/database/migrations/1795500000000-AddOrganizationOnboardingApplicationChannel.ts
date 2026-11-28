import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddOrganizationOnboardingApplicationChannel1795500000000
  implements MigrationInterface {
  name = 'AddOrganizationOnboardingApplicationChannel1795500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "organization_onboarding_applications"
      ADD COLUMN "source_application" varchar(40) NOT NULL DEFAULT 'assetpass_app',
      ADD COLUMN "marketplace_terms_accepted_at" timestamptz,
      ADD COLUMN "marketplace_terms_version" varchar(40),
      ADD COLUMN "marketplace_participation_acknowledged_at" timestamptz,
      ADD COLUMN "marketplace_consent_version" varchar(40)
    `);
    await queryRunner.query(`
      ALTER TABLE "organization_onboarding_applications"
      ADD CONSTRAINT "CHK_org_onboarding_source_application"
      CHECK ("source_application" IN ('assetpass_app', 'marketplace'))
    `);
    await queryRunner.query(`
      ALTER TABLE "organization_onboarding_applications"
      ADD CONSTRAINT "CHK_org_onboarding_marketplace_consent"
      CHECK (
        "source_application" <> 'marketplace'
        OR (
          "marketplace_terms_accepted_at" IS NOT NULL
          AND "marketplace_terms_version" IS NOT NULL
          AND "marketplace_participation_acknowledged_at" IS NOT NULL
          AND "marketplace_consent_version" IS NOT NULL
        )
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const rows = await queryRunner.query(`
      SELECT 1 FROM "organization_onboarding_applications"
      WHERE "source_application" = 'marketplace'
      LIMIT 1
    `);
    if (rows.length) {
      throw new Error('Cannot roll back Marketplace organisation applications while their channel/consent records exist.');
    }
    await queryRunner.query('ALTER TABLE "organization_onboarding_applications" DROP CONSTRAINT "CHK_org_onboarding_marketplace_consent"');
    await queryRunner.query('ALTER TABLE "organization_onboarding_applications" DROP CONSTRAINT "CHK_org_onboarding_source_application"');
    await queryRunner.query(`
      ALTER TABLE "organization_onboarding_applications"
      DROP COLUMN "marketplace_consent_version",
      DROP COLUMN "marketplace_participation_acknowledged_at",
      DROP COLUMN "marketplace_terms_version",
      DROP COLUMN "marketplace_terms_accepted_at",
      DROP COLUMN "source_application"
    `);
  }
}
