export type StaffRole = 'intake' | 'review' | 'confirm' | 'director' | 'pr';

export type ConsentLevel = 'all' | 'name' | 'anon' | 'none';
export type IdentityType = 'known' | 'anonymous' | 'unknown';
export type DonationKind = 'cash' | 'transfer' | 'bank' | 'legacy';
export type DonationStatus = 'pending_review' | 'reviewed' | 'verified' | 'merged' | 'cancelled';
export type FinanceStatus =
  | 'pending'
  | 'handover_pending'
  | 'handover_mismatch'
  | 'reviewed'
  | 'received'
  | 'reconciled'
  | 'merged'
  | 'legacy_confirmed';

export type CardStatus = '' | 'draft' | 'approved' | 'posted';
export type BankName = 'ออมสิน' | 'กรุงไทย';
export type BankTxType = 'incoming' | 'cash_deposit' | 'internal' | 'other';
export type BankTxPurpose = 'project' | 'unknown' | 'other';
export type HandoverStatus = 'pending' | 'mismatch' | 'checked' | 'received' | 'deposited';
export type PlanDimension = 'main' | 'fund' | 'donor';
export type MediaSlot = 'event' | 'give' | 'logo' | 'skyline' | 'donation_qr' | 'public_qr' | 'donor_photo';

export interface StaffUser {
  uid: string;
  legacyId?: string;
  username: string;
  usernameLower: string;
  role: StaffRole;
  active: boolean;
  status: 'active' | 'pending_activation' | 'disabled';
  mfaEnabled: boolean;
  mfaRequired?: boolean;
  sessionEpoch: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface StaffSession {
  staffUid: string;
  username: string;
  role: StaffRole;
  sessionEpoch: number;
  mfaVerified: boolean;
  token: string;
  expiresAt: string;
}

export interface DonorPhotoMeta {
  id: string;
  privateAttachmentId: string;
  publicMediaId?: string;
  name: string;
  use: boolean;
}

export interface EvidenceMeta {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

export interface Donation {
  id: string;
  date: string; // YYYY-MM-DD (CE)
  name: string;
  display: string;
  amountSatang: number; // integer satang (1 THB = 100 satang)
  category: string;
  kind: DonationKind;
  source: string;
  channel: string;
  collector: string;
  collectorUid: string;
  bank: string;
  ref: string;
  identity: IdentityType;
  consent: ConsentLevel;
  consentNote: string;
  photoConsent: boolean;
  status: DonationStatus;
  financeStatus: FinanceStatus;
  bankId: string;
  handoverId: string;
  mergedInto: string;
  receipt: string;
  note: string;
  issue: string;
  createdByUid: string;
  createdByName: string;
  lastEditorUid: string;
  reviewerUid: string;
  reviewerName: string;
  reviewDate: string;
  reviewNote: string;
  reviewBankId: string;
  reviewHandoverId: string;
  confirmedByUid: string;
  confirmedByName: string;
  verifiedAt: string;
  cancelledAt: string;
  cardStatus: CardStatus;
  cardRevision: number;
  photos: DonorPhotoMeta[];
  evidenceIds: EvidenceMeta[];
  version: number;
  updatedByUid?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Handover {
  id: string;
  date: string;
  donationIds: string[];
  collector: string;
  collectorUid: string;
  submittedBy: string;
  submittedByUid: string;
  expectedSatang: number;
  actualSatang?: number;
  receipt: string;
  reviewerUid: string;
  reviewerName: string;
  checkerUid: string;
  checkerName: string;
  status: HandoverStatus;
  bankId: string;
  note: string;
  receiveNote: string;
  receivedDate: string;
  version: number;
  updatedByUid?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BankTransaction {
  id: string;
  bank: BankName;
  date: string;
  amountSatang: number;
  ref: string;
  dedupKey: string;
  type: BankTxType;
  purpose: BankTxPurpose;
  importId: string;
  createdByUid: string;
  createdByName: string;
  donationId: string;
  reviewId: string;
  handoverIds: string[];
  note: string;
  version: number;
  updatedByUid?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StatementImport {
  id: string;
  fileName: string;
  importedCount: number;
  duplicateCount: number;
  invalidCount: number;
  totalSatang: number;
  importedByUid: string;
  importedByName: string;
  createdAt: string;
}

export interface ReconciliationMatch {
  id: string;
  bankId: string;
  targetId: string;
  targetType: 'donation' | 'handover';
  action: string;
  reviewerUid: string;
  reviewerName: string;
  confirmedByUid: string;
  confirmedByName: string;
  note: string;
  date: string;
  createdAt: string;
}

export interface PlanMilestone {
  date: string;
  cumulativeGoalSatang: number;
}

export interface Plan {
  id: string;
  dimension: PlanDimension;
  name: string;
  start: string;
  end: string;
  goalSatang: number;
  milestones: PlanMilestone[];
  note: string;
  updatedByUid: string;
  updatedAt: string;
}

export interface PlanAssignment {
  id: string; // `${donationId}_${dimension}`
  donationId: string;
  dimension: 'fund' | 'donor';
  planId: string;
  updatedByUid: string;
  updatedAt: string;
}

export interface AppSettings {
  targetSatang: number;
  showTarget: boolean;
  environment: 'staging' | 'production';
  eventDate: string;
  updatedByUid?: string;
  updatedAt: string;
}

export interface PublicSummary {
  totalSatang: number;
  verifiedCount: number;
  wallCount: number;
  hiddenCount: number;
  categoryCounts: Record<string, number>;
  targetSatang: number;
  showTarget: boolean;
  latestDate: string;
  environment: 'staging' | 'production';
  updatedByUid?: string;
  updatedAt: string;
}

export interface PublicDonor {
  donationId: string;
  displayName: string;
  amountSatang?: number;
  category?: string;
  date: string;
  consent: 'all' | 'name' | 'anon';
  canOpenCard: boolean;
  approvedPhotoMediaIds?: string[];
  updatedByUid?: string;
  updatedAt: string;
}

export interface DirectorEmail {
  email: string;
  label?: string;
  active: boolean;
  addedByEmail: string;
  createdAt: string;
}

export interface PublicMedia {
  id: string;
  slot: MediaSlot;
  ownerId?: string;
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
  chunkCount: number;
  active: boolean;
  verifiedFinance?: boolean;
  updatedByUid: string;
  updatedAt: string;
}

export interface AuditEvent {
  id: string;
  actorUid: string;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  beforeSummary?: string;
  afterSummary?: string;
  reason?: string;
  createdAt: string;
}

export interface RosterImportEntry {
  legacyId?: string;
  username: string;
  role: string;
  roleLabel?: string;
}

export interface RosterImportFile {
  schema: string;
  users: RosterImportEntry[];
}
