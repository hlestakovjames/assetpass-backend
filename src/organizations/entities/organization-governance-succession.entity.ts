import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export enum OrganizationGovernanceSuccessionStatus {
  PENDING_APPROVAL = 'pending_approval',
  PENDING_ACCEPTANCE = 'pending_acceptance',
  COMPLETED = 'completed',
  REJECTED = 'rejected',
  CANCELLED = 'cancelled',
  PENDING_FORMAL_GOVERNANCE = 'pending_formal_governance',
}

@Entity('organization_governance_successions')
@Index('idx_org_governance_successions_org_time', ['organizationId', 'initiatedAt'])
@Index('idx_org_governance_successions_successor', ['proposedSuccessorUserId', 'status'])
export class OrganizationGovernanceSuccession {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @Column({ name: 'succession_type', type: 'varchar', length: 32, default: 'routine' })
  successionType: 'routine' | 'recovery' | 'dispute' | 'compromised_account';

  @Column({ type: 'varchar', length: 40, default: OrganizationGovernanceSuccessionStatus.PENDING_APPROVAL })
  status: OrganizationGovernanceSuccessionStatus;

  @Column({ name: 'initiated_by_user_id', type: 'uuid' })
  initiatedByUserId: string;

  @Column({ name: 'outgoing_owner_user_id', type: 'uuid' })
  outgoingOwnerUserId: string;

  @Column({ name: 'proposed_successor_user_id', type: 'uuid' })
  proposedSuccessorUserId: string;

  @Column({ name: 'approved_by_user_id', type: 'uuid', nullable: true })
  approvedByUserId: string | null;

  @Column({ name: 'governance_approval_reference', type: 'text', nullable: true })
  governanceApprovalReference: string | null;

  @Column({ type: 'text' })
  reason: string;

  @CreateDateColumn({ name: 'initiated_at', type: 'timestamptz' })
  initiatedAt: Date;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  @Column({ name: 'accepted_at', type: 'timestamptz', nullable: true })
  acceptedAt: Date | null;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt: Date | null;

  @Column({ name: 'rejected_at', type: 'timestamptz', nullable: true })
  rejectedAt: Date | null;

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason: string | null;

  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt: Date | null;

  @Column({ name: 'cancellation_reason', type: 'text', nullable: true })
  cancellationReason: string | null;
}
