import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import type { ApplicationRegistrationSource } from './utils/application-registration-source';

type EntitlementRow = {
  application_key: 'assetpass_app' | 'marketplace';
  granted_at: Date | string;
};

type MembershipPermissionRow = { membership_id: string; role_key: string };

const APPLICATIONS = ['assetpass_app', 'marketplace'] as const;
const ORGANIZATION_MARKETPLACE_CONSENT_VERSION = '2026-11-28';
const ORGANIZATION_MARKETPLACE_CONSENT_SOURCES = ['assetpass_app', 'marketplace'] as const;
const ORGANIZATION_MARKETPLACE_CONSENT_TEXT =
  'The organisation explicitly chooses to participate in AssetPass Marketplace. Participation does not itself establish legal ownership, custody, seller authority, or authority to list or dispose of any asset. Only currently authorised representatives may act for the organisation, and separate asset-level authority checks remain required.';
const AUTHORITY_BASES = [
  'organization_owner_approval',
  'organization_admin_approval',
  'documented_delegation',
  'legal_representative_verification',
] as const;

@Injectable()
export class ApplicationEntitlementsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async getUserEntitlements(userId: string) {
    const rows = await this.dataSource.query<EntitlementRow[]>(
      `SELECT application_key, granted_at
       FROM user_application_entitlements
       WHERE user_id = $1 AND revoked_at IS NULL
       ORDER BY application_key ASC`,
      [userId],
    );
    const active = new Map<string, Date | string>(rows.map((row): [string, Date | string] => [row.application_key, row.granted_at]));
    return {
      assetpassApp: {
        active: active.has('assetpass_app'),
        grantedAt: active.get('assetpass_app') ?? null,
      },
      marketplace: {
        active: active.has('marketplace'),
        grantedAt: active.get('marketplace') ?? null,
      },
    };
  }

  async optInIndividualMarketplace(
    userId: string,
    acknowledgementAccepted: unknown,
    marketplaceTermsAccepted: unknown,
    sourceApplication: ApplicationRegistrationSource,
  ) {
    if (marketplaceTermsAccepted !== true) {
      throw new BadRequestException('Accept the current Marketplace terms before opting in.');
    }
    if (acknowledgementAccepted !== true) {
      throw new BadRequestException('Confirm the Marketplace participation acknowledgement before opting in.');
    }

    return this.dataSource.transaction(async (manager) => {
      const users = await manager.query(
        `SELECT id FROM users
         WHERE id = $1 AND status = 'active'
           AND approval_status = 'approved' AND deactivated_at IS NULL
         FOR UPDATE`,
        [userId],
      );
      if (!users.length) {
        throw new ForbiddenException('An approved, active account is required.');
      }

      await manager.query(
        `INSERT INTO user_consents
           (user_id, consent_type, version, accepted_at, source)
         VALUES
           ($1, 'marketplace_terms_of_service', '2026-11-28.v1', NOW(), $2),
           ($1, 'marketplace_participation', '2026-11-28.v1', NOW(), $2)
         ON CONFLICT ("user_id", "consent_type", "version") DO NOTHING`,
        [userId, sourceApplication],
      );

      const existing = await manager.query(
        `SELECT id, granted_at FROM user_application_entitlements
         WHERE user_id = $1 AND application_key = 'marketplace'
           AND revoked_at IS NULL
         LIMIT 1`,
        [userId],
      ) as Array<{ id: string; granted_at: Date | string }>;
      if (existing.length) {
        return { active: true, grantedAt: existing[0].granted_at };
      }

      const inserted = await manager.query(
        `INSERT INTO user_application_entitlements
           (user_id, application_key, grant_source)
         VALUES ($1, 'marketplace', 'explicit_individual_opt_in')
         RETURNING id, granted_at`,
        [userId],
      ) as Array<{ id: string; granted_at: Date | string }>;

      await this.writeAudit(manager, userId, 'marketplace.individual.opted_in', 'user_application_entitlement', inserted[0].id, {
        application: 'marketplace',
        grantSource: 'explicit_individual_opt_in',
        acknowledgementAccepted: true,
        marketplaceTermsAccepted: true,
        sourceApplication,
      });
      return { active: true, grantedAt: inserted[0].granted_at };
    });
  }

  async optInIndividualApp(
    userId: string,
    input: {
      profile?: Record<string, unknown>;
      termsAccepted?: unknown;
      privacyNoticeAcknowledged?: unknown;
    },
  ) {
    const profile = input?.profile ?? {};
    const firstName = typeof profile.firstName === 'string' ? profile.firstName.trim() : '';
    const middleName = typeof profile.middleName === 'string' ? profile.middleName.trim() : '';
    const lastName = typeof profile.lastName === 'string' ? profile.lastName.trim() : '';
    const phoneNumber = typeof profile.phoneNumber === 'string'
      ? profile.phoneNumber.trim().replace(/[\s()-]/g, '')
      : '';
    const alternativePhone = typeof profile.alternativePhone === 'string'
      ? profile.alternativePhone.trim().replace(/[\s()-]/g, '')
      : '';
    const countryCode = typeof profile.countryCode === 'string' ? profile.countryCode.trim().toUpperCase() : '';
    const county = optionalProfileText(profile.county, 160);
    const city = optionalProfileText(profile.city, 160);
    const physicalAddress = optionalProfileText(profile.physicalAddress, 2000);
    const postalAddress = optionalProfileText(profile.postalAddress, 200);
    const occupation = optionalProfileText(profile.occupation, 160);
    const preferredContactMethod = profile.preferredContactMethod === 'phone' ? 'phone' : 'email';
    const fullName = [firstName, middleName, lastName].filter(Boolean).join(' ');

    if (!firstName || firstName.length > 100 || !lastName || lastName.length > 100 || middleName.length > 100 || fullName.length > 200) {
      throw new BadRequestException('Enter valid first and last names before enabling AssetPass App.');
    }
    if (!/^\+?[0-9]{9,15}$/.test(phoneNumber) || (alternativePhone && !/^\+?[0-9]{9,15}$/.test(alternativePhone))) {
      throw new BadRequestException('Enter a valid primary phone number and, if provided, a valid alternative phone number.');
    }
    if (!/^[A-Z]{2}$/.test(countryCode)) {
      throw new BadRequestException('Select a valid country before enabling AssetPass App.');
    }
    if (input?.termsAccepted !== true || input?.privacyNoticeAcknowledged !== true) {
      throw new BadRequestException('Accept the App terms and acknowledge the App privacy notice before enabling AssetPass App.');
    }

    return this.dataSource.transaction(async (manager) => {
      const users = await manager.query(
        `SELECT id FROM users
         WHERE id = $1 AND status = 'active'
           AND approval_status = 'approved' AND deactivated_at IS NULL
         FOR UPDATE`,
        [userId],
      );
      if (!users.length) throw new ForbiddenException('An approved, active account is required.');

      const marketplaceEntitlements = await manager.query(
        `SELECT id FROM user_application_entitlements
         WHERE user_id = $1 AND application_key = 'marketplace'
           AND revoked_at IS NULL FOR SHARE`,
        [userId],
      );
      if (!marketplaceEntitlements.length) {
        throw new ConflictException('An active Marketplace entitlement is required to activate AssetPass App from Marketplace.');
      }

      await manager.query(
        `INSERT INTO user_profiles
           (user_id, first_name, middle_name, last_name, phone_number, alternative_phone,
            country_code, county, city, physical_address, postal_address, occupation, preferred_contact_method)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (user_id) DO UPDATE SET
           first_name = EXCLUDED.first_name, middle_name = EXCLUDED.middle_name,
           last_name = EXCLUDED.last_name, phone_number = EXCLUDED.phone_number,
           alternative_phone = EXCLUDED.alternative_phone, country_code = EXCLUDED.country_code,
           county = EXCLUDED.county, city = EXCLUDED.city,
           physical_address = EXCLUDED.physical_address, postal_address = EXCLUDED.postal_address,
           occupation = EXCLUDED.occupation, preferred_contact_method = EXCLUDED.preferred_contact_method,
           updated_at = NOW()`,
        [userId, firstName, middleName || null, lastName, phoneNumber, alternativePhone || null, countryCode, county, city, physicalAddress, postalAddress, occupation, preferredContactMethod],
      );
      await manager.query('UPDATE users SET full_name = $2, updated_at = NOW() WHERE id = $1', [userId, fullName]);

      const consentVersion = '2026-11-09';
      await manager.query(
        `INSERT INTO user_application_consents
           (user_id, application_key, consent_type, version, accepted_at, source)
         VALUES
           ($1, 'assetpass_app', 'terms_of_service', $2, NOW(), 'app_activation'),
           ($1, 'assetpass_app', 'privacy_notice', $2, NOW(), 'app_activation')
         ON CONFLICT (user_id, application_key, consent_type, version) DO NOTHING`,
        [userId, consentVersion],
      );

      const existing = await manager.query(
        `SELECT id, granted_at FROM user_application_entitlements
         WHERE user_id = $1 AND application_key = 'assetpass_app'
           AND revoked_at IS NULL LIMIT 1`,
        [userId],
      ) as Array<{ id: string; granted_at: Date | string }>;
      if (existing.length) {
        await this.writeAudit(manager, userId, 'assetpass_app.profile.confirmed', 'user_profile', userId, {
          application: 'assetpass_app', consentVersion, profileConfirmed: true,
        });
        return { active: true, grantedAt: existing[0].granted_at, alreadyActive: true };
      }

      const inserted = await manager.query(
        `INSERT INTO user_application_entitlements
           (user_id, application_key, grant_source)
         VALUES ($1, 'assetpass_app', 'explicit_individual_app_opt_in')
         RETURNING id, granted_at`,
        [userId],
      ) as Array<{ id: string; granted_at: Date | string }>;
      await this.writeAudit(manager, userId, 'assetpass_app.individual.opted_in', 'user_application_entitlement', inserted[0].id, {
        application: 'assetpass_app', grantSource: 'explicit_individual_app_opt_in',
        consentVersion, profileConfirmed: true,
      });
      return { active: true, grantedAt: inserted[0].granted_at, alreadyActive: false };
    });
  }


  async revokeIndividualMarketplace(userId: string, reasonInput: unknown) {
    const reason = this.requireReason(reasonInput);
    return this.dataSource.transaction(async (manager) => {
      await manager.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
      const rows = await manager.query(
        `UPDATE user_application_entitlements
         SET revoked_at = NOW(), revoked_by_user_id = $1, revocation_reason = $2
         WHERE user_id = $1 AND application_key = 'marketplace'
           AND revoked_at IS NULL
         RETURNING id`,
        [userId, reason],
      ) as Array<{ id: string }>;
      if (!rows.length) {
        throw new NotFoundException('No active individual Marketplace entitlement exists.');
      }
      await this.writeAudit(manager, userId, 'marketplace.individual.revoked', 'user_application_entitlement', rows[0].id, {
        application: 'marketplace',
        reason,
      });
      return { active: false, revoked: true };
    });
  }

  async getOrganizationEntitlements(actorUserId: string, organizationId: string) {
    await this.assertOrganizationPermission(
      this.dataSource.manager,
      actorUserId,
      organizationId,
    );
    const rows = await this.dataSource.query<EntitlementRow[]>(
      `SELECT application_key, granted_at
       FROM organization_application_entitlements
       WHERE organization_id = $1 AND revoked_at IS NULL
       ORDER BY application_key ASC`,
      [organizationId],
    );
    const active = new Map(rows.map((row) => [row.application_key, row.granted_at]));
    return {
      organizationId,
      assetpassApp: {
        active: active.has('assetpass_app'),
        grantedAt: active.get('assetpass_app') ?? null,
      },
      marketplace: {
        active: active.has('marketplace'),
        grantedAt: active.get('marketplace') ?? null,
      },
    };
  }

  async optInOrganizationMarketplace(
    actorUserId: string,
    organizationId: string,
    acknowledgementAccepted: unknown,
    consentVersion: unknown,
    sourceApplication: unknown,
  ) {
    const consentSource = this.requireConsentSource(sourceApplication);
    if (acknowledgementAccepted !== true) {
      throw new BadRequestException('Explicit organisation Marketplace participation acknowledgement is required.');
    }
    if (consentVersion !== ORGANIZATION_MARKETPLACE_CONSENT_VERSION) {
      throw new BadRequestException('The Marketplace participation notice has changed. Review it and try again.');
    }
    return this.dataSource.transaction(async (manager) => {
      const organizations = await manager.query(
        `SELECT id FROM organizations WHERE id = $1 AND status = 'active' FOR UPDATE`,
        [organizationId],
      );
      if (!organizations.length) {
        throw new NotFoundException('An active organization is required.');
      }
      const authority = await this.assertOrganizationPermission(manager, actorUserId, organizationId);

      const existing = await manager.query(
        `SELECT id, granted_at FROM organization_application_entitlements
         WHERE organization_id = $1 AND application_key = 'marketplace'
           AND revoked_at IS NULL LIMIT 1`,
        [organizationId],
      ) as Array<{ id: string; granted_at: Date | string }>;
      if (existing.length) {
        return { active: true, grantedAt: existing[0].granted_at };
      }

      const inserted = await manager.query(
        `INSERT INTO organization_application_entitlements
           (organization_id, application_key, granted_by_user_id, grant_source)
         VALUES ($1, 'marketplace', $2, 'explicit_organization_opt_in')
         RETURNING id, granted_at`,
        [organizationId, actorUserId],
      ) as Array<{ id: string; granted_at: Date | string }>;
      await manager.query(
        `INSERT INTO organization_marketplace_consents
           (organization_id, actor_user_id, entitlement_id, source_application,
            authority_membership_id, authority_role_key, action, consent_version,
            acknowledgement_accepted, acknowledgement_text)
         VALUES ($1, $2, $3, $4, $5, $6, 'opted_in', $7, TRUE, $8)`,
        [
          organizationId,
          actorUserId,
          inserted[0].id,
          consentSource,
          authority.membership_id,
          authority.role_key,
          ORGANIZATION_MARKETPLACE_CONSENT_VERSION,
          ORGANIZATION_MARKETPLACE_CONSENT_TEXT,
        ],
      );
      await this.writeAudit(manager, actorUserId, 'marketplace.organization.opted_in', 'organization_application_entitlement', inserted[0].id, {
        organizationId,
        application: 'marketplace',
      });
      return { active: true, grantedAt: inserted[0].granted_at };
    });
  }

  async revokeOrganizationMarketplace(
    actorUserId: string,
    organizationId: string,
    reasonInput: unknown,
    sourceApplication: unknown,
  ) {
    const reason = this.requireReason(reasonInput);
    const consentSource = this.requireConsentSource(sourceApplication);
    return this.dataSource.transaction(async (manager) => {
      const authority = await this.assertOrganizationPermission(manager, actorUserId, organizationId);
      const rows = await manager.query(
        `UPDATE organization_application_entitlements
         SET revoked_at = NOW(), revoked_by_user_id = $1, revocation_reason = $2
         WHERE organization_id = $3 AND application_key = 'marketplace'
           AND revoked_at IS NULL
         RETURNING id`,
        [actorUserId, reason, organizationId],
      ) as Array<{ id: string }>;
      if (!rows.length) {
        throw new NotFoundException('No active organization Marketplace entitlement exists.');
      }
      await manager.query(
        `UPDATE organization_marketplace_representatives
         SET revoked_at = NOW(), revoked_by_user_id = $1,
             revocation_reason = 'Organization Marketplace participation revoked: ' || $2
         WHERE organization_id = $3 AND revoked_at IS NULL`,
        [actorUserId, reason, organizationId],
      );
      await manager.query(
        `INSERT INTO organization_marketplace_consents
           (organization_id, actor_user_id, entitlement_id, source_application,
            authority_membership_id, authority_role_key, action, acknowledgement_accepted, reason)
         VALUES ($1, $2, $3, $4, $5, $6, 'opted_out', FALSE, $7)`,
        [
          organizationId,
          actorUserId,
          rows[0].id,
          consentSource,
          authority.membership_id,
          authority.role_key,
          reason,
        ],
      );
      await this.writeAudit(manager, actorUserId, 'marketplace.organization.revoked', 'organization_application_entitlement', rows[0].id, {
        organizationId,
        application: 'marketplace',
        reason,
      });
      return { active: false, revoked: true };
    });
  }

  async getOrganizationMarketplaceParticipation(actorUserId: string, organizationId: string) {
    await this.assertOrganizationPermission(this.dataSource.manager, actorUserId, organizationId);
    const entitlementRows = await this.dataSource.query(
      `SELECT id, granted_at, revoked_at, revoked_by_user_id, revocation_reason
       FROM organization_application_entitlements
       WHERE organization_id = $1 AND application_key = 'marketplace'
       ORDER BY granted_at DESC`,
      [organizationId],
    );
    const representatives = await this.dataSource.query(
      `SELECT
         representation.id,
         representation.user_id AS "userId",
         representative.full_name AS "fullName",
         representative.email,
         representation.authority_basis AS "authorityBasis",
         representation.authority_reference AS "authorityReference",
         representation.effective_at AS "effectiveAt",
         representation.expires_at AS "expiresAt",
         representation.revoked_at AS "revokedAt",
         representation.revocation_reason AS "revocationReason",
         membership.status AS "membershipStatus",
         representative.status AS "accountStatus",
         representative.approval_status AS "approvalStatus",
         (representation.expires_at IS NOT NULL AND representation.expires_at <= NOW()) AS "expired",
         (representation.effective_at > NOW()) AS "scheduled",
         (
           representation.revoked_at IS NULL
           AND representation.effective_at <= NOW()
           AND (representation.expires_at IS NULL OR representation.expires_at > NOW())
           AND membership.status = 'active'
           AND representative.status = 'active'
           AND representative.approval_status = 'approved'
           AND representative.deactivated_at IS NULL
         ) AS "currentlyEffective",
         grantor.full_name AS "grantedByName"
       FROM organization_marketplace_representatives representation
       INNER JOIN users representative ON representative.id = representation.user_id
       INNER JOIN organization_memberships membership
         ON membership.id = representation.membership_id
         AND membership.organization_id = representation.organization_id
         AND membership.user_id = representation.user_id
       LEFT JOIN users grantor ON grantor.id = representation.granted_by_user_id
       WHERE representation.organization_id = $1
       ORDER BY representation.created_at DESC`,
      [organizationId],
    );
    const consents = await this.dataSource.query(
      `SELECT
         consent.id,
         consent.action,
         consent.source_application AS "sourceApplication",
         consent.authority_role_key AS "authorityRoleKey",
         consent.authority_membership_id AS "authorityMembershipId",
         consent.consent_version AS "consentVersion",
         consent.acknowledgement_accepted AS "acknowledgementAccepted",
         consent.acknowledgement_text AS "acknowledgementText",
         consent.reason,
         consent.created_at AS "recordedAt",
         actor.full_name AS "actorName",
         actor.email AS "actorEmail"
       FROM organization_marketplace_consents consent
       INNER JOIN users actor ON actor.id = consent.actor_user_id
       WHERE consent.organization_id = $1
       ORDER BY consent.created_at DESC`,
      [organizationId],
    );
    const activeEntitlement = entitlementRows.find((row: { revoked_at: Date | string | null }) => !row.revoked_at) ?? null;
    return {
      organizationId,
      marketplace: {
        active: Boolean(activeEntitlement),
        grantedAt: activeEntitlement?.granted_at ?? null,
        revokedAt: activeEntitlement?.revoked_at ?? null,
        revocationReason: activeEntitlement?.revocation_reason ?? null,
      },
      entitlementHistory: entitlementRows,
      representatives,
      consentHistory: consents,
      consentVersion: ORGANIZATION_MARKETPLACE_CONSENT_VERSION,
      acknowledgementText: ORGANIZATION_MARKETPLACE_CONSENT_TEXT,
    };
  }

  async grantOrganizationRepresentative(
    actorUserId: string,
    organizationId: string,
    input: {
      userId?: unknown;
      authorityBasis?: unknown;
      authorityReference?: unknown;
      effectiveAt?: unknown;
      expiresAt?: unknown;
    },
  ) {
    const userId = typeof input?.userId === 'string' ? input.userId.trim() : '';
    const authorityBasis = input?.authorityBasis;
    const authorityReference = typeof input?.authorityReference === 'string'
      ? input.authorityReference.trim()
      : '';
    if (!isUuid(userId) || !AUTHORITY_BASES.includes(authorityBasis as typeof AUTHORITY_BASES[number])) {
      throw new BadRequestException('Provide a valid user and Marketplace representation authority basis.');
    }
    if (
      (authorityBasis === 'documented_delegation' || authorityBasis === 'legal_representative_verification') &&
      !authorityReference
    ) {
      throw new BadRequestException('An authority reference is required for this representation basis.');
    }
    if (authorityReference.length > 2000) {
      throw new BadRequestException('The authority reference is too long.');
    }

    const effectiveAt = parseDate(input.effectiveAt, 'effectiveAt') ?? new Date();
    const expiresAt = parseDate(input.expiresAt, 'expiresAt');
    if (expiresAt && expiresAt <= effectiveAt) {
      throw new BadRequestException('The representation expiry must be later than its effective date.');
    }

    return this.dataSource.transaction(async (manager) => {
      const organizations = await manager.query(
        `SELECT id FROM organizations WHERE id = $1 AND status = 'active' FOR UPDATE`,
        [organizationId],
      );
      if (!organizations.length) {
        throw new NotFoundException('An active organization is required.');
      }
      const grantorMembership = await this.assertOrganizationPermission(
        manager,
        actorUserId,
        organizationId,
      );
      if (
        (authorityBasis === 'organization_owner_approval' && !['founding_owner', 'organization_owner'].includes(grantorMembership.role_key)) ||
        (authorityBasis === 'organization_admin_approval' && grantorMembership.role_key !== 'organization_admin')
      ) {
        throw new ForbiddenException('The selected authority basis does not match the grantor organization role.');
      }
      const entitlement = await manager.query(
        `SELECT id FROM organization_application_entitlements
         WHERE organization_id = $1 AND application_key = 'marketplace'
           AND revoked_at IS NULL LIMIT 1`,
        [organizationId],
      );
      if (!entitlement.length) {
        throw new ConflictException('The organization must opt into Marketplace before representatives can be granted.');
      }

      const target = await manager.query(
        `SELECT m.id
         FROM organization_memberships m
         INNER JOIN users u ON u.id = m.user_id
         WHERE m.organization_id = $1 AND m.user_id = $2
           AND m.status = 'active'
           AND u.status = 'active' AND u.approval_status = 'approved'
           AND u.deactivated_at IS NULL
         LIMIT 1`,
        [organizationId, userId],
      );
      if (!target.length) {
        throw new ForbiddenException('The representative must have an approved active account and active membership in this organization.');
      }

      await manager.query(
        `UPDATE organization_marketplace_representatives
         SET revoked_at = expires_at,
             revoked_by_user_id = NULL,
             revocation_reason = 'Representation grant expired before a new grant was issued.'
         WHERE organization_id = $1 AND user_id = $2
           AND revoked_at IS NULL AND expires_at IS NOT NULL
           AND expires_at <= NOW()`,
        [organizationId, userId],
      );
      const current = await manager.query(
        `SELECT id FROM organization_marketplace_representatives
         WHERE organization_id = $1 AND user_id = $2 AND revoked_at IS NULL
         LIMIT 1`,
        [organizationId, userId],
      );
      if (current.length) {
        throw new ConflictException('This person already has a current Marketplace representation grant.');
      }

      const inserted = await manager.query(
        `INSERT INTO organization_marketplace_representatives
           (organization_id, user_id, membership_id, granted_by_user_id, granted_by_membership_id,
            authority_basis, authority_reference, effective_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, effective_at, expires_at`,
        [
          organizationId,
          userId,
          target[0].id,
          actorUserId,
          grantorMembership.membership_id,
          authorityBasis,
          authorityReference || null,
          effectiveAt,
          expiresAt,
        ],
      ) as Array<{ id: string; effective_at: Date | string; expires_at: Date | string | null }>;
      await this.writeAudit(manager, actorUserId, 'marketplace.organization.representative.granted', 'organization_marketplace_representative', inserted[0].id, {
        organizationId,
        representativeUserId: userId,
        authorityBasis,
        effectiveAt,
        expiresAt,
      });
      return {
        id: inserted[0].id,
        organizationId,
        userId,
        effectiveAt: inserted[0].effective_at,
        expiresAt: inserted[0].expires_at,
      };
    });
  }

  async revokeOrganizationRepresentative(
    actorUserId: string,
    organizationId: string,
    grantId: string,
    reasonInput: unknown,
  ) {
    const reason = this.requireReason(reasonInput);
    return this.dataSource.transaction(async (manager) => {
      await this.assertOrganizationPermission(manager, actorUserId, organizationId);
      const rows = await manager.query(
        `UPDATE organization_marketplace_representatives
         SET revoked_at = NOW(), revoked_by_user_id = $1, revocation_reason = $2
         WHERE id = $3 AND organization_id = $4 AND revoked_at IS NULL
         RETURNING id, user_id`,
        [actorUserId, reason, grantId, organizationId],
      ) as Array<{ id: string; user_id: string }>;
      if (!rows.length) {
        throw new NotFoundException('An active Marketplace representation grant was not found.');
      }
      await this.writeAudit(manager, actorUserId, 'marketplace.organization.representative.revoked', 'organization_marketplace_representative', rows[0].id, {
        organizationId,
        representativeUserId: rows[0].user_id,
        reason,
      });
      return { id: rows[0].id, revoked: true };
    });
  }

  async getCurrentMarketplaceRepresentations(userId: string) {
    return this.dataSource.query(
      `SELECT
         representative.id AS grant_id,
         organization.id AS organization_id,
         organization.display_name,
         representative.effective_at,
         representative.expires_at,
         representative.authority_basis
       FROM organization_marketplace_representatives representative
       INNER JOIN organizations organization
         ON organization.id = representative.organization_id
       INNER JOIN organization_application_entitlements entitlement
         ON entitlement.organization_id = organization.id
         AND entitlement.application_key = 'marketplace'
         AND entitlement.revoked_at IS NULL
       INNER JOIN organization_memberships membership
         ON membership.id = representative.membership_id
         AND membership.organization_id = organization.id
         AND membership.user_id = representative.user_id
         AND membership.status = 'active'
       INNER JOIN users user_account
         ON user_account.id = representative.user_id
       WHERE representative.user_id = $1
         AND representative.revoked_at IS NULL
         AND representative.effective_at <= NOW()
         AND (representative.expires_at IS NULL OR representative.expires_at > NOW())
         AND organization.status = 'active'
         AND user_account.status = 'active'
         AND user_account.approval_status = 'approved'
         AND user_account.deactivated_at IS NULL
       ORDER BY organization.display_name ASC`,
      [userId],
    );
  }

  private async assertOrganizationPermission(
    manager: EntityManager,
    actorUserId: string,
    organizationId: string,
  ): Promise<MembershipPermissionRow> {
    const foundingOwnerRows = await manager.query(
      `SELECT membership.id AS membership_id, 'founding_owner' AS role_key
       FROM organization_memberships membership
       INNER JOIN organizations organization
         ON organization.id = membership.organization_id
       INNER JOIN users user_account ON user_account.id = membership.user_id
       INNER JOIN organization_governance_appointments appointment
         ON appointment.organization_id = organization.id
         AND appointment.user_id = membership.user_id
         AND appointment.appointment_type = 'founding_owner'
         AND appointment.status = 'active'
       WHERE membership.organization_id = $1
         AND membership.user_id = $2
         AND membership.status = 'active'
         AND organization.status = 'active'
         AND user_account.status = 'active'
         AND user_account.approval_status = 'approved'
         AND user_account.deactivated_at IS NULL
       LIMIT 1`,
      [organizationId, actorUserId],
    ) as MembershipPermissionRow[] | undefined ?? [];
    if (foundingOwnerRows.length) return foundingOwnerRows[0];

    const rows = await manager.query(
      `SELECT DISTINCT membership.id AS membership_id, role.key AS role_key
       FROM organization_memberships membership
       INNER JOIN organizations organization
         ON organization.id = membership.organization_id
       INNER JOIN users user_account ON user_account.id = membership.user_id
       INNER JOIN organization_membership_roles assignment
         ON assignment.membership_id = membership.id
         AND assignment.revoked_at IS NULL
       INNER JOIN organization_roles role
         ON role.id = assignment.role_id
         AND role.is_active = TRUE
         AND (role.organization_id IS NULL OR role.organization_id = organization.id)
       INNER JOIN organization_role_permissions role_permission
         ON role_permission.role_id = role.id
       INNER JOIN permissions permission
         ON permission.id = role_permission.permission_id
         AND permission.scope = 'organization'
         AND permission.key IN ('organization.marketplace.participation.manage', 'organization.marketplace.representatives.manage')
       WHERE membership.organization_id = $1
         AND membership.user_id = $2
         AND membership.status = 'active'
         AND organization.status = 'active'
         AND user_account.status = 'active'
         AND user_account.approval_status = 'approved'
         AND user_account.deactivated_at IS NULL
       ORDER BY CASE role.key
         WHEN 'organization_owner' THEN 0
         WHEN 'organization_admin' THEN 1
         ELSE 2
       END
       LIMIT 1`,
      [organizationId, actorUserId],
    ) as MembershipPermissionRow[] | undefined ?? [];
    if (!rows.length) {
      throw new ForbiddenException('Current organization membership and Marketplace management permission are required.');
    }
    return rows[0];
  }

  private async writeAudit(
    manager: EntityManager,
    actorUserId: string,
    action: string,
    entityType: string,
    entityId: string,
    metadata: Record<string, unknown>,
  ) {
    await manager.query(
      `INSERT INTO platform_audit_logs
         (actor_user_id, action, entity_type, entity_id, outcome, metadata)
       VALUES ($1, $2, $3, $4, 'success', $5::jsonb)`,
      [actorUserId, action, entityType, entityId, JSON.stringify(metadata)],
    );
  }

  private requireConsentSource(value: unknown): 'assetpass_app' | 'marketplace' {
    if (!ORGANIZATION_MARKETPLACE_CONSENT_SOURCES.includes(value as typeof ORGANIZATION_MARKETPLACE_CONSENT_SOURCES[number])) {
      throw new BadRequestException('The consent source must be AssetPass App or Marketplace.');
    }
    return value as 'assetpass_app' | 'marketplace';
  }

  private requireReason(value: unknown): string {
    const reason = typeof value === 'string' ? value.trim() : '';
    if (!reason || reason.length > 1000) {
      throw new BadRequestException('A revocation reason of 1 to 1000 characters is required.');
    }
    return reason;
  }
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function parseDate(value: unknown, field: string): Date | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') {
    throw new BadRequestException(`${field} must be an ISO date string.`);
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new BadRequestException(`${field} must be a valid ISO date string.`);
  }
  return date;
}

function optionalProfileText(value: unknown, maximumLength: number): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > maximumLength) {
    throw new BadRequestException('One or more profile fields exceed the allowed length.');
  }
  return value.trim() || null;
}
