import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateOrganizationDepartmentScope1796000000000 implements MigrationInterface {
  name = 'CreateOrganizationDepartmentScope1796000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "organization_departments" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
        "parent_department_id" uuid,
        "code" varchar(40) NOT NULL,
        "name" varchar(120) NOT NULL,
        "description" text,
        "status" varchar(20) NOT NULL DEFAULT 'active',
        "created_by_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_organization_departments_org_id" UNIQUE ("organization_id", "id"),
        CONSTRAINT "CHK_organization_department_status" CHECK ("status" IN ('active', 'inactive')),
        CONSTRAINT "CHK_organization_department_parent" CHECK ("parent_department_id" IS NULL OR "parent_department_id" <> "id"),
        CONSTRAINT "FK_organization_department_parent" FOREIGN KEY ("organization_id", "parent_department_id")
          REFERENCES "organization_departments"("organization_id", "id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_organization_departments_org_code"
      ON "organization_departments" ("organization_id", lower("code"))
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_organization_departments_org_status"
      ON "organization_departments" ("organization_id", "status")
    `);
    await queryRunner.query(`
      ALTER TABLE "organization_memberships"
      ADD CONSTRAINT "uq_organization_memberships_org_id" UNIQUE ("organization_id", "id")
    `);
    await queryRunner.query(`
      CREATE TABLE "organization_membership_departments" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL,
        "membership_id" uuid NOT NULL,
        "department_id" uuid NOT NULL,
        "assigned_by_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "assigned_at" timestamptz NOT NULL DEFAULT now(),
        "revoked_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
        "revoked_at" timestamptz,
        "reason" text,
        CONSTRAINT "FK_org_membership_department_membership" FOREIGN KEY ("organization_id", "membership_id")
          REFERENCES "organization_memberships"("organization_id", "id") ON DELETE RESTRICT,
        CONSTRAINT "FK_org_membership_department_department" FOREIGN KEY ("organization_id", "department_id")
          REFERENCES "organization_departments"("organization_id", "id") ON DELETE RESTRICT,
        CONSTRAINT "CHK_org_membership_department_revocation" CHECK ("revoked_at" IS NULL OR "revoked_at" >= "assigned_at")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_org_membership_department_active"
      ON "organization_membership_departments" ("membership_id", "department_id")
      WHERE "revoked_at" IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_org_membership_departments_member"
      ON "organization_membership_departments" ("organization_id", "membership_id", "revoked_at")
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_org_membership_departments_department"
      ON "organization_membership_departments" ("organization_id", "department_id", "revoked_at")
    `);
    await queryRunner.query(`
      ALTER TABLE "assets" ADD COLUMN "department_id" uuid,
      ADD CONSTRAINT "CHK_assets_department_requires_organization"
        CHECK ("department_id" IS NULL OR "organization_id" IS NOT NULL),
      ADD CONSTRAINT "FK_assets_organization_department"
        FOREIGN KEY ("organization_id", "department_id")
        REFERENCES "organization_departments"("organization_id", "id") ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      ALTER TABLE "asset_registration_applications"
      ADD COLUMN "department_id" uuid REFERENCES "organization_departments"("id") ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      INSERT INTO "permissions" ("key", "name", "description", "scope")
      VALUES
        ('organization.departments.assign', 'Assign members to departments', 'Assign and revoke organization membership department scope with audit history.', 'organization')
      ON CONFLICT ("key") DO NOTHING
    `);
    await queryRunner.query(`
      INSERT INTO "organization_role_permissions" ("role_id", "permission_id")
      SELECT role.id, permission.id
      FROM "organization_roles" role
      JOIN "permissions" permission ON permission.key = 'organization.departments.assign'
      WHERE role.organization_id IS NULL AND role.key = 'asset_manager'
      ON CONFLICT ("role_id", "permission_id") DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $department_down_guard$
      BEGIN
        IF EXISTS (SELECT 1 FROM "organization_membership_departments") THEN
          RAISE EXCEPTION 'Cannot roll back department scope while membership department history exists.';
        END IF;
        IF EXISTS (SELECT 1 FROM "organization_departments") THEN
          RAISE EXCEPTION 'Cannot roll back department scope while departments exist.';
        END IF;
        IF EXISTS (SELECT 1 FROM "assets" WHERE "department_id" IS NOT NULL)
          OR EXISTS (SELECT 1 FROM "asset_registration_applications" WHERE "department_id" IS NOT NULL) THEN
          RAISE EXCEPTION 'Cannot roll back department scope while assets or registration applications reference departments.';
        END IF;
      END;
      $department_down_guard$;
    `);
    await queryRunner.query(`DELETE FROM "organization_role_permissions" WHERE "permission_id" IN (SELECT id FROM "permissions" WHERE "key" = 'organization.departments.assign')`);
    await queryRunner.query(`DELETE FROM "permissions" WHERE "key" = 'organization.departments.assign'`);
    await queryRunner.query(`ALTER TABLE "asset_registration_applications" DROP COLUMN "department_id"`);
    await queryRunner.query(`ALTER TABLE "assets" DROP CONSTRAINT "FK_assets_organization_department", DROP CONSTRAINT "CHK_assets_department_requires_organization", DROP COLUMN "department_id"`);
    await queryRunner.query(`DROP TABLE "organization_membership_departments"`);
    await queryRunner.query(`ALTER TABLE "organization_memberships" DROP CONSTRAINT "uq_organization_memberships_org_id"`);
    await queryRunner.query(`DROP TABLE "organization_departments"`);
  }
}
