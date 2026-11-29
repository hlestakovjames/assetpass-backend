import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export enum PlatformSensitiveAccessStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  DENIED = 'denied',
  REVOKED = 'revoked',
}

@Entity('platform_sensitive_access_grants')
@Index('idx_platform_sensitive_access_actor_resource', ['requesterUserId', 'resourceType', 'resourceId', 'status'])
@Index('idx_platform_sensitive_access_expiry', ['status', 'expiresAt'])
export class PlatformSensitiveAccessGrant {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'requester_user_id', type: 'uuid' })
  requesterUserId: string;

  @Column({ name: 'approver_user_id', type: 'uuid', nullable: true })
  approverUserId: string | null;

  @Column({ name: 'resource_type', type: 'varchar', length: 60 })
  resourceType: 'organization_evidence' | 'platform_user_directory' | 'platform_organization_directory';

  @Column({ name: 'resource_id', type: 'uuid' })
  resourceId: string;

  @Column({ name: 'organization_id', type: 'uuid', nullable: true })
  organizationId: string | null;

  @Column({ type: 'varchar', length: 40 })
  purpose: string;

  @Column({ name: 'case_reference', type: 'varchar', length: 150 })
  caseReference: string;

  @Column({ type: 'text' })
  reason: string;

  @Column({ type: 'varchar', length: 20, default: PlatformSensitiveAccessStatus.PENDING })
  status: PlatformSensitiveAccessStatus;

  @Column({ name: 'requested_duration_minutes', type: 'smallint' })
  requestedDurationMinutes: number;

  @CreateDateColumn({ name: 'requested_at', type: 'timestamptz' })
  requestedAt: Date;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  @Column({ name: 'denied_at', type: 'timestamptz', nullable: true })
  deniedAt: Date | null;

  @Column({ name: 'denial_reason', type: 'text', nullable: true })
  denialReason: string | null;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  @Column({ name: 'revocation_reason', type: 'text', nullable: true })
  revocationReason: string | null;
}
