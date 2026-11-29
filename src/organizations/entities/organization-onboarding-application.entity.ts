import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export enum OrganizationOnboardingStatus {
  PENDING_EMAIL_VERIFICATION = 'pending_email_verification',
  SUBMITTED_FOR_REVIEW = 'submitted_for_review',
  CLAIMED = 'claimed',
  REJECTED = 'rejected',
}

@Entity('organization_onboarding_applications')
@Index('idx_org_onboarding_status_created', ['status', 'createdAt'])
@Index('idx_org_onboarding_organization', ['organizationId'])
export class OrganizationOnboardingApplication {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'representative_first_name', type: 'varchar', length: 100 }) representativeFirstName: string;
  @Column({ name: 'representative_last_name', type: 'varchar', length: 100 }) representativeLastName: string;
  @Column({ name: 'representative_email', type: 'varchar', length: 320 }) representativeEmail: string;
  @Column({ name: 'representative_position', type: 'varchar', length: 160 }) representativePosition: string;
  @Column({ name: 'registration_relationship', type: 'varchar', length: 120 }) registrationRelationship: string;
  @Column({ name: 'authority_confirmed_at', type: 'timestamptz' }) authorityConfirmedAt: Date;
  @Column({ name: 'privacy_notice_acknowledged_at', type: 'timestamptz' }) privacyNoticeAcknowledgedAt: Date;
  @Column({ name: 'privacy_notice_version', type: 'varchar', length: 40 }) privacyNoticeVersion: string;
  @Column({ name: 'organization_data', type: 'jsonb' }) organizationData: Record<string, unknown>;
  @Column({ name: 'verification_token_hash', type: 'varchar', length: 64 }) verificationTokenHash: string;
  @Column({ name: 'verification_expires_at', type: 'timestamptz' }) verificationExpiresAt: Date;
  @Column({ name: 'email_verified_at', type: 'timestamptz', nullable: true }) emailVerifiedAt: Date | null;
  @Column({ name: 'country_code', type: 'varchar', length: 2, nullable: true }) countryCode: string | null;
  @Column({ name: 'region_id', type: 'uuid', nullable: true }) regionId: string | null;
  @Column({ name: 'city_id', type: 'uuid', nullable: true }) cityId: string | null;
  @Column({ name: 'source_application', type: 'varchar', length: 40, default: 'assetpass_app' }) sourceApplication: 'assetpass_app' | 'marketplace';
  @Column({ name: 'marketplace_terms_accepted_at', type: 'timestamptz', nullable: true }) marketplaceTermsAcceptedAt: Date | null;
  @Column({ name: 'marketplace_terms_version', type: 'varchar', length: 40, nullable: true }) marketplaceTermsVersion: string | null;
  @Column({ name: 'marketplace_participation_acknowledged_at', type: 'timestamptz', nullable: true }) marketplaceParticipationAcknowledgedAt: Date | null;
  @Column({ name: 'marketplace_consent_version', type: 'varchar', length: 40, nullable: true }) marketplaceConsentVersion: string | null;
  @Column({ name: 'organization_id', type: 'uuid', nullable: true }) organizationId: string | null;
  @Column({ name: 'claimed_by_user_id', type: 'uuid', nullable: true }) claimedByUserId: string | null;
  @Column({ name: 'claimed_at', type: 'timestamptz', nullable: true }) claimedAt: Date | null;
  @Column({ name: 'claim_token_hash', type: 'varchar', length: 64, nullable: true }) claimTokenHash: string | null;
  @Column({ name: 'claim_token_expires_at', type: 'timestamptz', nullable: true }) claimTokenExpiresAt: Date | null;
  @Column({ name: 'claim_token_issued_at', type: 'timestamptz', nullable: true }) claimTokenIssuedAt: Date | null;
  @Column({ type: 'varchar', length: 40, default: OrganizationOnboardingStatus.PENDING_EMAIL_VERIFICATION }) status: OrganizationOnboardingStatus;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
}
