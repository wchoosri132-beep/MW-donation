import type {
  AppSettings,
  BankName,
  BankTransaction,
  BankTxPurpose,
  BankTxType,
  ConsentLevel,
  Donation,
  Handover,
  Plan,
  PlanAssignment,
  PlanMilestone,
  PublicDonor,
  PublicSummary,
  RosterImportFile,
  StaffRole,
  StaffUser,
} from '../types';

export const SYSTEM_OWNER_EMAIL = 'wchoosri132@gmail.com';
export const DEFAULT_TARGET_SATANG = 10_000_000 * 100; // 10,000,000 THB
export const CAMPAIGN_START_DATE = '2026-12-01';
export const CAMPAIGN_EVENT_DATE = '2027-03-07';

export const ROLE_LABELS: Record<StaffRole, string> = {
  intake: 'บันทึกข้อมูลบริจาค',
  review: 'ตรวจสอบยอดบริจาค',
  confirm: 'ยืนยันยอด',
  director: 'ผู้บริหาร',
  pr: 'ประชาสัมพันธ์',
};

export const ROLE_ALLOWLIST: StaffRole[] = ['intake', 'review', 'confirm', 'director', 'pr'];

export const CATEGORIES = [
  'บุคคลและครอบครัว',
  'ภาคธุรกิจ',
  'วัดและเครือข่ายศรัทธา',
  'ชุมชนและหน่วยงาน',
  'ออนไลน์',
  'กิจกรรม',
] as const;

export const ALL_PUBLIC_CATEGORIES = [...CATEGORIES, 'อื่น ๆ'] as const;

export const BANKS: BankName[] = ['ออมสิน', 'กรุงไทย'];

export const SOURCES = [
  'รับมอบที่โรงพยาบาล',
  'เข้าพบผู้บริจาค',
  'วัดและเครือข่ายศรัทธา',
  'กิจกรรมสัญจร',
  'ร้านค้าและกล่องบริจาค',
  'ชุมชน / หน่วยงาน',
  'LINE / Facebook',
  'แบบฟอร์มออนไลน์',
  'อื่น ๆ',
] as const;

export const BANK_TYPE_LABELS: Record<BankTxType, string> = {
  incoming: 'เงินโอนเข้า',
  cash_deposit: 'นำฝากเงินสด',
  internal: 'โอนระหว่างบัญชี',
  other: 'รายการอื่น',
};

export const PURPOSE_LABELS: Record<BankTxPurpose, string> = {
  project: 'โครงการ 36 ปี',
  unknown: 'รอระบุโครงการ',
  other: 'ไม่ใช่โครงการ',
};

export const CONSENT_LABELS: Record<ConsentLevel, string> = {
  all: 'ชื่อและยอดเงิน',
  name: 'ชื่อเท่านั้น',
  anon: 'ไม่ประสงค์ออกนาม',
  none: 'ไม่เผยแพร่',
};

export const CARD_STATUS_LABELS: Record<string, string> = {
  '': 'ยังไม่สร้างการ์ด',
  draft: 'รอตรวจสอบ',
  approved: 'อนุมัติแล้ว',
  posted: 'บันทึกโพสต์แล้ว',
};

export const DONOR_LEVELS = [
  { minSatang: 0, name: 'ก้าวแรกแห่งน้ำใจ', range: 'ต่ำกว่า 360 บาท' },
  { minSatang: 36_000, name: 'น้ำใจส่งต่อ', range: '360–3,599 บาท' },
  { minSatang: 360_000, name: 'พลังแห่งการให้', range: '3,600–35,999 บาท' },
  { minSatang: 3_600_000, name: 'ศรัทธาร่วมสร้าง', range: '36,000–99,999 บาท' },
  { minSatang: 10_000_000, name: 'พลังศรัทธา', range: '100,000–499,999 บาท' },
  { minSatang: 50_000_000, name: 'ร่วมสร้างอนาคต', range: '500,000 บาทขึ้นไป' },
];

