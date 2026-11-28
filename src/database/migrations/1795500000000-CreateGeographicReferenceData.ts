import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateGeographicReferenceData1795500000000 implements MigrationInterface {
  name = 'CreateGeographicReferenceData1795500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "countries" (
        "code" varchar(2) PRIMARY KEY,
        "name" varchar(160) NOT NULL,
        "is_verified" boolean NOT NULL DEFAULT false,
        "source" varchar(40) NOT NULL DEFAULT 'registration_input',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_countries_code" CHECK ("code" ~ '^[A-Z]{2}$')
      )
    `);

    await queryRunner.query(`
      INSERT INTO "countries" ("code", "name", "source")
      SELECT DISTINCT UPPER(source."country_code"), UPPER(source."country_code"), 'legacy_backfill'
      FROM (
        SELECT "country_code" FROM "user_profiles"
        UNION
        SELECT "country_code" FROM "organizations"
        UNION
        SELECT "organization_data"->>'countryCode'
        FROM "organization_onboarding_applications"
      ) source
      WHERE source."country_code" ~ '^[A-Za-z]{2}$'
      ON CONFLICT ("code") DO NOTHING
    `);
    await queryRunner.query(`
      INSERT INTO "countries" ("code", "name", "is_verified", "source")
      VALUES ('KE', 'Kenya', TRUE, 'curated_reference')
      ON CONFLICT ("code") DO UPDATE
      SET "name" = 'Kenya', "is_verified" = TRUE, "source" = 'curated_reference',
          "updated_at" = NOW()
    `);

    await queryRunner.query(`
      CREATE TABLE "administrative_regions" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "country_code" varchar(2) NOT NULL REFERENCES "countries"("code") ON DELETE RESTRICT,
        "name" varchar(160) NOT NULL,
        "normalized_name" varchar(160) NOT NULL,
        "region_type" varchar(80) NOT NULL DEFAULT 'administrative_region',
        "is_verified" boolean NOT NULL DEFAULT false,
        "source" varchar(40) NOT NULL DEFAULT 'registration_input',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_administrative_regions_country_normalized_name"
          UNIQUE ("country_code", "normalized_name"),
        CONSTRAINT "uq_administrative_regions_country_id"
          UNIQUE ("country_code", "id")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "cities" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "country_code" varchar(2) NOT NULL REFERENCES "countries"("code") ON DELETE RESTRICT,
        "region_id" uuid,
        "name" varchar(160) NOT NULL,
        "normalized_name" varchar(160) NOT NULL,
        "is_verified" boolean NOT NULL DEFAULT false,
        "source" varchar(40) NOT NULL DEFAULT 'registration_input',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "fk_cities_region_country"
          FOREIGN KEY ("country_code", "region_id")
          REFERENCES "administrative_regions"("country_code", "id") ON DELETE RESTRICT,
        CONSTRAINT "uq_cities_country_id" UNIQUE ("country_code", "id"),
        CONSTRAINT "uq_cities_country_region_id" UNIQUE ("country_code", "region_id", "id")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_cities_country_region_normalized_name"
      ON "cities" (
        "country_code",
        COALESCE("region_id", '00000000-0000-0000-0000-000000000000'::uuid),
        "normalized_name"
      )
    `);
    await queryRunner.query(`CREATE INDEX "idx_administrative_regions_country_name" ON "administrative_regions" ("country_code", "name")`);
    await queryRunner.query(`CREATE INDEX "idx_cities_region_name" ON "cities" ("region_id", "name")`);

    await queryRunner.query(`
      INSERT INTO "administrative_regions"
        ("country_code", "name", "normalized_name", "region_type", "is_verified", "source")
      VALUES
        ('KE','Baringo','baringo','county',TRUE,'state_department_for_devolution'),
        ('KE','Bomet','bomet','county',TRUE,'state_department_for_devolution'),
        ('KE','Bungoma','bungoma','county',TRUE,'state_department_for_devolution'),
        ('KE','Busia','busia','county',TRUE,'state_department_for_devolution'),
        ('KE','Elgeyo-Marakwet','elgeyo-marakwet','county',TRUE,'state_department_for_devolution'),
        ('KE','Embu','embu','county',TRUE,'state_department_for_devolution'),
        ('KE','Garissa','garissa','county',TRUE,'state_department_for_devolution'),
        ('KE','Homa Bay','homa bay','county',TRUE,'state_department_for_devolution'),
        ('KE','Isiolo','isiolo','county',TRUE,'state_department_for_devolution'),
        ('KE','Kajiado','kajiado','county',TRUE,'state_department_for_devolution'),
        ('KE','Kakamega','kakamega','county',TRUE,'state_department_for_devolution'),
        ('KE','Kericho','kericho','county',TRUE,'state_department_for_devolution'),
        ('KE','Kiambu','kiambu','county',TRUE,'state_department_for_devolution'),
        ('KE','Kilifi','kilifi','county',TRUE,'state_department_for_devolution'),
        ('KE','Kirinyaga','kirinyaga','county',TRUE,'state_department_for_devolution'),
        ('KE','Kisii','kisii','county',TRUE,'state_department_for_devolution'),
        ('KE','Kisumu','kisumu','county',TRUE,'state_department_for_devolution'),
        ('KE','Kitui','kitui','county',TRUE,'state_department_for_devolution'),
        ('KE','Kwale','kwale','county',TRUE,'state_department_for_devolution'),
        ('KE','Laikipia','laikipia','county',TRUE,'state_department_for_devolution'),
        ('KE','Lamu','lamu','county',TRUE,'state_department_for_devolution'),
        ('KE','Machakos','machakos','county',TRUE,'state_department_for_devolution'),
        ('KE','Makueni','makueni','county',TRUE,'state_department_for_devolution'),
        ('KE','Mandera','mandera','county',TRUE,'state_department_for_devolution'),
        ('KE','Marsabit','marsabit','county',TRUE,'state_department_for_devolution'),
        ('KE','Meru','meru','county',TRUE,'state_department_for_devolution'),
        ('KE','Migori','migori','county',TRUE,'state_department_for_devolution'),
        ('KE','Mombasa','mombasa','county',TRUE,'state_department_for_devolution'),
        ('KE','Murang''a','murang''a','county',TRUE,'state_department_for_devolution'),
        ('KE','Nairobi City','nairobi city','county',TRUE,'state_department_for_devolution'),
        ('KE','Nakuru','nakuru','county',TRUE,'state_department_for_devolution'),
        ('KE','Nandi','nandi','county',TRUE,'state_department_for_devolution'),
        ('KE','Narok','narok','county',TRUE,'state_department_for_devolution'),
        ('KE','Nyamira','nyamira','county',TRUE,'state_department_for_devolution'),
        ('KE','Nyandarua','nyandarua','county',TRUE,'state_department_for_devolution'),
        ('KE','Nyeri','nyeri','county',TRUE,'state_department_for_devolution'),
        ('KE','Samburu','samburu','county',TRUE,'state_department_for_devolution'),
        ('KE','Siaya','siaya','county',TRUE,'state_department_for_devolution'),
        ('KE','Taita-Taveta','taita-taveta','county',TRUE,'state_department_for_devolution'),
        ('KE','Tana River','tana river','county',TRUE,'state_department_for_devolution'),
        ('KE','Tharaka-Nithi','tharaka-nithi','county',TRUE,'state_department_for_devolution'),
        ('KE','Trans Nzoia','trans nzoia','county',TRUE,'state_department_for_devolution'),
        ('KE','Turkana','turkana','county',TRUE,'state_department_for_devolution'),
        ('KE','Uasin Gishu','uasin gishu','county',TRUE,'state_department_for_devolution'),
        ('KE','Vihiga','vihiga','county',TRUE,'state_department_for_devolution'),
        ('KE','Wajir','wajir','county',TRUE,'state_department_for_devolution'),
        ('KE','West Pokot','west pokot','county',TRUE,'state_department_for_devolution')
      ON CONFLICT ("country_code", "normalized_name") DO NOTHING
    `);

    await queryRunner.query(`
      INSERT INTO "cities"
        ("country_code", "region_id", "name", "normalized_name", "is_verified", "source")
      SELECT 'KE', region."id", city_data."name", LOWER(BTRIM(city_data."name")), FALSE, 'provisional_reference'
      FROM (VALUES
        ('Baringo','Kabarnet'),('Bomet','Bomet'),('Bungoma','Bungoma'),
        ('Busia','Busia'),('Elgeyo-Marakwet','Iten'),('Embu','Embu'),
        ('Garissa','Garissa'),('Homa Bay','Homa Bay'),('Isiolo','Isiolo'),
        ('Kajiado','Kajiado'),('Kakamega','Kakamega'),('Kericho','Kericho'),
        ('Kiambu','Kiambu'),('Kilifi','Kilifi'),('Kirinyaga','Kerugoya'),
        ('Kisii','Kisii'),('Kisumu','Kisumu'),('Kitui','Kitui'),
        ('Kwale','Kwale'),('Laikipia','Rumuruti'),('Lamu','Lamu'),
        ('Machakos','Machakos'),('Makueni','Wote'),('Mandera','Mandera'),
        ('Marsabit','Marsabit'),('Meru','Meru'),('Migori','Migori'),
        ('Mombasa','Mombasa'),('Murang''a','Murang''a'),('Nairobi City','Nairobi'),
        ('Nakuru','Nakuru'),('Nandi','Kapsabet'),('Narok','Narok'),
        ('Nyamira','Nyamira'),('Nyandarua','Ol Kalou'),('Nyeri','Nyeri'),
        ('Samburu','Maralal'),('Siaya','Siaya'),('Taita-Taveta','Mwatate'),
        ('Tana River','Hola'),('Tharaka-Nithi','Kathwana'),('Trans Nzoia','Kitale'),
        ('Turkana','Lodwar'),('Uasin Gishu','Eldoret'),('Vihiga','Mbale'),
        ('Wajir','Wajir'),('West Pokot','Kapenguria')
      ) AS city_data("region_name", "name")
      INNER JOIN "administrative_regions" region
        ON region."country_code" = 'KE'
        AND region."normalized_name" = LOWER(BTRIM(city_data."region_name"))
      ON CONFLICT DO NOTHING
    `);

    await queryRunner.query(`
      ALTER TABLE "user_profiles"
        ADD COLUMN "region_id" uuid,
        ADD COLUMN "city_id" uuid
    `);
    await queryRunner.query(`
      ALTER TABLE "organizations"
        ADD COLUMN "region_id" uuid,
        ADD COLUMN "city_id" uuid
    `);
    await queryRunner.query(`
      ALTER TABLE "organization_onboarding_applications"
        ADD COLUMN "country_code" varchar(2),
        ADD COLUMN "region_id" uuid,
        ADD COLUMN "city_id" uuid
    `);

    await queryRunner.query(`
      INSERT INTO "administrative_regions"
        ("country_code", "name", "normalized_name", "region_type", "is_verified", "source")
      SELECT DISTINCT UPPER(location."country_code"), BTRIM(location."region_name"),
        LOWER(BTRIM(location."region_name")), 'administrative_region', FALSE, 'legacy_backfill'
      FROM (
        SELECT "country_code", "county" AS "region_name" FROM "user_profiles"
        UNION ALL
        SELECT "country_code", "county" FROM "organizations"
        UNION ALL
        SELECT "organization_data"->>'countryCode', "organization_data"->>'county'
        FROM "organization_onboarding_applications"
      ) location
      WHERE location."country_code" ~ '^[A-Za-z]{2}$'
        AND NULLIF(BTRIM(location."region_name"), '') IS NOT NULL
      ON CONFLICT ("country_code", "normalized_name") DO NOTHING
    `);

    await queryRunner.query(`
      INSERT INTO "cities"
        ("country_code", "region_id", "name", "normalized_name", "is_verified", "source")
      SELECT DISTINCT UPPER(location."country_code"), region."id", BTRIM(location."city_name"),
        LOWER(BTRIM(location."city_name")), FALSE, 'legacy_backfill'
      FROM (
        SELECT "country_code", "county" AS "region_name", "city" AS "city_name" FROM "user_profiles"
        UNION ALL
        SELECT "country_code", "county", "city" FROM "organizations"
        UNION ALL
        SELECT "organization_data"->>'countryCode', "organization_data"->>'county', "organization_data"->>'city'
        FROM "organization_onboarding_applications"
      ) location
      LEFT JOIN "administrative_regions" region
        ON region."country_code" = UPPER(location."country_code")
        AND region."normalized_name" = LOWER(BTRIM(location."region_name"))
      WHERE location."country_code" ~ '^[A-Za-z]{2}$'
        AND NULLIF(BTRIM(location."city_name"), '') IS NOT NULL
      ON CONFLICT DO NOTHING
    `);

    await queryRunner.query(`
      UPDATE "user_profiles" profile
      SET "region_id" = region."id"
      FROM "administrative_regions" region
      WHERE profile."region_id" IS NULL
        AND profile."county" IS NOT NULL
        AND region."country_code" = profile."country_code"
        AND region."normalized_name" = LOWER(BTRIM(profile."county"))
    `);
    await queryRunner.query(`
      UPDATE "user_profiles" profile
      SET "city_id" = city."id"
      FROM "cities" city
      WHERE profile."city_id" IS NULL
        AND profile."city" IS NOT NULL
        AND city."country_code" = profile."country_code"
        AND city."normalized_name" = LOWER(BTRIM(profile."city"))
        AND (city."region_id" = profile."region_id" OR (city."region_id" IS NULL AND profile."region_id" IS NULL))
    `);
    await queryRunner.query(`
      UPDATE "organizations" organization
      SET "region_id" = region."id"
      FROM "administrative_regions" region
      WHERE organization."region_id" IS NULL
        AND organization."county" IS NOT NULL
        AND region."country_code" = organization."country_code"
        AND region."normalized_name" = LOWER(BTRIM(organization."county"))
    `);
    await queryRunner.query(`
      UPDATE "organizations" organization
      SET "city_id" = city."id"
      FROM "cities" city
      WHERE organization."city_id" IS NULL
        AND organization."city" IS NOT NULL
        AND city."country_code" = organization."country_code"
        AND city."normalized_name" = LOWER(BTRIM(organization."city"))
        AND (city."region_id" = organization."region_id" OR (city."region_id" IS NULL AND organization."region_id" IS NULL))
    `);
    await queryRunner.query(`
      UPDATE "organization_onboarding_applications" application
      SET "country_code" = UPPER(application."organization_data"->>'countryCode')
      WHERE application."organization_data"->>'countryCode' ~ '^[A-Za-z]{2}$'
    `);
    await queryRunner.query(`
      UPDATE "organization_onboarding_applications" application
      SET "region_id" = region."id"
      FROM "administrative_regions" region
      WHERE application."region_id" IS NULL
        AND application."organization_data"->>'county' IS NOT NULL
        AND region."country_code" = application."country_code"
        AND region."normalized_name" = LOWER(BTRIM(application."organization_data"->>'county'))
    `);
    await queryRunner.query(`
      UPDATE "organization_onboarding_applications" application
      SET "city_id" = city."id"
      FROM "cities" city
      WHERE application."city_id" IS NULL
        AND application."organization_data"->>'city' IS NOT NULL
        AND city."country_code" = application."country_code"
        AND city."normalized_name" = LOWER(BTRIM(application."organization_data"->>'city'))
        AND (city."region_id" = application."region_id" OR (city."region_id" IS NULL AND application."region_id" IS NULL))
    `);

    await queryRunner.query(`UPDATE "user_profiles" SET "country_code" = UPPER("country_code")`);
    await queryRunner.query(`UPDATE "organizations" SET "country_code" = UPPER("country_code")`);

    await queryRunner.query(`
      ALTER TABLE "user_profiles"
        ADD CONSTRAINT "fk_user_profiles_country"
          FOREIGN KEY ("country_code") REFERENCES "countries"("code") ON DELETE RESTRICT,
        ADD CONSTRAINT "fk_user_profiles_region_country"
          FOREIGN KEY ("country_code", "region_id")
          REFERENCES "administrative_regions"("country_code", "id") ON DELETE RESTRICT,
        ADD CONSTRAINT "fk_user_profiles_city_country"
          FOREIGN KEY ("country_code", "city_id")
          REFERENCES "cities"("country_code", "id") ON DELETE RESTRICT,
        ADD CONSTRAINT "fk_user_profiles_city_region"
          FOREIGN KEY ("country_code", "region_id", "city_id")
          REFERENCES "cities"("country_code", "region_id", "id") ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      ALTER TABLE "organizations"
        ADD CONSTRAINT "fk_organizations_country"
          FOREIGN KEY ("country_code") REFERENCES "countries"("code") ON DELETE RESTRICT,
        ADD CONSTRAINT "fk_organizations_region_country"
          FOREIGN KEY ("country_code", "region_id")
          REFERENCES "administrative_regions"("country_code", "id") ON DELETE RESTRICT,
        ADD CONSTRAINT "fk_organizations_city_country"
          FOREIGN KEY ("country_code", "city_id")
          REFERENCES "cities"("country_code", "id") ON DELETE RESTRICT,
        ADD CONSTRAINT "fk_organizations_city_region"
          FOREIGN KEY ("country_code", "region_id", "city_id")
          REFERENCES "cities"("country_code", "region_id", "id") ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      ALTER TABLE "organization_onboarding_applications"
        ADD CONSTRAINT "fk_org_onboarding_country"
          FOREIGN KEY ("country_code") REFERENCES "countries"("code") ON DELETE RESTRICT,
        ADD CONSTRAINT "fk_org_onboarding_region_country"
          FOREIGN KEY ("country_code", "region_id")
          REFERENCES "administrative_regions"("country_code", "id") ON DELETE RESTRICT,
        ADD CONSTRAINT "fk_org_onboarding_city_country"
          FOREIGN KEY ("country_code", "city_id")
          REFERENCES "cities"("country_code", "id") ON DELETE RESTRICT,
        ADD CONSTRAINT "fk_org_onboarding_city_region"
          FOREIGN KEY ("country_code", "region_id", "city_id")
          REFERENCES "cities"("country_code", "region_id", "id") ON DELETE RESTRICT
    `);

    await queryRunner.query(`CREATE INDEX "idx_user_profiles_region_city" ON "user_profiles" ("region_id", "city_id")`);
    await queryRunner.query(`CREATE INDEX "idx_organizations_region_city" ON "organizations" ("region_id", "city_id")`);
    await queryRunner.query(`CREATE INDEX "idx_org_onboarding_region_city" ON "organization_onboarding_applications" ("region_id", "city_id")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "idx_org_onboarding_region_city"`);
    await queryRunner.query(`DROP INDEX "idx_organizations_region_city"`);
    await queryRunner.query(`DROP INDEX "idx_user_profiles_region_city"`);

    await queryRunner.query(`
      ALTER TABLE "organization_onboarding_applications"
        DROP CONSTRAINT "fk_org_onboarding_city_region",
        DROP CONSTRAINT "fk_org_onboarding_city_country",
        DROP CONSTRAINT "fk_org_onboarding_region_country",
        DROP CONSTRAINT "fk_org_onboarding_country",
        DROP COLUMN "city_id",
        DROP COLUMN "region_id",
        DROP COLUMN "country_code"
    `);
    await queryRunner.query(`
      ALTER TABLE "organizations"
        DROP CONSTRAINT "fk_organizations_city_region",
        DROP CONSTRAINT "fk_organizations_city_country",
        DROP CONSTRAINT "fk_organizations_region_country",
        DROP CONSTRAINT "fk_organizations_country",
        DROP COLUMN "city_id",
        DROP COLUMN "region_id"
    `);
    await queryRunner.query(`
      ALTER TABLE "user_profiles"
        DROP CONSTRAINT "fk_user_profiles_city_region",
        DROP CONSTRAINT "fk_user_profiles_city_country",
        DROP CONSTRAINT "fk_user_profiles_region_country",
        DROP CONSTRAINT "fk_user_profiles_country",
        DROP COLUMN "city_id",
        DROP COLUMN "region_id"
    `);

    await queryRunner.query(`DROP TABLE "cities"`);
    await queryRunner.query(`DROP TABLE "administrative_regions"`);
    await queryRunner.query(`DROP TABLE "countries"`);
  }
}
