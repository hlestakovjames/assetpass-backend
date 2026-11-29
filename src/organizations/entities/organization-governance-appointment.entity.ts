import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export enum OrganizationGovernanceAppointmentType {
  FOUNDING_OWNER = 'founding_owner',
}

export enum OrganizationGovernanceAppointmentStatus {
  ACTIVE = 'active',
  REVOKED = 'revoked',
  SUPERSEDED = 'superseded',
}

@Entity('organization_governance_appointments')
@Index('uq_organization_active_founding_owner', ['organizationId'], {
  unique: true,
  where: '"appointment_type" = \'founding_owner\' AND "status" = \'active\'',
})
@Index('idx_organization_governance_appointments_user', ['userId', 'organizationId', 'status'])
export class OrganizationGovernanceAppointment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ name: 'appointment_type', type: 'varchar', length: 40, default: OrganizationGovernanceAppointmentType.FOUNDING_OWNER })
  appointmentType: OrganizationGovernanceAppointmentType;

  @Column({ type: 'varchar', length: 20, default: OrganizationGovernanceAppointmentStatus.ACTIVE })
  status: OrganizationGovernanceAppointmentStatus;

  @Column({ name: 'appointed_by_user_id', type: 'uuid', nullable: true })
  appointedByUserId: string | null;

  @CreateDateColumn({ name: 'appointed_at', type: 'timestamptz' })
  appointedAt: Date;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  @Column({ type: 'text', nullable: true })
  reason: string | null;
}