// ============================================================================
// Money (Integer Satang) & Thai Date (Asia/Bangkok) Helpers
// ============================================================================
export function bahtToSatang(baht: number | string): number {
  const cleaned = typeof baht === 'string' ? baht.replace(/,/g, '').trim() : baht;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100);
}

export function bahtToSatangAllowZero(baht: number | string): number {
  const cleaned = typeof baht === 'string' ? baht.replace(/,/g, '').trim() : baht;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return -1;
  return Math.round(num * 100);
}

export function satangToBaht(satang: number): number {
  return Math.round(satang) / 100;
}

export function formatSatang(satang: number): string {
  const baht = satangToBaht(satang);
  const hasDecimals = Math.abs(Math.round(satang) % 100) !== 0;
  return baht.toLocaleString('th-TH', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  });
}

export function formatInt(n: number): string {
  return Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 0 });
}

export function todayBangkok(): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}

export function formatThaiDate(isoDate: string): string {
  if (!isoDate || !isIsoDate(isoDate)) return isoDate || '–';
  const d = new Date(`${isoDate}T12:00:00+07:00`);
  return d.toLocaleDateString('th-TH', {
    day: 'numeric',
    month: 'short',
    year: '2-digit',
    timeZone: 'Asia/Bangkok',
  });
}

export function formatThaiDateTime(iso: string): string {
  if (!iso) return '–';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('th-TH', {
    day: 'numeric',
    month: 'short',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Bangkok',
  });
}

export function pct(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.min(100, (numerator / denominator) * 100);
}

export function genId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 8)
      : Math.random().toString(16).slice(2, 10);
  return `${prefix}-${rand.toUpperCase()}`;
}

export function donorLevel(amountSatang: number) {
  return [...DONOR_LEVELS].reverse().find((l) => amountSatang >= l.minSatang) || DONOR_LEVELS[0];
}

// ============================================================================
// Consent & Public Read Model Sanitization (Zero Leakage!)
// ============================================================================
export function normalizeConsent(value: unknown): ConsentLevel {
  if (value === 'all' || value === 'name' || value === 'anon' || value === 'none') {
    return value;
  }
  return 'none'; // Fail-closed for any unknown value
}

export function isVerifiedCounted(d: Donation): boolean {
  return d.status === 'verified' && !d.cancelledAt && !d.mergedInto;
}

export function isActiveDonation(d: Donation): boolean {
  return !d.cancelledAt && !d.mergedInto && d.status !== 'cancelled' && d.status !== 'merged';
}

export function isMonkHonorific(name: string): boolean {
  return /^(พระ|หลวง|ท่านเจ้าคุณ)/.test(String(name || '').trim());
}

export function getPublicDisplayName(d: Pick<Donation, 'consent' | 'display' | 'name'>): string {
  const c = normalizeConsent(d.consent);
  if (c === 'anon') return 'ผู้ไม่ประสงค์ออกนาม';
  if (c === 'none') return '';
  return (d.display || d.name || '').trim() || 'ผู้มีจิตศรัทธา';
}

export function buildPublicDonorRecord(
  d: Donation,
  nowIso: string,
  updatedByUid?: string
): PublicDonor | null {
  if (!isVerifiedCounted(d)) return null;
  const c = normalizeConsent(d.consent);
  if (c === 'none') return null;

  const base: PublicDonor = {
    donationId: d.id,
    displayName: getPublicDisplayName(d),
    date: d.date,
    consent: c,
    canOpenCard: c === 'all' || c === 'name',
    ...(updatedByUid ? { updatedByUid } : {}),
    updatedAt: nowIso,
  };

  if (c === 'all') {
    base.amountSatang = d.amountSatang;
    base.category = d.category;
  }

  // Photos exposed ONLY if photoConsent is true AND consent allows card AND card is approved/posted
  if (
    d.photoConsent &&
    (c === 'all' || c === 'name') &&
    (d.cardStatus === 'approved' || d.cardStatus === 'posted')
  ) {
    const approvedIds = (d.photos || [])
      .filter((p) => p.use && p.publicMediaId)
      .map((p) => p.publicMediaId as string)
      .slice(0, 3);
    if (approvedIds.length > 0) {
      base.approvedPhotoMediaIds = approvedIds;
    }
  }

  return base;
}

