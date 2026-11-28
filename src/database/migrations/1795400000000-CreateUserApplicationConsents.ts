import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateUserApplicationConsents1795400000000 implements MigrationInterface {
  name = 'CreateUserApplicationConsents1795400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "user_application_consents" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL,
        "application_key" "application_key" NOT NULL,
        "consent_type" varchar(40) NOT NULL,
        "version" varchar(40) NOT NULL,
        "accepted_at" timestamptz NOT NULL,
        "source" varchar(40) NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_user_application_consents" PRIMARY KEY ("id"),
        CONSTRAINT "FK_user_application_consents_user"
          FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "CHK_user_application_consents_type"
          CHECK ("consent_type" IN ('terms_of_service', 'privacy_notice')),
        CONSTRAINT "UQ_user_application_consents_version"
          UNIQUE ("user_id", "application_key", "consent_type", "version")
      )
    `);
    await queryRunner.query(
      'CREATE INDEX "idx_user_application_consents_user_accepted" ON "user_application_consents" ("user_id", "accepted_at")',
    );
    await queryRunner.query(`
      CREATE FUNCTION "guard_user_application_consent_history"()
      RETURNS trigger AS $application_consent_history$
      BEGIN
        RAISE EXCEPTION 'application consent history is immutable'
          USING ERRCODE = '55000';
      END;
      $application_consent_history$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER "trg_user_application_consent_history"
      BEFORE UPDATE OR DELETE ON "user_application_consents"
      FOR EACH ROW EXECUTE FUNCTION "guard_user_application_consent_history"()
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TRIGGER "trg_user_application_consent_history" ON "user_application_consents"');
    await queryRunner.query('DROP FUNCTION "guard_user_application_consent_history"()');
    await queryRunner.query('DROP INDEX "idx_user_application_consents_user_accepted"');
    await queryRunner.query('DROP TABLE "user_application_consents"');
  }
}
