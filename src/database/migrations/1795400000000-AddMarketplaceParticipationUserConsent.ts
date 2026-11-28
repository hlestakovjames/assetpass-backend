import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMarketplaceParticipationUserConsent1795400000000
  implements MigrationInterface {
  name = 'AddMarketplaceParticipationUserConsent1795400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "user_consents" DROP CONSTRAINT "CHK_user_consents_type"');
    await queryRunner.query(`
      ALTER TABLE "user_consents"
      ADD CONSTRAINT "CHK_user_consents_type"
      CHECK ("consent_type" IN ('terms_of_service', 'privacy_notice', 'marketplace_terms_of_service', 'marketplace_participation'))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const rows = await queryRunner.query(`
      SELECT 1 FROM "user_consents"
      WHERE "consent_type" IN ('marketplace_terms_of_service', 'marketplace_participation')
      LIMIT 1
    `);
    if (rows.length) {
      throw new Error('Cannot roll back Marketplace participation consent while consent records exist.');
    }
    await queryRunner.query('ALTER TABLE "user_consents" DROP CONSTRAINT "CHK_user_consents_type"');
    await queryRunner.query(`
      ALTER TABLE "user_consents"
      ADD CONSTRAINT "CHK_user_consents_type"
      CHECK ("consent_type" IN ('terms_of_service', 'privacy_notice'))
    `);
  }
}
