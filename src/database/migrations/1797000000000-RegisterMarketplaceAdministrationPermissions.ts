import { MigrationInterface, QueryRunner } from 'typeorm';

const MARKETPLACE_PERMISSION_KEYS = [
  'marketplace.overview.view',
  'marketplace.listings.review',
  'marketplace.listings.moderate',
  'marketplace.participants.manage',
  'marketplace.trust.review',
  'marketplace.disputes.manage',
  'marketplace.policies.manage',
  'marketplace.analytics.view',
  'marketplace.settings.manage',
] as const;

export class RegisterMarketplaceAdministrationPermissions1797000000000
  implements MigrationInterface {
  name = 'RegisterMarketplaceAdministrationPermissions1797000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(\`
      INSERT INTO "permissions" ("key", "name", "description", "scope") VALUES
        ('marketplace.overview.view', 'View Marketplace administration overview', 'View Marketplace operational summaries and administrative status without unrestricted access to private participant records.', 'marketplace'),
        ('marketplace.listings.review', 'Review Marketplace listings', 'Review listing submissions and record policy-based publication decisions within Marketplace authority.', 'marketplace'),
        ('marketplace.listings.moderate', 'Moderate Marketplace listings', 'Restrict, suspend, withdraw or restore listings under Marketplace trust and safety policy without changing canonical asset ownership or custody.', 'marketplace'),
        ('marketplace.participants.manage', 'Manage Marketplace participants', 'Manage Marketplace-specific participant eligibility and access controls without changing central identity status or AssetPass App entitlement.', 'marketplace'),
        ('marketplace.trust.review', 'Review Marketplace trust evidence', 'Review seller authority evidence, listing evidence, safety reports and risk signals within the Marketplace trust workflow.', 'marketplace'),
        ('marketplace.disputes.manage', 'Manage Marketplace disputes', 'Manage Marketplace disputes and escalations within assigned case scope and applicable evidence controls.', 'marketplace'),
        ('marketplace.policies.manage', 'Manage Marketplace policies', 'Manage Marketplace-specific participation, listing, trust and moderation policies within approved authority.', 'marketplace'),
        ('marketplace.analytics.view', 'View Marketplace analytics', 'View permission-aware Marketplace aggregate and operational analytics; sensitive participant-level drill-down requires separate purpose-bound authorization.', 'marketplace'),
        ('marketplace.settings.manage', 'Manage Marketplace settings', 'Manage Marketplace-specific configuration without granting access to AssetPass App or global platform settings.', 'marketplace')
      ON CONFLICT ("key") DO NOTHING
    \`);

    const conflicts = await queryRunner.query(\`
      SELECT "key", "scope"
      FROM "permissions"
      WHERE "key" = ANY($1::text[])
        AND "scope" <> 'marketplace'
    \`, [MARKETPLACE_PERMISSION_KEYS]);
    if (conflicts.length) {
      throw new Error(
        'Marketplace permission keys already exist outside the Marketplace scope: ' +
        conflicts.map((row: { key: string }) => row.key).join(', '),
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const assigned = await queryRunner.query(\`
      SELECT permission."key"
      FROM "platform_role_permissions" grant_row
      INNER JOIN "permissions" permission ON permission.id = grant_row.permission_id
      WHERE permission."scope" = 'marketplace'
      LIMIT 1
    \`);
    if (assigned.length) {
      throw new Error(
        'Cannot remove Marketplace permissions while platform role grants still reference them.',
      );
    }

    await queryRunner.query(\`
      DELETE FROM "permissions"
      WHERE "scope" = 'marketplace'
        AND "key" = ANY($1::text[])
    \`, [MARKETPLACE_PERMISSION_KEYS]);
  }
}
