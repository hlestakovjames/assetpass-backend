import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export enum PlatformRoleName {
  GLOBAL_ADMINISTRATOR = 'Global Administrator',
  CENTRAL_PLATFORM_ADMINISTRATOR = 'Central Platform Administrator',
  EXECUTIVE_CORPORATE_MANAGEMENT = 'Executive/Corporate Management',
  DEPARTMENT_BUSINESS_UNIT_MANAGER = 'Department/Business Unit Manager',
  APPLICATION_ADMINISTRATOR = 'Application Administrator',
  FUNCTIONAL_MANAGER = 'Functional Manager',
  PLATFORM_OFFICER_STAFF = 'Platform Officer/Staff',
  MODERATOR = 'Moderator',
}

export const PLATFORM_ROLE_DEFINITIONS = [
  { role: PlatformRoleName.GLOBAL_ADMINISTRATOR, level: 1, description: 'Highest platform authority with the complete registered platform operational permission set; sensitive private-record access remains purpose-bound.' },
  { role: PlatformRoleName.CENTRAL_PLATFORM_ADMINISTRATOR, level: 2, description: 'Central platform administration through explicitly delegated platform permissions.' },
  { role: PlatformRoleName.EXECUTIVE_CORPORATE_MANAGEMENT, level: 3, description: 'AssetPass product/platform executive oversight within delegated Nexus Hub authority; does not confer Nexus Hub corporate office, shareholder/director status or independent legal authority.' },
  { role: PlatformRoleName.DEPARTMENT_BUSINESS_UNIT_MANAGER, level: 4, description: 'Management of assigned platform departments or business units; scope must be enforced by the backend.' },
  { role: PlatformRoleName.APPLICATION_ADMINISTRATOR, level: 5, description: 'Administration of explicitly assigned AssetPass applications and their configuration.' },
  { role: PlatformRoleName.FUNCTIONAL_MANAGER, level: 6, description: 'Management of explicitly assigned platform functional areas.' },
  { role: PlatformRoleName.PLATFORM_OFFICER_STAFF, level: 7, description: 'Platform operational duties limited to explicitly granted permissions.' },
  { role: PlatformRoleName.MODERATOR, level: 8, description: 'Marketplace and community moderation within assigned trust and case scope.' },
] as const;

@Entity('platform_roles')
@Index('uq_platform_roles_one_active_owner', ['role'], {
  unique: true,
  where: `"role" = 'Global Administrator' AND "revoked_at" IS NULL`,
})
@Index('uq_platform_roles_user_active_role', ['userId', 'role'], {
  unique: true,
  where: '"revoked_at" IS NULL',
})
export class PlatformRole {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 80 })
  role: PlatformRoleName;

  @Column({ name: 'assigned_by_user_id', type: 'uuid', nullable: true })
  assignedByUserId: string | null;

  @CreateDateColumn({ name: 'assigned_at', type: 'timestamptz' })
  assignedAt: Date;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  @Column({ type: 'text', nullable: true })
  reason: string | null;
}
