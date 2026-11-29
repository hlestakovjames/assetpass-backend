import {
  Column,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('platform_governance_state')
export class PlatformGovernanceState {
  @PrimaryColumn({ type: 'smallint', default: 1 })
  id: number;

  @Column({
    name: 'bootstrap_completed_at',
    type: 'timestamptz',
    nullable: true,
  })
  bootstrapCompletedAt: Date | null;

  /** Immutable reference to the account created by the one-time bootstrap. */
  @Column({
    name: 'initial_owner_user_id',
    type: 'uuid',
    nullable: true,
  })
  initialOwnerUserId: string | null;

  /** Current Global Administrator; changes only through protected succession. */
  @Column({
    name: 'current_owner_user_id',
    type: 'uuid',
    nullable: true,
  })
  currentOwnerUserId: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