export function computePublicSummary(
  donations: Donation[],
  settings: AppSettings,
  nowIso: string,
  updatedByUid?: string
): PublicSummary {
  const verifiedList = donations.filter(isVerifiedCounted);
  let totalSatang = 0;
  let wallCount = 0;
  let latestDate = '';
  const categoryCounts: Record<string, number> = {};

  for (const d of verifiedList) {
    totalSatang += d.amountSatang;
    const c = normalizeConsent(d.consent);
    if (c !== 'none') wallCount += 1;
    if (d.date > latestDate) latestDate = d.date;
    const catKey = (CATEGORIES as readonly string[]).includes(d.category) ? d.category : 'อื่น ๆ';
    categoryCounts[catKey] = (categoryCounts[catKey] || 0) + 1;
  }

  return {
    totalSatang,
    verifiedCount: verifiedList.length,
    wallCount,
    hiddenCount: verifiedList.length - wallCount,
    categoryCounts,
    targetSatang: settings.targetSatang,
    showTarget: settings.showTarget,
    latestDate,
    environment: settings.environment,
    ...(updatedByUid ? { updatedByUid } : {}),
    updatedAt: nowIso,
  };
}

export type PublicSortOrder = 'latest' | 'low' | 'high' | 'name';

// Privacy-safe filtering & sorting on public wall (never leaks hidden amounts or categories)
export function filterAndSortPublicDonors(
  donors: PublicDonor[],
  query: string,
  categoryFilter: string,
  sortOrder: PublicSortOrder
): PublicDonor[] {
  const q = query.trim().toLowerCase();
  const filtered = donors.filter((d) => {
    if (categoryFilter) {
      // Only consent === 'all' has category exposed; never leak hidden category!
      if (d.consent !== 'all' || d.category !== categoryFilter) return false;
    }
    if (q) {
      if (!d.displayName.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    if (sortOrder === 'name') {
      return a.displayName.localeCompare(b.displayName, 'th');
    }
    if (sortOrder === 'latest') {
      return b.date.localeCompare(a.date) || b.donationId.localeCompare(a.donationId);
    }
    // Amount sort: items without exposed amount always stay at the bottom without revealing hidden value
    const aHas = a.consent === 'all' && typeof a.amountSatang === 'number';
    const bHas = b.consent === 'all' && typeof b.amountSatang === 'number';
    if (aHas !== bHas) return Number(bHas) - Number(aHas);
    if (aHas && bHas) {
      const diff = (a.amountSatang || 0) - (b.amountSatang || 0);
      return sortOrder === 'low' ? diff : -diff;
    }
    return b.date.localeCompare(a.date);
  });
}

// ============================================================================
// Separation of Duties (SoD) — Enforced strictly by Staff User ID!
// ============================================================================
export function assertCanReviewDonation(
  reviewerUid: string,
  donations: Donation[],
  handover?: Handover | null,
  bankTx?: BankTransaction | null
): void {
  if (!reviewerUid) throw new Error('ไม่พบรหัสผู้ตรวจสอบ');
  for (const d of donations) {
    if (d.createdByUid === reviewerUid) {
      throw new Error('ผู้ตรวจสอบต้องเป็นคนละคนกับผู้บันทึกข้อมูลบริจาค');
    }
    if (d.collectorUid && d.collectorUid === reviewerUid) {
      throw new Error('ผู้ตรวจสอบต้องเป็นคนละคนกับผู้รับเงินสด');
    }
    if (d.lastEditorUid && d.lastEditorUid === reviewerUid) {
      throw new Error('ผู้ตรวจสอบต้องเป็นคนละคนกับผู้แก้ไขข้อมูลล่าสุด');
    }
  }
  if (handover && handover.submittedByUid && handover.submittedByUid === reviewerUid) {
    throw new Error('ผู้ตรวจสอบต้องเป็นคนละคนกับผู้นำส่งเงินสด');
  }
  if (bankTx && bankTx.createdByUid === reviewerUid) {
    throw new Error('ผู้ตรวจสอบรายการธนาคารต้องเป็นคนละคนกับผู้บันทึก Statement');
  }
}

export function assertCanConfirmDonation(
  confirmerUid: string,
  donations: Donation[],
  handover?: Handover | null,
  bankTx?: BankTransaction | null
): void {
  if (!confirmerUid) throw new Error('ไม่พบรหัสผู้ยืนยันยอด');
  for (const d of donations) {
    if (d.status !== 'reviewed') {
      throw new Error(`รายการ ${d.id} ยังไม่ผ่านขั้นตอนตรวจสอบ`);
    }
    if (
      d.createdByUid === confirmerUid ||
      (d.collectorUid && d.collectorUid === confirmerUid) ||
      (d.lastEditorUid && d.lastEditorUid === confirmerUid)
    ) {
      throw new Error('ผู้ยืนยันต้องเป็นคนละคนกับผู้รับเงิน ผู้บันทึก หรือผู้แก้ไขรายการ');
    }
    if (d.reviewerUid === confirmerUid) {
      throw new Error('ผู้ยืนยันต้องเป็นคนละคนกับผู้ตรวจสอบยอด');
    }
  }
  if (handover && handover.submittedByUid === confirmerUid) {
    throw new Error('ผู้ยืนยันต้องเป็นคนละคนกับผู้นำส่งเงินสด');
  }
  if (bankTx && bankTx.createdByUid === confirmerUid) {
    throw new Error('ผู้ยืนยันต้องเป็นคนละคนกับผู้บันทึกรายการธนาคาร');
  }
}

// ============================================================================
// Pure Financial Workflow State Helpers (Used by both Firestore Tx & Unit Tests)
// ============================================================================
export function makeBankDedupKey(bank: string, date: string, ref: string, entryId: string): string {
  const cleanRef = ref.trim().toLowerCase();
  if (cleanRef) {
    return `${bank}|${cleanRef}`;
  }
  return `${bank}|${date}|id:${entryId.trim().toLowerCase()}`;
}

export function parseCsv(text: string): string[][] {
  const cleaned = text.replace(/^\ufeff/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuote = false;
  for (let i = 0; i < cleaned.length; i++) {
    const c = cleaned[i];
    if (c === '"') {
      if (inQuote && cleaned[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        inQuote = !inQuote;
      }
    } else if (!inQuote && c === ',') {
      row.push(cell);
      cell = '';
    } else if (!inQuote && (c === '\n' || c === '\r')) {
      if (c === '\r' && cleaned[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((v) => v.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += c;
    }
  }
  row.push(cell);
  if (row.some((v) => v.trim() !== '')) rows.push(row);
  return rows;
}

export interface StatementPreviewResult {
  valid: Array<{
    id: string;
    bank: BankName;
    date: string;
    amountSatang: number;
    ref: string;
    dedupKey: string;
    type: BankTxType;
    purpose: BankTxPurpose;
    note: string;
  }>;
  duplicates: Array<{ rowNum: number; id: string; reason: string }>;
  invalid: Array<{ rowNum: number; raw: string; reason: string }>;
  totalValidSatang: number;
}

export function previewBankStatementCsv(
  csvText: string,
  existingTxs: BankTransaction[]
): StatementPreviewResult {
  const rows = parseCsv(csvText);
  const headers = (rows.shift() || []).map((h) => h.trim().toLowerCase());
  const col = (name: string) => headers.indexOf(name.toLowerCase());

  const mandatory = ['entry_id', 'bank', 'date', 'amount'];
  const missing = mandatory.filter((m) => col(m) < 0);
  if (missing.length > 0) {
    return {
      valid: [],
      duplicates: [],
      invalid: [{ rowNum: 1, raw: headers.join(','), reason: `ไม่พบหัวคอลัมน์บังคับ: ${missing.join(', ')}` }],
      totalValidSatang: 0,
    };
  }

  const seenIds = new Set(existingTxs.map((b) => b.id.toLowerCase()));
  const seenRefs = new Set(
    existingTxs.filter((b) => b.ref.trim()).map((b) => `${b.bank}|${b.ref.trim().toLowerCase()}`)
  );

  const valid: StatementPreviewResult['valid'] = [];
  const duplicates: StatementPreviewResult['duplicates'] = [];
  const invalid: StatementPreviewResult['invalid'] = [];

  rows.forEach((r, idx) => {
    const rowNum = idx + 2;
    const get = (name: string) => {
      const i = col(name);
      return i >= 0 ? String(r[i] || '').trim() : '';
    };

    const id = get('Entry_ID');
    const bank = get('Bank') as BankName;
    const date = get('Date');
    const amountSatang = bahtToSatang(get('Amount'));
    const ref = get('Reference');
    const type = (get('Type') || 'incoming') as BankTxType;
    const purpose = (get('Purpose') || 'unknown') as BankTxPurpose;
    const note = get('Note') || 'นำเข้าจาก Statement CSV';

    if (!id || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      invalid.push({ rowNum, raw: r.join(','), reason: 'Entry_ID ไม่ถูกต้อง (ใช้ A-Z, 0-9, -, _)' });
      return;
    }
    if (!BANKS.includes(bank)) {
      invalid.push({ rowNum, raw: r.join(','), reason: `ธนาคารไม่รองรับ (${bank})` });
      return;
    }
    if (!isIsoDate(date)) {
      invalid.push({ rowNum, raw: r.join(','), reason: `วันที่ไม่ถูกต้อง (${date})` });
      return;
    }
    if (amountSatang <= 0) {
      invalid.push({ rowNum, raw: r.join(','), reason: 'จำนวนเงินต้องมากกว่า 0' });
      return;
    }
    if (!(type in BANK_TYPE_LABELS)) {
      invalid.push({ rowNum, raw: r.join(','), reason: `ประเภทรายการไม่ถูกต้อง (${type})` });
      return;
    }
    if (!(purpose in PURPOSE_LABELS)) {
      invalid.push({ rowNum, raw: r.join(','), reason: `วัตถุประสงค์ไม่ถูกต้อง (${purpose})` });
      return;
    }

    const refKey = ref ? `${bank}|${ref.toLowerCase()}` : '';
    if (seenIds.has(id.toLowerCase()) || (refKey && seenRefs.has(refKey))) {
      duplicates.push({
        rowNum,
        id,
        reason: seenIds.has(id.toLowerCase()) ? 'Entry_ID ซ้ำในระบบ' : `เลขอ้างอิง ${ref} ซ้ำในบัญชี ${bank}`,
      });
      return;
    }

    seenIds.add(id.toLowerCase());
    if (refKey) seenRefs.add(refKey);

    valid.push({
      id,
      bank,
      date,
      amountSatang,
      ref,
      dedupKey: makeBankDedupKey(bank, date, ref, id),
      type,
      purpose,
      note,
    });
  });

  const totalValidSatang = valid.reduce((acc, x) => acc + x.amountSatang, 0);
  return { valid, duplicates, invalid, totalValidSatang };
}

export function escapeCsvCell(val: unknown): string {
  const raw = Array.isArray(val) ? val.join('; ') : String(val ?? '');
  // Mitigate spreadsheet formula injection (=, +, -, @, tab, CR)
  const neutralized = /^[=+@\-\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

// ============================================================================
// Roster Import Validation (mw36-roster-v1)
// ============================================================================
export interface RosterValidationResult {
  valid: Array<{ legacyId: string; username: string; role: StaffRole }>;
  rejected: Array<{ username: string; reason: string }>;
  hasDirectorRole: boolean;
}

export function validateRosterImport(
  rawJson: unknown,
  existingUsers: StaffUser[]
): RosterValidationResult {
  if (!rawJson || typeof rawJson !== 'object') {
    throw new Error('ไฟล์ JSON ไม่ถูกต้อง');
  }
  const obj = rawJson as Record<string, unknown>;
  if (obj.schema !== 'mw36-roster-v1' || !Array.isArray(obj.users)) {
    throw new Error('รองรับเฉพาะไฟล์ schema "mw36-roster-v1" ที่มีรายการ users เท่านั้น');
  }

  const forbiddenKeys = ['password', 'pw', 'digest', 'salt', 'hash', 'session', 'token', 'secret', 'mfa'];
  const existingNames = new Set(existingUsers.map((u) => u.username.trim().toLowerCase()));
  const seenInFile = new Set<string>();

  const valid: RosterValidationResult['valid'] = [];
  const rejected: RosterValidationResult['rejected'] = [];

  for (const item of obj.users as Array<Record<string, unknown>>) {
    if (!item || typeof item !== 'object') {
      rejected.push({ username: '(ไม่ระบุ)', reason: 'รูปแบบรายการไม่ถูกต้อง' });
      continue;
    }
    const keys = Object.keys(item).map((k) => k.toLowerCase());
    if (keys.some((k) => forbiddenKeys.some((fk) => k.includes(fk)))) {
      rejected.push({
        username: String(item.username || '(ไม่ระบุ)'),
        reason: 'ห้ามนำเข้ารหัสผ่าน digest salt หรือ session',
      });
      continue;
    }
    const username = String(item.username || '').trim();
    const role = String(item.role || '').trim() as StaffRole;
    const legacyId = String(item.legacyId || '').trim();

    if (!username || username.length > 80) {
      rejected.push({ username: username || '(ว่าง)', reason: 'ชื่อผู้ใช้ไม่ถูกต้อง' });
      continue;
    }
    if (!ROLE_ALLOWLIST.includes(role)) {
      rejected.push({ username, reason: `บทบาทไม่อยู่ในรายการที่อนุญาต (${role})` });
      continue;
    }
    const lower = username.toLowerCase();
    if (existingNames.has(lower) || seenInFile.has(lower)) {
      rejected.push({ username, reason: 'ชื่อผู้ใช้ซ้ำกับในระบบหรือซ้ำภายในไฟล์' });
      continue;
    }
    seenInFile.add(lower);
    valid.push({ legacyId, username, role });
  }

  return {
    valid,
    rejected,
    hasDirectorRole: valid.some((u) => u.role === 'director'),
  };
}

export function buildRosterExport(users: StaffUser[]): RosterImportFile {
  return {
    schema: 'mw36-roster-v1',
    users: users.map((u) => ({
      legacyId: u.legacyId || u.uid,
      username: u.username,
      role: u.role,
      roleLabel: ROLE_LABELS[u.role],
    })),
  };
}

// ============================================================================
// Director Planning Math (Daily / Monthly Curves, Milestones, 2 Independent Dimensions)
// ============================================================================
const DAY_MS = 86_400_000;

function isoFromUtcMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function validatePlanInput(
  start: string,
  end: string,
  goalSatang: number,
  milestones: PlanMilestone[]
): PlanMilestone[] {
  if (!isIsoDate(start) || !isIsoDate(end) || end < start) {
    throw new Error('กรุณาตรวจสอบวันเริ่มและวันสิ้นสุดแผน');
  }
  const spanDays = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS;
  if (spanDays > 3660) {
    throw new Error('ระยะเวลาแผนต้องไม่เกิน 10 ปี');
  }
  if (!Number.isInteger(goalSatang) || goalSatang <= 0) {
    throw new Error('เป้าหมายปลายทางต้องมากกว่า 0');
  }

  const sorted = [...milestones].sort((a, b) => a.date.localeCompare(b.date));
  for (let i = 0; i < sorted.length; i++) {
    const m = sorted[i];
    if (!isIsoDate(m.date) || m.date < start || m.date >= end) {
      throw new Error('วันที่จุดเป้าสะสมต้องอยู่ตั้งแต่วันเริ่มและก่อนวันสิ้นสุด');
    }
    if (!Number.isInteger(m.cumulativeGoalSatang) || m.cumulativeGoalSatang < 0 || m.cumulativeGoalSatang > goalSatang) {
      throw new Error('ยอดเป้าสะสมต้องไม่ติดลบและไม่เกินเป้าปลายทาง');
    }
    if (i > 0) {
      if (sorted[i - 1].date === m.date) {
        throw new Error('วันที่จุดเป้าสะสมต้องไม่ซ้ำกัน');
      }
      if (sorted[i - 1].cumulativeGoalSatang > m.cumulativeGoalSatang) {
        throw new Error('ยอดเป้าสะสมต้องไม่ลดลง');
      }
    }
  }
  return sorted;
}

export function computePlanTargetAt(plan: Pick<Plan, 'start' | 'end' | 'goalSatang' | 'milestones'>, dateIso: string): number {
  const startMs = Date.parse(`${plan.start}T00:00:00Z`);
  let x = startMs - DAY_MS; // Linear interpolation starts from 0 one day before start
  let y = 0;
  const t = Date.parse(`${dateIso}T00:00:00Z`);
  if (t <= x) return 0;

  const knots: Array<[string, number]> = [
    ...(plan.milestones || []).map((m): [string, number] => [m.date, m.cumulativeGoalSatang]),
    [plan.end, plan.goalSatang],
  ];

  for (const [knotDate, knotVal] of knots) {
    const z = Date.parse(`${knotDate}T00:00:00Z`);
    if (t <= z) {
      if (z === x) return knotVal;
      return Math.round(y + ((knotVal - y) * (t - x)) / (z - x));
    }
    x = z;
    y = knotVal;
  }
  return plan.goalSatang;
}

export interface PlanChartPoint {
  periodEnd: string;
  targetSatang: number;
  actualSatang: number | null; // null for future periods (never plot 0 for future!)
}

export function filterDonationsForPlan(
  donations: Donation[],
  plan: Plan,
  assignments: PlanAssignment[]
): Donation[] {
  const verified = donations.filter(isVerifiedCounted);
  if (plan.dimension === 'main') return verified;
  const allowedIds = new Set(
    assignments
      .filter((a) => a.dimension === plan.dimension && a.planId === plan.id)
      .map((a) => a.donationId)
  );
  return verified.filter((d) => allowedIds.has(d.id));
}

export function sumActualUpTo(donations: Donation[], dateIso: string): number {
  return donations.reduce((acc, d) => acc + (d.date <= dateIso ? d.amountSatang : 0), 0);
}

export function computePlanSeries(
  plan: Pick<Plan, 'start' | 'end' | 'goalSatang' | 'milestones'>,
  donations: Donation[],
  todayIso: string,
  monthly: boolean
): PlanChartPoint[] {
  const points: PlanChartPoint[] = [];
  let cursor = Date.parse(`${plan.start}T00:00:00Z`);
  const endMs = Date.parse(`${plan.end}T00:00:00Z`);
  const sorted = [...donations].sort((a, b) => a.date.localeCompare(b.date));

  let j = 0;
  let runningSatang = 0;

  while (cursor <= endMs) {
    const dt = new Date(cursor);
    const periodStopMs = monthly
      ? Math.min(endMs, Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0))
      : cursor;
    const periodStartIso = isoFromUtcMs(cursor);
    const periodEndIso = isoFromUtcMs(periodStopMs);
    const actualCutIso = periodEndIso > todayIso ? todayIso : periodEndIso;

    // Include donations dated before plan.start automatically!
    while (j < sorted.length && sorted[j].date <= actualCutIso) {
      runningSatang += sorted[j].amountSatang;
      j++;
    }

    points.push({
      periodEnd: periodEndIso,
      targetSatang: computePlanTargetAt(plan, periodEndIso),
      actualSatang: periodStartIso > todayIso ? null : runningSatang,
    });

    cursor = periodStopMs + DAY_MS;
  }

  return points;
}

// ============================================================================
// Director Correction Impact Evaluator (Pure logic for testability & UI preview)
// ============================================================================
export function doesCorrectionRequireReopen(
  original: Donation,
  next: { amountSatang: number; date: string; kind: Donation['kind']; bank: string }
): boolean {
  if (next.amountSatang !== original.amountSatang) return true;
  if (next.date !== original.date) return true;
  if (next.kind !== original.kind) return true;
  if (next.kind !== 'cash' && (next.bank || 'ออมสิน') !== (original.bank || 'ออมสิน')) return true;
  return false;
}
