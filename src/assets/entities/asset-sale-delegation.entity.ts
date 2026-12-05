import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export enum AssetSaleDelegationAction {
  LIST_FOR_SALE = 'list_for_sale',
}

@Entity('asset_sale_delegations')
@Index('idx_asset_sale_delegations_org_asset', ['organizationId', 'assetId', 'createdAt'])
@Index('idx_asset_sale_delegations_delegate_validity', ['delegatePartyId', 'effectiveAt', 'expiresAt'])
@Index('idx_asset_sale_delegations_active_asset_delegate', ['assetId', 'delegatePartyId', 'action'], {
  unique: true,
  where: '"revoked_at" IS NULL',
})
export class AssetSaleDelegation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @Column({ name: 'asset_id', type: 'uuid' })
  assetId: string;

  @Column({ name: 'organization_party_id', type: 'uuid' })
  organizationPartyId: string;

  @Column({ name: 'delegate_party_id', type: 'uuid' })
  delegatePartyId: string;

  @Column({ type: 'varchar', length: 40, default: AssetSaleDelegationAction.LIST_FOR_SALE })
  action: AssetSaleDelegationAction;

  @Column({ name: 'effective_at', type: 'timestamptz' })
  effectiveAt: Date;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  @Column({ name: 'granted_by_user_id', type: 'uuid' })
  grantedByUserId: string;

  @Column({ type: 'text' })
  reason: string;

  @Column({ name: 'evidence_reference', type: 'text', nullable: true })
  evidenceReference: string | null;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  @Column({ name: 'revoked_by_user_id', type: 'uuid', nullable: true })
  revokedByUserId: string | null;

  @Column({ name: 'revocation_reason', type: 'text', nullable: true })
  revocationReason: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
