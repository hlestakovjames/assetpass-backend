import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity('administrative_regions')
@Index('uq_administrative_regions_country_normalized_name', ['countryCode', 'normalizedName'], { unique: true })
@Index('uq_administrative_regions_country_id', ['countryCode', 'id'], { unique: true })
export class AdministrativeRegion {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'country_code', type: 'varchar', length: 2 })
  countryCode: string;

  @Column({ type: 'varchar', length: 160 })
  name: string;

  @Column({ name: 'normalized_name', type: 'varchar', length: 160 })
  normalizedName: string;

  @Column({ name: 'region_type', type: 'varchar', length: 80, default: 'administrative_region' })
  regionType: string;

  @Column({ name: 'is_verified', type: 'boolean', default: false })
  isVerified: boolean;

  @Column({ type: 'varchar', length: 40, default: 'registration_input' })
  source: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
