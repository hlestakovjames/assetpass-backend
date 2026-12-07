import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export enum OrganizationOnboardingEvidenceType {
  REGISTRATION_CERTIFICATE = 'registration_certificate',
  ESTABLISHMENT_INSTRUMENT = 'establishment_instrument',
  GOVERNING_DOCUMENT = 'governing_document',
  REPRESENTATIVE_AUTHORITY = 'representative_authority',
  OTHER = 'other',
}

export enum OrganizationOnboardingEvidenceUploadStatus {
  PENDING_UPLOAD = 'pending_upload',
  UPLOADED = 'uploaded',
  FAILED = 'failed',
}

export enum OrganizationOnboardingEvidenceScanStatus {
  UNSCANNED = 'unscanned',
  PENDING = 'pending',
  SCANNING = 'scanning',
  CLEAN = 'clean',
  INFECTED = 'infected',
  ERROR = 'error',
}

export enum OrganizationOnboardingEvidenceReviewStatus {
  PENDING_REVIEW = 'pending_review',
  ACCEPTED = 'accepted',
  REJECTED = 'rejected',
}

@Entity('organization_onboarding_evidence')
@Index('uq_org_onboarding_evidence_object_key', ['objectKey'], { unique: true })
@Index('idx_org_onboarding_evidence_application', ['applicationId', 'createdAt'])
export class OrganizationOnboardingEvidence {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'application_id', type: 'uuid' }) applicationId: string;
  @Column({ name: 'evidence_type', type: 'varchar', length: 80 }) evidenceType: OrganizationOnboardingEvidenceType;
  @Column({ name: 'original_file_name', type: 'varchar', length: 255 }) originalFileName: string;
  @Column({ name: 'content_type', type: 'varchar', length: 120 }) contentType: string;
  @Column({ name: 'file_size_bytes', type: 'integer' }) fileSizeBytes: number;
  @Column({ name: 'object_key', type: 'varchar', length: 512 }) objectKey: string;
  @Column({ name: 'upload_status', type: 'varchar', length: 24, default: OrganizationOnboardingEvidenceUploadStatus.PENDING_UPLOAD }) uploadStatus: OrganizationOnboardingEvidenceUploadStatus;
  @Column({ name: 'review_status', type: 'varchar', length: 24, default: OrganizationOnboardingEvidenceReviewStatus.PENDING_REVIEW }) reviewStatus: OrganizationOnboardingEvidenceReviewStatus;
  @Column({ name: 'scan_status', type: 'varchar', length: 20, default: OrganizationOnboardingEvidenceScanStatus.PENDING }) scanStatus: OrganizationOnboardingEvidenceScanStatus;
  @Column({ name: 'sha256', type: 'varchar', length: 64, nullable: true }) sha256: string | null;
  @Column({ name: 'scanner_version', type: 'varchar', length: 120, nullable: true }) scannerVersion: string | null;
  @Column({ name: 'scan_signature', type: 'varchar', length: 200, nullable: true }) scanSignature: string | null;
  @Column({ name: 'scanned_at', type: 'timestamptz', nullable: true }) scannedAt: Date | null;
  @Column({ name: 'uploaded_at', type: 'timestamptz', nullable: true }) uploadedAt: Date | null;
  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true }) reviewedAt: Date | null;
  @Column({ name: 'reviewed_by_user_id', type: 'uuid', nullable: true }) reviewedByUserId: string | null;
  @Column({ name: 'reviewer_notes', type: 'varchar', length: 2000, nullable: true }) reviewerNotes: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
}
