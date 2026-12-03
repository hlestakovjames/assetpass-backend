import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity('marketplace_administrator_permissions')
@Index('uq_marketplace_admin_permission', ['appointmentId', 'permissionId'], { unique: true })
export class MarketplaceAdministratorPermission {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'appointment_id', type: 'uuid' })
  appointmentId: string;

  @Column({ name: 'permission_id', type: 'uuid' })
  permissionId: string;

  @Column({ name: 'granted_by_user_id', type: 'uuid' })
  grantedByUserId: string;

  @CreateDateColumn({ name: 'granted_at', type: 'timestamptz' })
  grantedAt: Date;
}
