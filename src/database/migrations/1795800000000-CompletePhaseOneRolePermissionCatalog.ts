import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Expands the RBAC catalog to the approved Phase 1 platform and organization
 * role models. Existing assignments and grants are preserved. Newly added
 * platform roles receive no implicit grants; the Global Administrator must
 * explicitly delegate platform permissions.
 *
 * The legacy organization_admin / organization_member rows remain active only
 * to preserve historical membership assignments and retain minimal workspace
 * overview access. organization_owner is deactivated and backfilled to the
 * separate Founding Owner governance appointment.
 */
export class CompletePhaseOneRolePermissionCatalog1795800000000
  implements MigrationInterface {
  name = 'CompletePhaseOneRolePermissionCatalog1795800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "platform_roles"
      DROP CONSTRAINT IF EXISTS "CHK_platform_roles_role"
    `);
    await queryRunner.query(`
      ALTER TABLE "platform_roles"
      ALTER COLUMN "role" TYPE varchar(80)
    `);
    await queryRunner.query(`
      ALTER TABLE "platform_roles"
      ADD CONSTRAINT "CHK_platform_roles_role"
      CHECK ("role" IN (
        'Global Administrator',
        'Central Platform Administrator',
        'Executive/Corporate Management',
        'Department/Business Unit Manager',
        'Application Administrator',
        'Functional Manager',
        'Platform Officer/Staff',
        'Moderator'
      ))
    `);

    await queryRunner.query(`
      INSERT INTO "permissions" ("key", "name", "description", "scope") VALUES
      ('platform.overview.view', 'View platform overview', 'View platform-wide operational summaries and service indicators.', 'platform'),
      ('platform.analytics.assets.view', 'View global asset analytics', 'View aggregate asset intelligence across the platform without unrestricted access to private records.', 'platform'),
      ('platform.analytics.assets.drilldown', 'Drill down into asset analytics', 'Access authorized organization-level analytical drill-downs for a documented operational purpose.', 'platform'),
      ('platform.analytics.export', 'Export platform analytics', 'Export authorized platform analytics with disclosure controls.', 'platform'),
      ('platform.users.manage', 'Manage platform users', 'Perform explicitly authorized platform account administration.', 'platform'),
      ('platform.users.approve', 'Review user approval', 'Approve or reject internal user account applications.', 'platform'),
      ('platform.assets.review', 'Review platform asset registrations', 'Review individual asset registration applications within platform review authority.', 'platform'),
      ('platform.roles.read', 'View platform roles and grants', 'View platform role assignments and delegated permission grants.', 'platform'),
      ('platform.access.assign', 'Assign platform roles', 'Assign eligible non-Global-Administrator platform roles with a documented reason.', 'platform'),
      ('platform.access.revoke', 'Revoke platform roles', 'Revoke eligible platform role assignments and record the reason.', 'platform'),
      ('platform.settings.manage', 'Manage platform settings', 'Change approved platform-wide settings with audit history.', 'platform'),
      ('platform.localization.manage', 'Manage localization', 'Manage supported countries, regions, languages, currencies and time zones.', 'platform'),
      ('platform.communications.manage', 'Manage platform communications', 'Manage approved platform communications and notification templates.', 'platform'),
      ('platform.product.manage', 'Manage product configuration', 'Manage product plans, modules and feature availability within approved authority.', 'platform'),
      ('platform.marketplace.moderate', 'Moderate Marketplace', 'Review listings, reports and trust cases within assigned moderation scope.', 'platform'),
      ('platform.security.read', 'View security events', 'View authorized platform security alerts and incident records.', 'platform'),
      ('platform.security.manage', 'Manage security incidents', 'Perform assigned incident response actions subject to security policy and audit.', 'platform'),
      ('platform.audit.read', 'View platform audit records', 'Read protected platform audit records within explicitly authorized scope.', 'platform'),
      ('platform.audit.export', 'Export platform audit records', 'Export audit evidence under approved disclosure and retention controls.', 'platform'),
      ('platform.compliance.manage', 'Manage compliance controls', 'Manage compliance evidence and data-governance workflows.', 'platform'),
      ('platform.integrations.manage', 'Manage integrations', 'Configure approved integrations and API connections without exposing secrets to clients.', 'platform'),
      ('platform.operations.manage', 'Manage platform operations', 'Manage authorized background jobs and operational workflows.', 'platform'),
      ('platform.support.manage', 'Manage support cases', 'Access and resolve support cases within case-specific authorization.', 'platform'),
      ('platform.disputes.manage', 'Manage disputes and escalations', 'Manage disputes and escalations within assigned case scope.', 'platform'),
      ('platform.owned_assets.read', 'View AssetPass-owned assets', 'View the distinct AssetPass-owned asset inventory.', 'platform'),
      ('platform.owned_assets.manage', 'Manage AssetPass-owned assets', 'Manage AssetPass-owned assets under platform asset lifecycle controls.', 'platform'),

      ('organization.overview.read', 'View organization overview', 'View organization workspace summaries within the active organization.', 'organization'),
      ('organization.assets.review', 'Review organization asset registrations', 'Review asset registration applications submitted in the active organization.', 'organization'),
      ('organization.governance.read', 'View organization governance', 'View organization governance records where separately authorized.', 'organization'),
      ('organization.governance.manage', 'Manage organization governance', 'Manage protected organization governance appointments and delegate operational roles without inheriting asset-operation permissions.', 'organization'),
      ('organization.departments.read', 'View departments', 'View department records within the active organization; department-level data access must remain scoped.', 'organization'),
      ('organization.departments.manage', 'Manage departments', 'Create and manage departments and locations within the active organization.', 'organization'),
      ('organization.roles.read', 'View organization roles', 'View organization operational role definitions and assignments.', 'organization'),
      ('organization.roles.permissions.manage', 'Manage custom role permission sets', 'Create organization-specific custom roles and delegate eligible organization permissions with separation-of-duties and audit controls.', 'organization'),
      ('organization.assignments.read', 'View asset assignments', 'View asset assignments within the active organization and authorized resource scope.', 'organization'),
      ('organization.assignments.manage', 'Manage asset assignments', 'Create, update and close asset assignments within authorized scope.', 'organization'),
      ('organization.custody.read', 'View asset custody', 'View custody records within authorized organization scope.', 'organization'),
      ('organization.custody.manage', 'Manage asset custody', 'Record custody acknowledgements and authorized custody changes.', 'organization'),
      ('organization.transfers.read', 'View asset transfers', 'View transfer records within authorized organization scope.', 'organization'),
      ('organization.transfers.initiate', 'Initiate asset transfers', 'Initiate transfers subject to recipient eligibility and workflow checks.', 'organization'),
      ('organization.transfers.acknowledge', 'Acknowledge asset transfers', 'Acknowledge transfers only as the intended eligible recipient.', 'organization'),
      ('organization.transfers.complete', 'Complete asset transfers', 'Complete transfers only after required acknowledgement and atomic lifecycle checks.', 'organization'),
      ('organization.inspections.read', 'View inspections', 'View inspection records within authorized scope.', 'organization'),
      ('organization.inspections.create', 'Record inspections', 'Create inspection records for assigned or otherwise authorized assets.', 'organization'),
      ('organization.inspections.exception.approve', 'Approve inspection exceptions', 'Approve inspection exceptions independently with a documented reason.', 'organization'),
      ('organization.maintenance.read', 'View maintenance records', 'View maintenance records within authorized scope.', 'organization'),
      ('organization.maintenance.manage', 'Manage maintenance', 'Schedule and manage maintenance within assigned duties.', 'organization'),
      ('organization.repairs.manage', 'Manage repairs', 'Record and manage repairs within assigned duties.', 'organization'),
      ('organization.disposal.request', 'Request asset disposal', 'Request disposal subject to evidence and separation-of-duties controls.', 'organization'),
      ('organization.disposal.approve', 'Approve asset disposal', 'Approve disposal only when independent authorization requirements are met.', 'organization'),
      ('organization.disposal.confirm', 'Confirm physical disposal', 'Record physical disposal confirmation when independently authorized.', 'organization'),
      ('organization.identifiers.read', 'View asset identifiers', 'View QR and barcode identifiers within authorized scope.', 'organization'),
      ('organization.identifiers.manage', 'Manage asset identifiers', 'Issue, replace or revoke QR and barcode identifiers under verification controls.', 'organization'),
      ('organization.reports.read', 'View organization reports', 'View reports within the active organization and authorized scope.', 'organization'),
      ('organization.audit.read', 'View organization audit records', 'Read organization audit records within explicitly authorized scope.', 'organization'),
      ('organization.marketplace.participation.manage', 'Manage Marketplace participation', 'Manage organization Marketplace participation only with valid representative authority and consent.', 'organization'),
      ('organization.marketplace.representatives.manage', 'Manage Marketplace representatives', 'Grant or revoke Marketplace representative authority with evidence and audit.', 'organization')
      ON CONFLICT ("key") DO NOTHING
    `);

    await queryRunner.query(`
      CREATE TABLE "organization_governance_appointments" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "appointment_type" varchar(40) NOT NULL DEFAULT 'founding_owner',
        "status" varchar(20) NOT NULL DEFAULT 'active',
        "appointed_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
        "appointed_at" timestamptz NOT NULL DEFAULT now(),
        "revoked_at" timestamptz,
        "reason" text,
        CONSTRAINT "CHK_organization_governance_appointment_type" CHECK ("appointment_type" = 'founding_owner'),
        CONSTRAINT "CHK_organization_governance_appointment_status" CHECK ("status" IN ('active', 'revoked', 'superseded')),
        CONSTRAINT "CHK_organization_governance_appointment_revocation" CHECK ("revoked_at" IS NULL OR "revoked_at" >= "appointed_at")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_organization_active_founding_owner"
      ON "organization_governance_appointments" ("organization_id")
      WHERE "appointment_type" = 'founding_owner' AND "status" = 'active'
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_organization_governance_appointments_user"
      ON "organization_governance_appointments" ("user_id", "organization_id", "status")
    `);

    // Backfill the current approved organization owner into the distinct governance position.
    await queryRunner.query(`
      WITH candidates AS (
        SELECT DISTINCT ON (membership.organization_id)
          membership.organization_id,
          membership.user_id,
          COALESCE(assignment.assigned_by_user_id, organization.reviewed_by_user_id, organization.created_by_user_id) AS appointed_by_user_id,
          COALESCE(assignment.assigned_at, organization.reviewed_at, organization.created_at) AS appointed_at
        FROM "organization_memberships" membership
        INNER JOIN "organization_membership_roles" assignment
          ON assignment.membership_id = membership.id AND assignment.revoked_at IS NULL
        INNER JOIN "organization_roles" role
          ON role.id = assignment.role_id AND role.key = 'organization_owner'
        INNER JOIN "organizations" organization
          ON organization.id = membership.organization_id
        WHERE membership.status = 'active' AND organization.status = 'active'
        ORDER BY membership.organization_id, assignment.assigned_at ASC
      )
      INSERT INTO "organization_governance_appointments"
        ("organization_id", "user_id", "appointment_type", "status", "appointed_by_user_id", "appointed_at", "reason")
      SELECT organization_id, user_id, 'founding_owner', 'active', appointed_by_user_id, appointed_at,
        'Migrated from the legacy organization_owner assignment.'
      FROM candidates
      ON CONFLICT DO NOTHING
    `);

    // The legacy role is no longer assignable as an operational role.
    await queryRunner.query(`
      UPDATE "organization_roles"
      SET "is_active" = false,
          "name" = 'Legacy Organization Owner',
          "description" = 'Superseded by the separate Founding Owner governance appointment.'
      WHERE "organization_id" IS NULL AND "key" = 'organization_owner'
    `);
    await queryRunner.query(`
      DELETE FROM "organization_role_permissions"
      WHERE "role_id" IN (
        SELECT id FROM "organization_roles"
        WHERE "organization_id" IS NULL AND "key" = 'organization_owner'
      )
    `);

    await queryRunner.query(`
      INSERT INTO "organization_roles" ("organization_id", "key", "name", "description", "is_system")
      VALUES
        (NULL, 'department_manager', 'Department Manager', 'Manages authorized departmental operations. Department-scoped enforcement is required before granting department-sensitive permissions.', true),
        (NULL, 'technician', 'Technician', 'Performs assigned technical, inspection, maintenance and repair duties.', true),
        (NULL, 'asset_custodian', 'Asset Custodian', 'Manages assigned asset custody, acknowledgement and return responsibilities.', true),
        (NULL, 'auditor', 'Auditor', 'Read-only access to explicitly authorized audit and operational records.', true)
      ON CONFLICT ("key") WHERE "organization_id" IS NULL DO NOTHING
    `);

    // Every operational role may open its organization workspace shell. This
    // does not grant asset, membership, custody or other operational access.
    await queryRunner.query(`
      INSERT INTO "organization_role_permissions" ("role_id", "permission_id")
      SELECT r.id, p.id
      FROM "organization_roles" r
      JOIN "permissions" p ON p.key = 'organization.overview.read'
      WHERE r.organization_id IS NULL
        AND r.key IN (
          'organization_owner', 'organization_admin', 'organization_member',
          'asset_manager', 'department_manager', 'technician', 'asset_custodian', 'auditor'
        )
      ON CONFLICT ("role_id", "permission_id") DO NOTHING
    `);

    // Retain legacy assignments for history/transition, but remove their
    // former broad permissions. Legacy accounts keep only the minimal
    // workspace summary permission and must be migrated to a baseline role
    // before receiving operational access again.
    await queryRunner.query(`
      DELETE FROM "organization_role_permissions"
      WHERE "role_id" IN (
        SELECT id FROM "organization_roles"
        WHERE "organization_id" IS NULL AND "key" IN ('organization_admin', 'organization_member')
      )
    `);
    await queryRunner.query(`
      INSERT INTO "organization_role_permissions" ("role_id", "permission_id")
      SELECT r.id, p.id
      FROM "organization_roles" r
      JOIN "permissions" p ON p.key = 'organization.overview.read'
      WHERE r.organization_id IS NULL AND r.key IN ('organization_admin', 'organization_member')
      ON CONFLICT ("role_id", "permission_id") DO NOTHING
    `);

    // Asset Manager is the highest ordinary operational role, not an owner/governance role.
    await queryRunner.query(`
      INSERT INTO "organization_role_permissions" ("role_id", "permission_id")
      SELECT r.id, p.id
      FROM "organization_roles" r
      JOIN "permissions" p ON p.key IN (
        'organization.overview.read',
        'organization.members.read',
        'organization.members.manage',
        'organization.roles.read',
        'organization.roles.manage',
        'organization.roles.permissions.manage',
        'organization.departments.read',
        'organization.departments.manage',
        'organization.assets.read',
        'organization.assets.manage',
        'organization.assets.review',
        'organization.assignments.read',
        'organization.assignments.manage',
        'organization.custody.read',
        'organization.custody.manage',
        'organization.transfers.read',
        'organization.transfers.initiate',
        'organization.transfers.acknowledge',
        'organization.inspections.read',
        'organization.inspections.create',
        'organization.maintenance.read',
        'organization.maintenance.manage',
        'organization.repairs.manage',
        'organization.disposal.request',
        'organization.identifiers.read',
        'organization.identifiers.manage',
        'organization.reports.read',
        'organization.audit.read'
      )
      WHERE r.organization_id IS NULL AND r.key = 'asset_manager'
      ON CONFLICT ("role_id", "permission_id") DO NOTHING
    `);

    // Department Manager receives only workspace/department/report visibility here.
    // Department-sensitive grants are withheld until membership and resource-level scope
    // enforcement are implemented and tested.
    await queryRunner.query(`
      INSERT INTO "organization_role_permissions" ("role_id", "permission_id")
      SELECT r.id, p.id
      FROM "organization_roles" r
      JOIN "permissions" p ON p.key IN (
        'organization.overview.read',
        'organization.departments.read',
        'organization.reports.read'
      )
      WHERE r.organization_id IS NULL AND r.key = 'department_manager'
      ON CONFLICT ("role_id", "permission_id") DO NOTHING
    `);

    await queryRunner.query(`
      INSERT INTO "organization_role_permissions" ("role_id", "permission_id")
      SELECT r.id, p.id
      FROM "organization_roles" r
      JOIN "permissions" p ON p.key IN (
        'organization.assets.read',
        'organization.assignments.read',
        'organization.transfers.read',
        'organization.inspections.read',
        'organization.inspections.create',
        'organization.maintenance.read',
        'organization.maintenance.manage',
        'organization.repairs.manage'
      )
      WHERE r.organization_id IS NULL AND r.key = 'technician'
      ON CONFLICT ("role_id", "permission_id") DO NOTHING
    `);

    await queryRunner.query(`
      INSERT INTO "organization_role_permissions" ("role_id", "permission_id")
      SELECT r.id, p.id
      FROM "organization_roles" r
      JOIN "permissions" p ON p.key IN (
        'organization.assets.read',
        'organization.assignments.read',
        'organization.assignments.manage',
        'organization.custody.read',
        'organization.custody.manage',
        'organization.transfers.read',
        'organization.transfers.initiate',
        'organization.transfers.acknowledge'
      )
      WHERE r.organization_id IS NULL AND r.key = 'asset_custodian'
      ON CONFLICT ("role_id", "permission_id") DO NOTHING
    `);

    await queryRunner.query(`
      INSERT INTO "organization_role_permissions" ("role_id", "permission_id")
      SELECT r.id, p.id
      FROM "organization_roles" r
      JOIN "permissions" p ON p.key IN (
        'organization.overview.read',
        'organization.assets.read',
        'organization.assignments.read',
        'organization.custody.read',
        'organization.transfers.read',
        'organization.inspections.read',
        'organization.maintenance.read',
        'organization.reports.read',
        'organization.audit.read'
      )
      WHERE r.organization_id IS NULL AND r.key = 'auditor'
      ON CONFLICT ("role_id", "permission_id") DO NOTHING
    `);

    // Do not automatically turn any non-global platform appointment into access.
    // Platform role permissions are granted per assignment by an authorized Global Administrator.
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $rbac_down_guard$
      BEGIN
        IF EXISTS (SELECT 1 FROM "organization_governance_appointments") THEN
          RAISE EXCEPTION 'Cannot roll back Founding Owner governance appointments after appointment history exists.';
        END IF;
        IF EXISTS (
          SELECT 1
          FROM "platform_role_permissions" grant_row
          INNER JOIN "permissions" permission ON permission.id = grant_row.permission_id
          WHERE permission.key LIKE 'platform.%'
            AND permission.key IN (
              'platform.overview.view', 'platform.analytics.assets.view',
              'platform.analytics.assets.drilldown', 'platform.analytics.export',
              'platform.users.manage', 'platform.users.approve', 'platform.assets.review',
              'platform.roles.read', 'platform.access.assign', 'platform.access.revoke',
              'platform.settings.manage', 'platform.localization.manage',
              'platform.communications.manage', 'platform.product.manage',
              'platform.marketplace.moderate', 'platform.security.read',
              'platform.security.manage', 'platform.audit.read', 'platform.audit.export',
              'platform.compliance.manage', 'platform.integrations.manage',
              'platform.operations.manage', 'platform.support.manage',
              'platform.disputes.manage', 'platform.owned_assets.read',
              'platform.owned_assets.manage'
            )
        ) THEN
          RAISE EXCEPTION 'Cannot roll back platform permissions while role assignments still reference the new permission catalog.';
        END IF;
        IF EXISTS (
          SELECT 1
          FROM "organization_role_permissions" grant_row
          INNER JOIN "organization_roles" role ON role.id = grant_row.role_id
          INNER JOIN "permissions" permission ON permission.id = grant_row.permission_id
          WHERE role.organization_id IS NOT NULL
            AND permission.key IN (
              'organization.overview.read', 'organization.assets.review',
              'organization.governance.read', 'organization.governance.manage',
              'organization.departments.read', 'organization.departments.manage',
              'organization.roles.read', 'organization.roles.permissions.manage', 'organization.assignments.read',
              'organization.assignments.manage', 'organization.custody.read',
              'organization.custody.manage', 'organization.transfers.read',
              'organization.transfers.initiate', 'organization.transfers.acknowledge',
              'organization.transfers.complete', 'organization.inspections.read',
              'organization.inspections.create', 'organization.inspections.exception.approve',
              'organization.maintenance.read', 'organization.maintenance.manage',
              'organization.repairs.manage', 'organization.disposal.request',
              'organization.disposal.approve', 'organization.disposal.confirm',
              'organization.identifiers.read', 'organization.identifiers.manage',
              'organization.reports.read', 'organization.audit.read',
              'organization.marketplace.participation.manage',
              'organization.marketplace.representatives.manage'
            )
        ) THEN
          RAISE EXCEPTION 'Cannot roll back organization permissions while custom organization roles still reference the new permission catalog.';
        END IF;
      END;
      $rbac_down_guard$;
    `);
    await queryRunner.query(`
      DELETE FROM "organization_role_permissions"
      WHERE "role_id" IN (
        SELECT id FROM "organization_roles"
        WHERE "organization_id" IS NULL
          AND "key" IN ('department_manager', 'technician', 'asset_custodian', 'auditor')
      )
    `);
    await queryRunner.query(`
      DROP TABLE "organization_governance_appointments"
    `);
    await queryRunner.query(`
      UPDATE "organization_roles"
      SET "is_active" = true,
          "name" = 'Organization Owner',
          "description" = 'Primary owner of an approved organization workspace.'
      WHERE "organization_id" IS NULL AND "key" = 'organization_owner'
    `);
    await queryRunner.query(`
      INSERT INTO "organization_role_permissions" ("role_id", "permission_id")
      SELECT r.id, p.id
      FROM "organization_roles" r
      CROSS JOIN "permissions" p
      WHERE r.organization_id IS NULL
        AND r.key = 'organization_owner'
        AND p.key IN (
          'organization.members.read',
          'organization.members.manage',
          'organization.roles.manage',
          'organization.assets.read',
          'organization.assets.manage'
        )
      ON CONFLICT ("role_id", "permission_id") DO NOTHING
    `);
    await queryRunner.query(`
      INSERT INTO "organization_role_permissions" ("role_id", "permission_id")
      SELECT r.id, p.id
      FROM "organization_roles" r
      CROSS JOIN "permissions" p
      WHERE r.organization_id IS NULL AND r.key = 'organization_admin'
        AND p.key IN (
          'organization.members.read', 'organization.members.manage',
          'organization.roles.manage', 'organization.assets.read', 'organization.assets.manage'
        )
      ON CONFLICT ("role_id", "permission_id") DO NOTHING
    `);
    await queryRunner.query(`
      INSERT INTO "organization_role_permissions" ("role_id", "permission_id")
      SELECT r.id, p.id
      FROM "organization_roles" r
      CROSS JOIN "permissions" p
      WHERE r.organization_id IS NULL AND r.key = 'organization_member'
        AND p.key = 'organization.assets.read'
      ON CONFLICT ("role_id", "permission_id") DO NOTHING
    `);
    await queryRunner.query(`
      DELETE FROM "organization_role_permissions"
      WHERE "permission_id" IN (
        SELECT id FROM "permissions" WHERE "key" IN (
          'organization.overview.read', 'organization.assets.review', 'organization.governance.read', 'organization.governance.manage',
          'organization.departments.read', 'organization.departments.manage',
          'organization.roles.read', 'organization.roles.permissions.manage', 'organization.assignments.read',
          'organization.assignments.manage', 'organization.custody.read',
          'organization.custody.manage', 'organization.transfers.read',
          'organization.transfers.initiate', 'organization.transfers.acknowledge',
          'organization.transfers.complete', 'organization.inspections.read',
          'organization.inspections.create', 'organization.inspections.exception.approve',
          'organization.maintenance.read', 'organization.maintenance.manage',
          'organization.repairs.manage', 'organization.disposal.request',
          'organization.disposal.approve', 'organization.disposal.confirm',
          'organization.identifiers.read', 'organization.identifiers.manage',
          'organization.reports.read', 'organization.audit.read',
          'organization.marketplace.participation.manage',
          'organization.marketplace.representatives.manage'
        )
      )
    `);
    await queryRunner.query(`
      DELETE FROM "organization_roles"
      WHERE "organization_id" IS NULL
        AND "key" IN ('department_manager', 'technician', 'asset_custodian', 'auditor')
    `);
    await queryRunner.query(`
      DELETE FROM "permissions"
      WHERE "key" IN (
        'platform.overview.view', 'platform.analytics.assets.view',
        'platform.analytics.assets.drilldown', 'platform.analytics.export',
        'platform.users.manage', 'platform.users.approve', 'platform.assets.review', 'platform.roles.read',
        'platform.access.assign', 'platform.access.revoke', 'platform.settings.manage',
        'platform.localization.manage', 'platform.communications.manage',
        'platform.product.manage', 'platform.marketplace.moderate',
        'platform.security.read', 'platform.security.manage', 'platform.audit.read',
        'platform.audit.export', 'platform.compliance.manage',
        'platform.integrations.manage', 'platform.operations.manage',
        'platform.support.manage', 'platform.disputes.manage',
        'platform.owned_assets.read', 'platform.owned_assets.manage',
        'organization.overview.read', 'organization.assets.review', 'organization.governance.read', 'organization.governance.manage',
        'organization.departments.read', 'organization.departments.manage',
        'organization.roles.read', 'organization.roles.permissions.manage', 'organization.assignments.read',
        'organization.assignments.manage', 'organization.custody.read',
        'organization.custody.manage', 'organization.transfers.read',
        'organization.transfers.initiate', 'organization.transfers.acknowledge',
        'organization.transfers.complete', 'organization.inspections.read',
        'organization.inspections.create', 'organization.inspections.exception.approve',
        'organization.maintenance.read', 'organization.maintenance.manage',
        'organization.repairs.manage', 'organization.disposal.request',
        'organization.disposal.approve', 'organization.disposal.confirm',
        'organization.identifiers.read', 'organization.identifiers.manage',
        'organization.reports.read', 'organization.audit.read',
        'organization.marketplace.participation.manage',
        'organization.marketplace.representatives.manage'
      )
    `);
    await queryRunner.query(`
      ALTER TABLE "platform_roles"
      DROP CONSTRAINT IF EXISTS "CHK_platform_roles_role"
    `);
    await queryRunner.query(`
      ALTER TABLE "platform_roles"
      ADD CONSTRAINT "CHK_platform_roles_role"
      CHECK ("role" IN ('Global Administrator', 'Central Platform Administrator'))
    `);
    await queryRunner.query(`
      ALTER TABLE "platform_roles"
      ALTER COLUMN "role" TYPE varchar(30)
    `);
  }
}
