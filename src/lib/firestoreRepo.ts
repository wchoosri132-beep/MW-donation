import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  assertCanConfirmDonation,
  assertCanReviewDonation,
  bahtToSatang,
  buildPublicDonorRecord,
  CAMPAIGN_EVENT_DATE,
  CAMPAIGN_START_DATE,
  computePublicSummary,
  DEFAULT_TARGET_SATANG,
  doesCorrectionRequireReopen,
  genId,
  isIsoDate,
  makeBankDedupKey,
  normalizeConsent,
  previewBankStatementCsv,
  todayBangkok,
  validatePlanInput,
} from './domain';
import {
  activateStaffVault,
  createPendingStaffVault,
  createStaffVault,
  verifyStaffLogin,
} from './authApi';
import {
  deletePublicMediaAsset,
  publishPrivatePhotoToPublic,
  resizeImageIfNeeded,
  uploadPrivateAttachment,
  uploadPublicMediaAsset,
} from './mediaStore';
import type {
  AppSettings,
  AuditEvent,
  BankName,
  BankTransaction,
  BankTxPurpose,
  BankTxType,
  CardStatus,
  ConsentLevel,
  DirectorEmail,
  Donation,
  DonationKind,
  Handover,
  MediaSlot,
  Plan,
  PlanAssignment,
  PlanMilestone,
  PublicDonor,
  PublicMedia,
  PublicSummary,
  ReconciliationMatch,
  StaffRole,
  StaffSession,
  StaffUser,
} from '../types';

export interface StaffActor {
  uid: string;
  username: string;
  role: StaffRole;
}

// ============================================================================
// Audit & Public Read Model Sync Helpers
// ============================================================================
export async function appendAuditEvent(params: {
  actor: StaffActor;
  action: string;
  entityType: string;
  entityId: string;
  beforeSummary?: string;
  afterSummary?: string;
  reason?: string;
}): Promise<void> {
  const id = genId('AUD');
  const event: AuditEvent = {
    id,
    actorUid: params.actor.uid,
    actorName: params.actor.username,
    actorRole: params.actor.role,
    action: params.action.slice(0, 120),
    entityType: params.entityType.slice(0, 64),
    entityId: params.entityId.slice(0, 120),
    ...(params.beforeSummary ? { beforeSummary: params.beforeSummary.slice(0, 2000) } : {}),
    ...(params.afterSummary ? { afterSummary: params.afterSummary.slice(0, 2000) } : {}),
    ...(params.reason ? { reason: params.reason.slice(0, 600) } : {}),
    createdAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'audit_events', id), event);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `audit_events/${id}`);
  }
}

export async function getAppSettings(): Promise<AppSettings> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'app'));
    if (snap.exists()) return snap.data() as AppSettings;
    return {
      targetSatang: DEFAULT_TARGET_SATANG,
      showTarget: true,
      environment: 'staging',
      eventDate: CAMPAIGN_EVENT_DATE,
      updatedAt: new Date().toISOString(),
    };
  } catch {
    return {
      targetSatang: DEFAULT_TARGET_SATANG,
      showTarget: true,
      environment: 'staging',
      eventDate: CAMPAIGN_EVENT_DATE,
      updatedAt: new Date().toISOString(),
    };
  }
}

/**
 * Rebuilds the isolated Public Read Model (`public_summary/current` + `public_donors/*`)
 * so unauthenticated public browsers NEVER touch internal donations or private PII.
 */
export async function syncPublicReadModel(
  affectedDonationIds?: string[],
  actorUid?: string
): Promise<PublicSummary> {
  const nowIso = new Date().toISOString();
  try {
    const [donSnap, settings] = await Promise.all([
      getDocs(query(collection(db, 'donations'), limit(1500))),
      getAppSettings(),
    ]);
    const allDonations = donSnap.docs.map((d) => d.data() as Donation);
    const summary = computePublicSummary(allDonations, settings, nowIso, actorUid);

    const batch = writeBatch(db);
    batch.set(doc(db, 'public_summary', 'current'), summary);

    const targets = affectedDonationIds
      ? allDonations.filter((d) => affectedDonationIds.includes(d.id))
      : allDonations;

    for (const d of targets) {
      const pub = buildPublicDonorRecord(d, nowIso, actorUid);
      const ref = doc(db, 'public_donors', d.id);
      if (pub) {
        batch.set(ref, pub);
      } else {
        batch.delete(ref);
      }
    }

    await batch.commit();
    return summary;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'public_summary/current');
  }
}

// ============================================================================
// Public Read Queries (Zero Internal Collection Access!)
// ============================================================================
export async function fetchPublicSnapshot(): Promise<{
  summary: PublicSummary | null;
  donors: PublicDonor[];
  media: PublicMedia[];
}> {
  try {
    const [sumSnap, donorsSnap, mediaSnap] = await Promise.all([
      getDoc(doc(db, 'public_summary', 'current')),
      getDocs(
        query(
          collection(db, 'public_donors'),
          where('consent', 'in', ['all', 'name', 'anon']),
          limit(600)
        )
      ),
      getDocs(query(collection(db, 'public_media'), where('active', '==', true), limit(80))),
    ]);

    return {
      summary: sumSnap.exists() ? (sumSnap.data() as PublicSummary) : null,
      donors: donorsSnap.docs.map((d) => d.data() as PublicDonor),
      media: mediaSnap.docs.map((d) => d.data() as PublicMedia),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'public_summary');
  }
}

// ============================================================================
// Workstation & Staff Account Management
// ============================================================================
export async function ensureOwnerWorkstation(authUid: string, email: string): Promise<void> {
  try {
    const ref = doc(db, 'workstations', authUid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        authUid,
        email,
        label: 'System Owner Workstation',
        isOwner: true,
        active: true,
        createdAt: new Date().toISOString(),
      });
    }
  } catch {
    // Non-critical legacy record
  }
}

export async function checkDirectorEmailAuthorized(email: string): Promise<boolean> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  try {
    const snap = await getDoc(doc(db, 'director_emails', normalized));
    return snap.exists() && (snap.data() as DirectorEmail).active === true;
  } catch {
    return false;
  }
}

export async function listDirectorEmails(): Promise<DirectorEmail[]> {
  try {
    const snap = await getDocs(query(collection(db, 'director_emails'), limit(100)));
    return snap.docs
      .map((d) => d.data() as DirectorEmail)
      .sort((a, b) => a.email.localeCompare(b.email));
  } catch {
    return [];
  }
}

export async function addDirectorEmail(params: {
  actor: StaffActor;
  addedByEmail: string;
  email: string;
  label?: string;
}): Promise<DirectorEmail> {
  const normalized = params.email.trim().toLowerCase();
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(normalized) || normalized.length > 160) {
    throw new Error('รูปแบบอีเมล Gmail / Google ไม่ถูกต้อง');
  }
  const entry: DirectorEmail = {
    email: normalized,
    ...(params.label?.trim() ? { label: params.label.trim().slice(0, 120) } : {}),
    active: true,
    addedByEmail: params.addedByEmail.trim().toLowerCase(),
    createdAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'director_emails', normalized), entry);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `director_emails/${normalized}`);
  }
  await appendAuditEvent({
    actor: params.actor,
    action: 'add_director_email',
    entityType: 'director_email',
    entityId: normalized,
    afterSummary: `อนุญาตอีเมลผู้บริหาร ${normalized}`,
  });
  return entry;
}

export async function removeDirectorEmail(params: {
  actor: StaffActor;
  email: string;
}): Promise<void> {
  const normalized = params.email.trim().toLowerCase();
  try {
    await deleteDoc(doc(db, 'director_emails', normalized));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `director_emails/${normalized}`);
  }
  await appendAuditEvent({
    actor: params.actor,
    action: 'remove_director_email',
    entityType: 'director_email',
    entityId: normalized,
    afterSummary: `เพิกถอนอีเมลผู้บริหาร ${normalized}`,
  });
}

export async function listStaffUsers(): Promise<StaffUser[]> {
  try {
    const snap = await getDocs(query(collection(db, 'staff_users'), limit(200)));
    return snap.docs
      .map((d) => d.data() as StaffUser)
      .sort((a, b) => a.username.localeCompare(b.username, 'th'));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'staff_users');
  }
}

export async function createOrBootstrapStaffUser(params: {
  actor?: StaffActor | null;
  username: string;
  role: StaffRole;
  password: string;
  legacyId?: string;
}): Promise<{ user: StaffUser }> {
  const username = params.username.trim();
  const usernameLower = username.toLowerCase();
  if (!username || username.length > 80) throw new Error('กรุณาระบุชื่อผู้ใช้ (ไม่เกิน 80 ตัวอักษร)');

  const existing = await listStaffUsers();
  if (existing.some((u) => u.usernameLower === usernameLower)) {
    throw new Error('ชื่อผู้ใช้นี้มีอยู่ในระบบแล้ว');
  }

  const uid = genId('USR');
  const vaultRes = await createStaffVault({
    staffUid: uid,
    username,
    password: params.password,
  });

  const now = new Date().toISOString();
  const user: StaffUser = {
    uid,
    ...(params.legacyId ? { legacyId: params.legacyId } : {}),
    username,
    usernameLower,
    role: params.role,
    active: true,
    status: 'active',
    mfaEnabled: false,
    mfaRequired: false,
    sessionEpoch: 1,
    version: 1,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'staff_users', uid), user);
    batch.set(doc(db, 'staff_vault', uid), {
      staffUid: uid,
      vaultCiphertext: vaultRes.vaultCiphertext,
      sessionEpoch: 1,
      updatedAt: now,
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `staff_users/${uid}`);
  }

  await appendAuditEvent({
    actor: params.actor || { uid, username, role: params.role },
    action: params.actor ? 'create_staff_user' : 'bootstrap_director_account',
    entityType: 'staff_user',
    entityId: uid,
    afterSummary: `${username} (${params.role})`,
  });

  return { user };
}

export async function loginStaffMember(params: {
  staffUid: string;
  role: StaffRole;
  password: string;
}): Promise<StaffSession> {
  const userSnap = await getDoc(doc(db, 'staff_users', params.staffUid));
  if (!userSnap.exists()) throw new Error('ไม่พบบัญชีผู้ใช้นี้');
  const user = userSnap.data() as StaffUser;
  if (!user.active || user.status !== 'active') {
    throw new Error(
      user.status === 'pending_activation'
        ? 'บัญชีนี้อยู่ระหว่างรอรับสิทธิ์ กรุณาใช้ปุ่ม "เปิดใช้งานบัญชีใหม่" ด้วยรหัสที่ได้รับจากผู้บริหาร'
        : 'บัญชีนี้ถูกปิดใช้งานแล้ว'
    );
  }
  if (user.role !== params.role) {
    throw new Error('บัญชีนี้ไม่ได้อยู่ในบทบาทที่เลือก');
  }

  const vaultSnap = await getDoc(doc(db, 'staff_vault', params.staffUid));
  if (!vaultSnap.exists()) throw new Error('ไม่พบข้อมูลรหัสผ่านของบัญชีนี้');
  const vault = vaultSnap.data() as { vaultCiphertext: string };

  const verifyRes = await verifyStaffLogin({
    staffUid: user.uid,
    username: user.username,
    role: user.role,
    sessionEpoch: user.sessionEpoch,
    password: params.password,
    vaultCiphertext: vault.vaultCiphertext,
  });

  return {
    staffUid: user.uid,
    username: user.username,
    role: user.role,
    sessionEpoch: user.sessionEpoch,
    mfaVerified: false,
    token: verifyRes.token,
    expiresAt: verifyRes.expiresAt,
  };
}

export async function resetStaffPassword(params: {
  actor: StaffActor;
  targetUid: string;
  newPassword: string;
}): Promise<void> {
  if (params.actor.role !== 'director') throw new Error('เฉพาะผู้บริหารเท่านั้นที่รีเซ็ตรหัสผ่านได้');
  const snap = await getDoc(doc(db, 'staff_users', params.targetUid));
  if (!snap.exists()) throw new Error('ไม่พบบัญชีผู้ใช้');
  const target = snap.data() as StaffUser;

  const vaultRes = await createStaffVault({
    staffUid: target.uid,
    username: target.username,
    password: params.newPassword,
  });

  const now = new Date().toISOString();
  const nextEpoch = target.sessionEpoch + 1;
  const batch = writeBatch(db);
  batch.set(doc(db, 'staff_users', target.uid), {
    ...target,
    active: true,
    status: 'active',
    mfaEnabled: false,
    mfaRequired: false,
    sessionEpoch: nextEpoch,
    version: target.version + 1,
    updatedAt: now,
  });
  batch.set(doc(db, 'staff_vault', target.uid), {
    staffUid: target.uid,
    vaultCiphertext: vaultRes.vaultCiphertext,
    sessionEpoch: nextEpoch,
    updatedAt: now,
  });
  await batch.commit();

  await appendAuditEvent({
    actor: params.actor,
    action: 'reset_staff_password',
    entityType: 'staff_user',
    entityId: target.uid,
    afterSummary: `รีเซ็ตรหัสและยกเลิกเซสชันเดิมของ ${target.username}`,
  });
}

export async function toggleStaffAccountActive(params: {
  actor: StaffActor;
  targetUid: string;
  active: boolean;
}): Promise<void> {
  if (params.actor.role !== 'director') throw new Error('เฉพาะผู้บริหารเท่านั้น');
  if (!params.active && params.targetUid === params.actor.uid) {
    throw new Error('ไม่สามารถปิดบัญชีของตนเองขณะที่ใช้งานอยู่ได้');
  }
  const snap = await getDoc(doc(db, 'staff_users', params.targetUid));
  if (!snap.exists()) throw new Error('ไม่พบบัญชีผู้ใช้');
  const target = snap.data() as StaffUser;
  const now = new Date().toISOString();
  const nextEpoch = target.sessionEpoch + 1;

  await setDoc(doc(db, 'staff_users', target.uid), {
    ...target,
    active: params.active,
    status: params.active ? 'active' : 'disabled',
    sessionEpoch: nextEpoch,
    version: target.version + 1,
    updatedAt: now,
  });

  await appendAuditEvent({
    actor: params.actor,
    action: params.active ? 'enable_staff_user' : 'disable_staff_user',
    entityType: 'staff_user',
    entityId: target.uid,
    afterSummary: `${target.username} → ${params.active ? 'active' : 'disabled'} (sessionEpoch=${nextEpoch})`,
  });
}

export async function importApprovedRosterUsers(params: {
  actor: StaffActor;
  entries: Array<{ legacyId: string; username: string; role: StaffRole }>;
}): Promise<Array<{ uid: string; username: string; role: StaffRole; activationCode: string }>> {
  if (params.actor.role !== 'director') throw new Error('เฉพาะผู้บริหารเท่านั้นที่นำเข้ารายชื่อได้');
  const now = new Date().toISOString();
  const results: Array<{ uid: string; username: string; role: StaffRole; activationCode: string }> = [];

  for (const item of params.entries) {
    const uid = genId('USR');
    const pending = await createPendingStaffVault(uid);
    const user: StaffUser = {
      uid,
      ...(item.legacyId ? { legacyId: item.legacyId } : {}),
      username: item.username,
      usernameLower: item.username.toLowerCase(),
      role: item.role,
      active: false,
      status: 'pending_activation',
      mfaEnabled: false,
      mfaRequired: false,
      sessionEpoch: 1,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    const batch = writeBatch(db);
    batch.set(doc(db, 'staff_users', uid), user);
    batch.set(doc(db, 'staff_vault', uid), {
      staffUid: uid,
      vaultCiphertext: pending.vaultCiphertext,
      sessionEpoch: 1,
      updatedAt: now,
    });
    await batch.commit();
    results.push({ uid, username: item.username, role: item.role, activationCode: pending.activationCode });
  }

  await appendAuditEvent({
    actor: params.actor,
    action: 'import_roster_users',
    entityType: 'staff_user',
    entityId: 'roster-batch',
    afterSummary: `นำเข้าบัญชีรอรับสิทธิ์ ${results.length} รายการ (mw36-roster-v1)`,
  });

  return results;
}

export async function activatePendingAccount(params: {
  staffUid: string;
  activationCode: string;
  newPassword: string;
}): Promise<void> {
  const [userSnap, vaultSnap] = await Promise.all([
    getDoc(doc(db, 'staff_users', params.staffUid)),
    getDoc(doc(db, 'staff_vault', params.staffUid)),
  ]);
  if (!userSnap.exists() || !vaultSnap.exists()) throw new Error('ไม่พบบัญชีรอรับสิทธิ์');
  const user = userSnap.data() as StaffUser;
  if (user.status !== 'pending_activation') throw new Error('บัญชีนี้เปิดใช้งานไปแล้ว');
  const vault = vaultSnap.data() as { vaultCiphertext: string };

  const res = await activateStaffVault({
    staffUid: user.uid,
    username: user.username,
    activationCode: params.activationCode,
    newPassword: params.newPassword,
    vaultCiphertext: vault.vaultCiphertext,
  });

  const now = new Date().toISOString();
  const batch = writeBatch(db);
  batch.set(doc(db, 'staff_users', user.uid), {
    ...user,
    active: true,
    status: 'active',
    mfaEnabled: false,
    mfaRequired: false,
    version: user.version + 1,
    updatedAt: now,
  });
  batch.set(doc(db, 'staff_vault', user.uid), {
    staffUid: user.uid,
    vaultCiphertext: res.vaultCiphertext,
    sessionEpoch: user.sessionEpoch,
    updatedAt: now,
  });
  await batch.commit();

  await appendAuditEvent({
    actor: { uid: user.uid, username: user.username, role: user.role },
    action: 'activate_staff_account',
    entityType: 'staff_user',
    entityId: user.uid,
    afterSummary: `เปิดใช้งานบัญชี ${user.username} สำเร็จ`,
  });
}

// ============================================================================
// Internal Operational Fetches (Role-Scoped for Performance & Security)
// ============================================================================
export async function fetchAllInternalData(role: StaffRole) {
  try {
    const isDirector = role === 'director';
    const needsHandovers = ['intake', 'review', 'confirm', 'director'].includes(role);
    const needsBankTx = ['review', 'confirm', 'director'].includes(role);
    const needsMedia = ['pr', 'director'].includes(role);

    const [
      donSnap,
      hoSnap,
      bankSnap,
      matchSnap,
      planSnap,
      assignSnap,
      auditSnap,
      settings,
      mediaSnap,
      directorEmails,
    ] = await Promise.all([
      getDocs(query(collection(db, 'donations'), limit(1500))),
      needsHandovers ? getDocs(query(collection(db, 'handovers'), limit(500))) : Promise.resolve(null),
      needsBankTx ? getDocs(query(collection(db, 'bank_transactions'), limit(1500))) : Promise.resolve(null),
      isDirector ? getDocs(query(collection(db, 'matches'), limit(500))) : Promise.resolve(null),
      isDirector ? getDocs(query(collection(db, 'plans'), limit(200))) : Promise.resolve(null),
      isDirector ? getDocs(query(collection(db, 'plan_assignments'), limit(1500))) : Promise.resolve(null),
      isDirector
        ? getDocs(query(collection(db, 'audit_events'), orderBy('createdAt', 'desc'), limit(200)))
        : Promise.resolve(null),
      getAppSettings(),
      needsMedia
        ? getDocs(
            isDirector
              ? query(collection(db, 'public_media'), limit(100))
              : query(collection(db, 'public_media'), where('active', '==', true), limit(100))
          )
        : Promise.resolve(null),
      isDirector ? listDirectorEmails() : Promise.resolve([]),
    ]);

    const donations = donSnap.docs
      .map((d) => d.data() as Donation)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const handovers = hoSnap
      ? hoSnap.docs
          .map((d) => d.data() as Handover)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      : [];
    const bankTx = bankSnap
      ? bankSnap.docs
          .map((d) => d.data() as BankTransaction)
          .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
      : [];
    const matches = matchSnap
      ? matchSnap.docs
          .map((d) => d.data() as ReconciliationMatch)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      : [];
    const plans = planSnap ? planSnap.docs.map((d) => d.data() as Plan) : [];
    const assignments = assignSnap ? assignSnap.docs.map((d) => d.data() as PlanAssignment) : [];
    const auditEvents = auditSnap ? auditSnap.docs.map((d) => d.data() as AuditEvent) : [];
    const publicMedia = mediaSnap ? mediaSnap.docs.map((d) => d.data() as PublicMedia) : [];

    return {
      donations,
      handovers,
      bankTx,
      matches,
      plans,
      assignments,
      auditEvents,
      settings,
      publicMedia,
      directorEmails,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'donations');
  }
}

// ============================================================================
// Stage 1: INTAKE — Create / Update Donation & Cash Handover
// ============================================================================
export async function saveIntakeDonation(params: {
  actor: StaffActor;
  existingId?: string;
  kind: 'cash' | 'transfer';
  date: string;
  amountBaht: string | number;
  name: string;
  display: string;
  category: string;
  source: string;
  consent: ConsentLevel;
  collector: string;
  bank: string;
  ref: string;
  note: string;
  evidenceFiles?: File[];
  allExistingDonations: Donation[];
}): Promise<Donation> {
  if (params.actor.role !== 'intake') {
    throw new Error('สิทธิ์ไม่ถูกต้อง: เฉพาะเจ้าหน้าที่บันทึกข้อมูลบริจาคเท่านั้น');
  }
  const amountSatang = bahtToSatang(params.amountBaht);
  if (!isIsoDate(params.date) || amountSatang <= 0) {
    throw new Error('กรุณากรอกวันที่และจำนวนเงินให้ถูกต้อง');
  }

  const trimmedName = params.name.trim();
  const trimmedRef = params.ref.trim();
  if (params.kind === 'cash' && !params.collector.trim()) {
    throw new Error('กรุณาระบุผู้รับเงินสด');
  }
  if (params.kind === 'transfer' && trimmedRef) {
    const dup = params.allExistingDonations.some(
      (d) =>
        d.id !== params.existingId &&
        !d.cancelledAt &&
        !d.mergedInto &&
        d.kind === 'transfer' &&
        d.bank === params.bank &&
        d.ref.trim().toLowerCase() === trimmedRef.toLowerCase()
    );
    if (dup) throw new Error('พบเลขอ้างอิงสลิปนี้ในบัญชีธนาคารเดียวกันแล้ว');
  }

  const consent: ConsentLevel = trimmedName ? normalizeConsent(params.consent) : 'none';
  const identity = !trimmedName ? 'unknown' : consent === 'anon' ? 'anonymous' : 'known';
  const now = new Date().toISOString();

  const uploadedEvidence: Array<{ id: string; name: string; mimeType: string; sizeBytes: number }> = [];
  const docId = params.existingId || genId(params.kind === 'cash' ? 'CASH' : 'TR');

  for (const file of (params.evidenceFiles || []).slice(0, 5)) {
    const ev = await uploadPrivateAttachment({
      id: genId('EV'),
      ownerId: docId,
      type: 'evidence',
      file,
      uploadedByUid: params.actor.uid,
    });
    uploadedEvidence.push({
      id: ev.id,
      name: ev.fileName,
      mimeType: ev.mimeType,
      sizeBytes: ev.sizeBytes,
    });
  }

  if (params.existingId) {
    let updated!: Donation;
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'donations', params.existingId!);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('ไม่พบรายการบริจาค');
      const prev = snap.data() as Donation;
      if (prev.status !== 'pending_review' || prev.kind === 'bank') {
        throw new Error('รายการนี้ไม่อยู่ในขั้นตอนที่แก้ไขได้');
      }
      if (prev.handoverId && prev.amountSatang !== amountSatang) {
        throw new Error('รายการอยู่ในชุดนำส่งแล้ว ไม่สามารถเปลี่ยนยอดได้');
      }
      updated = {
        ...prev,
        date: params.date,
        amountSatang: prev.handoverId ? prev.amountSatang : amountSatang,
        name: trimmedName || 'ไม่ทราบชื่อผู้บริจาค',
        display: trimmedName ? params.display.trim() : '',
        category: params.category,
        source: params.source,
        kind: prev.handoverId ? prev.kind : params.kind,
        channel: (prev.handoverId ? prev.kind : params.kind) === 'cash' ? 'เงินสด' : 'โอนเงิน',
        collector: params.kind === 'cash' ? params.collector.trim() : '',
        collectorUid: params.kind === 'cash' ? params.actor.uid : '',
        bank: params.kind === 'transfer' ? params.bank : '',
        ref: params.kind === 'transfer' ? trimmedRef : '',
        identity,
        consent,
        photoConsent: ['all', 'name'].includes(consent) ? prev.photoConsent : false,
        note: params.note.trim(),
        issue: '',
        lastEditorUid: params.actor.uid,
        evidenceIds: [...(prev.evidenceIds || []), ...uploadedEvidence].slice(0, 10),
        version: prev.version + 1,
        updatedByUid: params.actor.uid,
        updatedAt: now,
      };
      tx.set(ref, updated);
    });

    await appendAuditEvent({
      actor: params.actor,
      action: 'intake_update_donation',
      entityType: 'donation',
      entityId: updated.id,
      afterSummary: `${updated.name} ${updated.amountSatang} สตางค์`,
    });
    return updated;
  }

  const created: Donation = {
    id: docId,
    date: params.date,
    name: trimmedName || 'ไม่ทราบชื่อผู้บริจาค',
    display: trimmedName ? params.display.trim() : '',
    amountSatang,
    category: params.category,
    kind: params.kind,
    source: params.source,
    channel: params.kind === 'cash' ? 'เงินสด' : 'โอนเงิน',
    collector: params.kind === 'cash' ? params.collector.trim() : '',
    collectorUid: params.kind === 'cash' ? params.actor.uid : '',
    bank: params.kind === 'transfer' ? params.bank : '',
    ref: params.kind === 'transfer' ? trimmedRef : '',
    identity,
    consent,
    consentNote: '',
    photoConsent: false,
    status: 'pending_review',
    financeStatus: 'pending',
    bankId: '',
    handoverId: '',
    mergedInto: '',
    receipt: '',
    note: params.note.trim(),
    issue: '',
    createdByUid: params.actor.uid,
    createdByName: params.actor.username,
    lastEditorUid: '',
    reviewerUid: '',
    reviewerName: '',
    reviewDate: '',
    reviewNote: '',
    reviewBankId: '',
    reviewHandoverId: '',
    confirmedByUid: '',
    confirmedByName: '',
    verifiedAt: '',
    cancelledAt: '',
    cardStatus: '',
    cardRevision: 0,
    photos: [],
    evidenceIds: uploadedEvidence,
    version: 1,
    updatedByUid: params.actor.uid,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await setDoc(doc(db, 'donations', docId), created);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `donations/${docId}`);
  }

  await appendAuditEvent({
    actor: params.actor,
    action: 'intake_create_donation',
    entityType: 'donation',
    entityId: created.id,
    afterSummary: `${created.kind} ${created.name} ${created.amountSatang} สตางค์`,
  });

  return created;
}

export async function createCashHandoverBatch(params: {
  actor: StaffActor;
  donationIds: string[];
  date: string;
  note: string;
}): Promise<Handover> {
  if (!['intake', 'review'].includes(params.actor.role)) {
    throw new Error('ไม่มีสิทธิ์จัดชุดนำส่งเงินสด');
  }
  if (!params.donationIds.length || !isIsoDate(params.date)) {
    throw new Error('กรุณาเลือกรายการเงินสดและวันที่นำส่ง');
  }

  const handoverId = genId('HO');
  const now = new Date().toISOString();
  let createdHandover!: Handover;

  await runTransaction(db, async (tx) => {
    const docs: Donation[] = [];
    for (const did of params.donationIds) {
      const snap = await tx.get(doc(db, 'donations', did));
      if (!snap.exists()) throw new Error(`ไม่พบรายการ ${did}`);
      docs.push(snap.data() as Donation);
    }

    if (docs.some((d) => d.kind !== 'cash' || d.status !== 'pending_review' || d.handoverId)) {
      throw new Error('บางรายการไม่ใช่เงินสดรอนำส่งหรืออยู่ในชุดอื่นแล้ว');
    }

    const collectors = new Set(docs.map((d) => (d.collector || d.createdByName).trim().toLowerCase()));
    if (collectors.size > 1) {
      throw new Error('กรุณาแยกชุดนำส่งตามผู้รับเงินสดคนเดียวกัน');
    }

    const expectedSatang = docs.reduce((acc, d) => acc + d.amountSatang, 0);
    createdHandover = {
      id: handoverId,
      date: params.date,
      donationIds: docs.map((d) => d.id),
      collector: docs[0].collector || docs[0].createdByName,
      collectorUid: docs[0].collectorUid || docs[0].createdByUid,
      submittedBy: params.actor.username,
      submittedByUid: params.actor.uid,
      expectedSatang,
      receipt: '',
      reviewerUid: '',
      reviewerName: '',
      checkerUid: '',
      checkerName: '',
      status: 'pending',
      bankId: '',
      note: params.note.trim(),
      receiveNote: '',
      receivedDate: '',
      version: 1,
      updatedByUid: params.actor.uid,
      createdAt: now,
      updatedAt: now,
    };

    tx.set(doc(db, 'handovers', handoverId), createdHandover);
    for (const d of docs) {
      tx.set(doc(db, 'donations', d.id), {
        ...d,
        handoverId,
        financeStatus: 'handover_pending',
        version: d.version + 1,
        updatedByUid: params.actor.uid,
        updatedAt: now,
      });
    }
  });

  await appendAuditEvent({
    actor: params.actor,
    action: 'create_cash_handover',
    entityType: 'handover',
    entityId: handoverId,
    afterSummary: `${createdHandover.donationIds.length} รายการ ยอด ${createdHandover.expectedSatang} สตางค์`,
  });

  return createdHandover;
}

// ============================================================================
// Stage 2: REVIEW — Cash Count, Bank Transactions, CSV Import, Transfer Match, Deposit Reconcile
// ============================================================================
export async function reviewCashDonationOrHandover(params: {
  actor: StaffActor;
  donationId: string;
  actualBaht: string | number;
  receipt: string;
  note: string;
}): Promise<{ matched: boolean; handoverId: string }> {
  if (params.actor.role !== 'review') throw new Error('เฉพาะเจ้าหน้าที่ตรวจสอบยอดบริจาคเท่านั้น');
  const actualSatang = Math.round(Number(String(params.actualBaht).replace(/,/g, '')) * 100);
  if (!Number.isInteger(actualSatang) || actualSatang < 0 || !params.note.trim()) {
    throw new Error('กรุณากรอกยอดตรวจนับจริงและหมายเหตุให้ครบถ้วน');
  }

  const now = new Date().toISOString();
  const today = todayBangkok();
  let matched = false;
  let handoverId = '';

  await runTransaction(db, async (tx) => {
    const primarySnap = await tx.get(doc(db, 'donations', params.donationId));
    if (!primarySnap.exists()) throw new Error('ไม่พบรายการบริจาค');
    const primary = primarySnap.data() as Donation;

    let handover: Handover | null = null;
    let group: Donation[] = [primary];

    if (primary.handoverId) {
      const hSnap = await tx.get(doc(db, 'handovers', primary.handoverId));
      if (hSnap.exists()) {
        handover = hSnap.data() as Handover;
        group = [];
        for (const id of handover.donationIds) {
          const s = await tx.get(doc(db, 'donations', id));
          if (s.exists()) group.push(s.data() as Donation);
        }
      }
    }

    if (group.some((d) => d.status !== 'pending_review')) {
      throw new Error('รายการหรือชุดเงินสดนี้ถูกดำเนินการไปแล้ว');
    }

    assertCanReviewDonation(params.actor.uid, group, handover, null);

    const expectedSatang = handover
      ? handover.expectedSatang
      : group.reduce((acc, d) => acc + d.amountSatang, 0);
    matched = actualSatang === expectedSatang;

    if (!matched) {
      const mismatchMsg = `ยอดตรวจนับ ${actualSatang / 100} บาท ไม่ตรงยอดแจ้ง ${expectedSatang / 100} บาท · ${params.note.trim()}`;
      if (handover) {
        handoverId = handover.id;
        tx.set(doc(db, 'handovers', handover.id), {
          ...handover,
          actualSatang,
          status: 'mismatch',
          receiveNote: params.note.trim(),
          reviewerUid: params.actor.uid,
          reviewerName: params.actor.username,
          version: handover.version + 1,
          updatedByUid: params.actor.uid,
          updatedAt: now,
        });
      }
      for (const d of group) {
        tx.set(doc(db, 'donations', d.id), {
          ...d,
          financeStatus: 'handover_mismatch',
          issue: mismatchMsg,
          version: d.version + 1,
          updatedByUid: params.actor.uid,
          updatedAt: now,
        });
      }
      return;
    }

    if (!params.receipt.trim()) {
      throw new Error('ต้องระบุเลขอ้างอิงเอกสารรับเงิน / ใบเสร็จ');
    }

    if (!handover) {
      handoverId = genId('HO');
      handover = {
        id: handoverId,
        date: today,
        donationIds: group.map((d) => d.id),
        collector: primary.collector || primary.createdByName,
        collectorUid: primary.collectorUid || primary.createdByUid,
        submittedBy: primary.collector || primary.createdByName,
        submittedByUid: primary.collectorUid || primary.createdByUid,
        expectedSatang,
        actualSatang,
        receipt: params.receipt.trim(),
        reviewerUid: params.actor.uid,
        reviewerName: params.actor.username,
        checkerUid: '',
        checkerName: '',
        status: 'checked',
        bankId: '',
        note: '',
        receiveNote: params.note.trim(),
        receivedDate: '',
        version: 1,
        updatedByUid: params.actor.uid,
        createdAt: now,
        updatedAt: now,
      };
      tx.set(doc(db, 'handovers', handoverId), handover);
    } else {
      handoverId = handover.id;
      tx.set(doc(db, 'handovers', handover.id), {
        ...handover,
        actualSatang,
        receipt: params.receipt.trim(),
        reviewerUid: params.actor.uid,
        reviewerName: params.actor.username,
        receiveNote: params.note.trim(),
        status: 'checked',
        version: handover.version + 1,
        updatedByUid: params.actor.uid,
        updatedAt: now,
      });
    }

    for (const d of group) {
      tx.set(doc(db, 'donations', d.id), {
        ...d,
        handoverId,
        status: 'reviewed',
        financeStatus: 'reviewed',
        receipt: params.receipt.trim(),
        reviewerUid: params.actor.uid,
        reviewerName: params.actor.username,
        reviewDate: today,
        reviewNote: params.note.trim(),
        reviewHandoverId: handoverId,
        reviewBankId: '',
        issue: '',
        version: d.version + 1,
        updatedByUid: params.actor.uid,
        updatedAt: now,
      });
    }
  });

  await appendAuditEvent({
    actor: params.actor,
    action: matched ? 'review_cash_checked' : 'review_cash_mismatch',
    entityType: 'handover',
    entityId: handoverId || params.donationId,
    afterSummary: `actualSatang=${actualSatang}, receipt=${params.receipt}`,
    reason: params.note.trim(),
  });

  return { matched, handoverId };
}

export async function createManualBankTransaction(params: {
  actor: StaffActor;
  bank: BankName;
  date: string;
  amountBaht: string | number;
  ref: string;
  type: BankTxType;
  purpose: BankTxPurpose;
  note: string;
  existingTxs: BankTransaction[];
}): Promise<BankTransaction> {
  if (params.actor.role !== 'review') throw new Error('เฉพาะเจ้าหน้าที่ตรวจสอบยอดบริจาคเท่านั้น');
  const amountSatang = bahtToSatang(params.amountBaht);
  if (!isIsoDate(params.date) || amountSatang <= 0) {
    throw new Error('กรุณากรอกวันที่และจำนวนเงินให้ถูกต้อง');
  }
  const refTrim = params.ref.trim();
  if (
    refTrim &&
    params.existingTxs.some(
      (b) => b.bank === params.bank && b.ref.trim().toLowerCase() === refTrim.toLowerCase()
    )
  ) {
    throw new Error('พบเลขอ้างอิงธนาคารซ้ำในบัญชีเดียวกัน');
  }

  const id = genId('BANK');
  const now = new Date().toISOString();
  const txObj: BankTransaction = {
    id,
    bank: params.bank,
    date: params.date,
    amountSatang,
    ref: refTrim,
    dedupKey: makeBankDedupKey(params.bank, params.date, refTrim, id),
    type: params.type,
    purpose: params.purpose,
    importId: '',
    createdByUid: params.actor.uid,
    createdByName: params.actor.username,
    donationId: '',
    reviewId: '',
    handoverIds: [],
    note: params.note.trim(),
    version: 1,
    updatedByUid: params.actor.uid,
    createdAt: now,
    updatedAt: now,
  };

  await setDoc(doc(db, 'bank_transactions', id), txObj);
  await appendAuditEvent({
    actor: params.actor,
    action: 'create_bank_transaction',
    entityType: 'bank_transaction',
    entityId: id,
    afterSummary: `${txObj.bank} ${txObj.date} ${txObj.amountSatang} สตางค์ (${txObj.type})`,
  });

  return txObj;
}

export async function updateBankClassification(params: {
  actor: StaffActor;
  bankId: string;
  type: BankTxType;
  purpose: BankTxPurpose;
  note: string;
}): Promise<void> {
  if (params.actor.role !== 'review') throw new Error('เฉพาะเจ้าหน้าที่ตรวจสอบยอดบริจาคเท่านั้น');
  if (!params.note.trim()) throw new Error('กรุณาระบุเหตุผลในการจัดประเภท');

  const now = new Date().toISOString();
  await runTransaction(db, async (tx) => {
    const ref = doc(db, 'bank_transactions', params.bankId);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('ไม่พบรายการธนาคาร');
    const b = snap.data() as BankTransaction;
    if (b.donationId || b.reviewId || (b.handoverIds && b.handoverIds.length > 0)) {
      throw new Error('รายการถูกจับคู่แล้ว ไม่สามารถเปลี่ยนประเภทได้');
    }
    tx.set(ref, {
      ...b,
      type: params.type,
      purpose: params.purpose,
      note: params.note.trim(),
      version: b.version + 1,
      updatedByUid: params.actor.uid,
      updatedAt: now,
    });
  });

  await appendAuditEvent({
    actor: params.actor,
    action: 'classify_bank_transaction',
    entityType: 'bank_transaction',
    entityId: params.bankId,
    afterSummary: `type=${params.type}, purpose=${params.purpose}`,
    reason: params.note.trim(),
  });
}

export async function commitBankStatementImport(params: {
  actor: StaffActor;
  fileName: string;
  csvText: string;
  existingTxs: BankTransaction[];
}): Promise<{ importedCount: number; duplicateCount: number; invalidCount: number }> {
  if (params.actor.role !== 'review') throw new Error('เฉพาะเจ้าหน้าที่ตรวจสอบยอดบริจาคเท่านั้น');
  const preview = previewBankStatementCsv(params.csvText, params.existingTxs);
  if (preview.valid.length === 0) {
    throw new Error('ไม่มีรายการใหม่ที่ถูกต้องสำหรับนำเข้า');
  }

  const importId = genId('IMP');
  const now = new Date().toISOString();
  const batch = writeBatch(db);

  batch.set(doc(db, 'statement_imports', importId), {
    id: importId,
    fileName: params.fileName.slice(0, 180),
    importedCount: preview.valid.length,
    duplicateCount: preview.duplicates.length,
    invalidCount: preview.invalid.length,
    totalSatang: preview.totalValidSatang,
    importedByUid: params.actor.uid,
    importedByName: params.actor.username,
    createdAt: now,
  });

  for (const row of preview.valid) {
    const bankDoc: BankTransaction = {
      id: row.id,
      bank: row.bank,
      date: row.date,
      amountSatang: row.amountSatang,
      ref: row.ref,
      dedupKey: row.dedupKey,
      type: row.type,
      purpose: row.purpose,
      importId,
      createdByUid: params.actor.uid,
      createdByName: params.actor.username,
      donationId: '',
      reviewId: '',
      handoverIds: [],
      note: row.note,
      version: 1,
      updatedByUid: params.actor.uid,
      createdAt: now,
      updatedAt: now,
    };
    batch.set(doc(db, 'bank_transactions', row.id), bankDoc);
  }

  await batch.commit();
  await appendAuditEvent({
    actor: params.actor,
    action: 'import_bank_statement_csv',
    entityType: 'statement_import',
    entityId: importId,
    afterSummary: `นำเข้า ${preview.valid.length} รายการ (ซ้ำ ${preview.duplicates.length}, ผิด ${preview.invalid.length})`,
  });

  return {
    importedCount: preview.valid.length,
    duplicateCount: preview.duplicates.length,
    invalidCount: preview.invalid.length,
  };
}

export async function reviewTransferDonation(params: {
  actor: StaffActor;
  donationId: string;
  bankId: string; // existing bankId OR 'manual'
  manualBankDate?: string;
  manualBankRef?: string;
  manualAmountBaht?: string | number;
  note: string;
  existingTxs: BankTransaction[];
}): Promise<void> {
  if (params.actor.role !== 'review') throw new Error('เฉพาะเจ้าหน้าที่ตรวจสอบยอดบริจาคเท่านั้น');
  if (!params.note.trim()) throw new Error('กรุณาระบุหลักฐานหรือวิธีตรวจสอบ');

  const now = new Date().toISOString();
  const today = todayBangkok();
  let linkedBankId = params.bankId;

  await runTransaction(db, async (tx) => {
    const dRef = doc(db, 'donations', params.donationId);
    const dSnap = await tx.get(dRef);
    if (!dSnap.exists()) throw new Error('ไม่พบรายการบริจาค');
    const d = dSnap.data() as Donation;
    if (d.status !== 'pending_review') throw new Error('รายการนี้ไม่อยู่ในสถานะรอตรวจ');

    if (params.bankId === 'manual') {
      assertCanReviewDonation(params.actor.uid, [d], null, null);
      const manualSatang = bahtToSatang(params.manualAmountBaht ?? d.amountSatang / 100);
      if (!isIsoDate(params.manualBankDate || '') || manualSatang !== d.amountSatang) {
        throw new Error('วันที่หรือยอดเงินในสมุดบัญชีไม่ตรงกับยอดแจ้ง');
      }
      const refTrim = (params.manualBankRef || '').trim();
      if (
        refTrim &&
        params.existingTxs.some(
          (x) => x.bank === d.bank && x.ref.trim().toLowerCase() === refTrim.toLowerCase()
        )
      ) {
        throw new Error('พบเลขอ้างอิงธนาคารซ้ำ กรุณาเลือกจากรายการบัญชีเดิม');
      }
      linkedBankId = genId('BANK');
      const bankDoc: BankTransaction = {
        id: linkedBankId,
        bank: (d.bank as BankName) || 'ออมสิน',
        date: params.manualBankDate!,
        amountSatang: d.amountSatang,
        ref: refTrim,
        dedupKey: makeBankDedupKey(d.bank || 'ออมสิน', params.manualBankDate!, refTrim, linkedBankId),
        type: 'incoming',
        purpose: 'project',
        importId: '',
        createdByUid: params.actor.uid,
        createdByName: params.actor.username,
        donationId: '',
        reviewId: d.id,
        handoverIds: [],
        note: params.note.trim(),
        version: 1,
        updatedByUid: params.actor.uid,
        createdAt: now,
        updatedAt: now,
      };
      tx.set(doc(db, 'bank_transactions', linkedBankId), bankDoc);
    } else {
      const bRef = doc(db, 'bank_transactions', params.bankId);
      const bSnap = await tx.get(bRef);
      if (!bSnap.exists()) throw new Error('ไม่พบรายการธนาคารที่เลือก');
      const b = bSnap.data() as BankTransaction;

      if (b.type !== 'incoming' || b.purpose === 'other' || b.reviewId) {
        throw new Error('รายการธนาคารนี้ไม่สามารถใช้จับคู่ได้หรือถูกจองไว้แล้ว');
      }
      if (b.bank !== d.bank || b.amountSatang !== d.amountSatang) {
        throw new Error('ธนาคารหรือยอดเงินไม่ตรงกับรายการแจ้งโอน');
      }
      if (b.donationId) {
        const masterSnap = await tx.get(doc(db, 'donations', b.donationId));
        if (!masterSnap.exists() || (masterSnap.data() as Donation).identity !== 'unknown') {
          throw new Error('รายการธนาคารนี้ถูกจับคู่กับผู้บริจาคแล้ว');
        }
      }

      assertCanReviewDonation(params.actor.uid, [d], null, b);

      tx.set(bRef, {
        ...b,
        reviewId: d.id,
        version: b.version + 1,
        updatedByUid: params.actor.uid,
        updatedAt: now,
      });
    }

    tx.set(dRef, {
      ...d,
      status: 'reviewed',
      financeStatus: 'reviewed',
      reviewerUid: params.actor.uid,
      reviewerName: params.actor.username,
      reviewDate: today,
      reviewNote: params.note.trim(),
      reviewBankId: linkedBankId,
      reviewHandoverId: '',
      issue: '',
      version: d.version + 1,
      updatedByUid: params.actor.uid,
      updatedAt: now,
    });
  });

  await appendAuditEvent({
    actor: params.actor,
    action: 'review_transfer_matched',
    entityType: 'donation',
    entityId: params.donationId,
    afterSummary: `จับคู่รายการธนาคาร ${linkedBankId} ส่งต่อผู้ยืนยัน`,
    reason: params.note.trim(),
  });
}

export async function reviewUnknownBankIncome(params: {
  actor: StaffActor;
  bankId: string;
  claimId: string; // 'unknown' or existing pending transfer donationId
  note: string;
}): Promise<void> {
  if (params.actor.role !== 'review') throw new Error('เฉพาะเจ้าหน้าที่ตรวจสอบยอดบริจาคเท่านั้น');
  if (!params.note.trim()) throw new Error('กรุณาระบุหลักฐานหรือเหตุผล');

  const now = new Date().toISOString();
  const today = todayBangkok();
  let targetDonationId = params.claimId;

  await runTransaction(db, async (tx) => {
    const bRef = doc(db, 'bank_transactions', params.bankId);
    const bSnap = await tx.get(bRef);
    if (!bSnap.exists()) throw new Error('ไม่พบรายการธนาคาร');
    const b = bSnap.data() as BankTransaction;
    if (b.type !== 'incoming' || b.purpose === 'other' || b.reviewId || b.donationId) {
      throw new Error('รายการธนาคารถูกใช้งานแล้วหรือไม่ใช่เงินเข้าโครงการ');
    }

    if (params.claimId === 'unknown') {
      if (b.createdByUid === params.actor.uid) {
        throw new Error('ผู้ตรวจสอบต้องเป็นคนละคนกับผู้บันทึกรายการธนาคาร');
      }
      targetDonationId = genId('BANKDON');
      const unknownDonation: Donation = {
        id: targetDonationId,
        date: b.date,
        name: 'ยังไม่ทราบชื่อผู้บริจาค',
        display: '',
        amountSatang: b.amountSatang,
        category: 'บุคคลและครอบครัว',
        kind: 'bank',
        source: 'Statement',
        channel: 'โอนเงิน',
        collector: '',
        collectorUid: '',
        bank: b.bank,
        ref: b.ref,
        identity: 'unknown',
        consent: 'none',
        consentNote: '',
        photoConsent: false,
        status: 'reviewed',
        financeStatus: 'reviewed',
        bankId: '',
        handoverId: '',
        mergedInto: '',
        receipt: '',
        note: params.note.trim(),
        issue: '',
        createdByUid: b.createdByUid,
        createdByName: b.createdByName,
        lastEditorUid: '',
        reviewerUid: params.actor.uid,
        reviewerName: params.actor.username,
        reviewDate: today,
        reviewNote: params.note.trim(),
        reviewBankId: b.id,
        reviewHandoverId: '',
        confirmedByUid: '',
        confirmedByName: '',
        verifiedAt: '',
        cancelledAt: '',
        cardStatus: '',
        cardRevision: 0,
        photos: [],
        evidenceIds: [],
        version: 1,
        updatedByUid: params.actor.uid,
        createdAt: now,
        updatedAt: now,
      };
      tx.set(doc(db, 'donations', targetDonationId), unknownDonation);
    } else {
      const dRef = doc(db, 'donations', params.claimId);
      const dSnap = await tx.get(dRef);
      if (!dSnap.exists()) throw new Error('ไม่พบรายการแจ้งโอน');
      const d = dSnap.data() as Donation;
      if (d.status !== 'pending_review' || d.bank !== b.bank || d.amountSatang !== b.amountSatang) {
        throw new Error('รายการแจ้งโอนไม่ตรงกับรายการธนาคาร');
      }
      assertCanReviewDonation(params.actor.uid, [d], null, b);
      tx.set(dRef, {
        ...d,
        status: 'reviewed',
        financeStatus: 'reviewed',
        reviewerUid: params.actor.uid,
        reviewerName: params.actor.username,
        reviewDate: today,
        reviewNote: params.note.trim(),
        reviewBankId: b.id,
        reviewHandoverId: '',
        issue: '',
        version: d.version + 1,
        updatedByUid: params.actor.uid,
        updatedAt: now,
      });
    }

    tx.set(bRef, {
      ...b,
      reviewId: targetDonationId,
      version: b.version + 1,
      updatedByUid: params.actor.uid,
      updatedAt: now,
    });
  });

  await appendAuditEvent({
    actor: params.actor,
    action: 'review_bank_income',
    entityType: 'bank_transaction',
    entityId: params.bankId,
    afterSummary: `ส่งต่อผู้ยืนยัน (${targetDonationId})`,
    reason: params.note.trim(),
  });
}

export async function reconcileCashDeposit(params: {
  actor: StaffActor;
  bankId: string;
  handoverIds: string[];
  note: string;
}): Promise<void> {
  if (params.actor.role !== 'review') throw new Error('เฉพาะเจ้าหน้าที่ตรวจสอบยอดบริจาคเท่านั้น');
  if (!params.handoverIds.length || !params.note.trim()) {
    throw new Error('กรุณาเลือกชุดนำส่งและระบุเลขหลักฐาน/หมายเหตุ');
  }

  const now = new Date().toISOString();
  const today = todayBangkok();
  const matchId = genId('M');

  await runTransaction(db, async (tx) => {
    const bRef = doc(db, 'bank_transactions', params.bankId);
    const bSnap = await tx.get(bRef);
    if (!bSnap.exists()) throw new Error('ไม่พบรายการธนาคาร');
    const b = bSnap.data() as BankTransaction;
    if (b.type !== 'cash_deposit' || b.purpose === 'other' || (b.handoverIds && b.handoverIds.length > 0)) {
      throw new Error('รายการนี้ไม่ใช่การนำฝากเงินสดหรือกระทบยอดไปแล้ว');
    }
    if (b.createdByUid === params.actor.uid) {
      throw new Error('ผู้กระทบยอดต้องเป็นคนละคนกับผู้บันทึกรายการธนาคาร');
    }

    const handovers: Handover[] = [];
    const allDonations: Donation[] = [];
    for (const hid of params.handoverIds) {
      const hSnap = await tx.get(doc(db, 'handovers', hid));
      if (!hSnap.exists()) throw new Error(`ไม่พบชุดนำส่ง ${hid}`);
      const h = hSnap.data() as Handover;
      if (h.status !== 'received') throw new Error(`ชุดนำส่ง ${hid} ยังไม่ได้ยืนยันรับเงินสด`);
      handovers.push(h);
      for (const did of h.donationIds) {
        const dSnap = await tx.get(doc(db, 'donations', did));
        if (dSnap.exists()) allDonations.push(dSnap.data() as Donation);
      }
    }

    const sumExpected = handovers.reduce((acc, h) => acc + h.expectedSatang, 0);
    if (sumExpected !== b.amountSatang) {
      throw new Error('ยอดรวมชุดนำส่งต้องตรงกับยอดนำฝากในธนาคาร');
    }

    tx.set(bRef, {
      ...b,
      handoverIds: handovers.map((h) => h.id),
      purpose: 'project',
      version: b.version + 1,
      updatedByUid: params.actor.uid,
      updatedAt: now,
    });

    for (const h of handovers) {
      tx.set(doc(db, 'handovers', h.id), {
        ...h,
        status: 'deposited',
        bankId: b.id,
        version: h.version + 1,
        updatedByUid: params.actor.uid,
        updatedAt: now,
      });
    }

    for (const d of allDonations) {
      tx.set(doc(db, 'donations', d.id), {
        ...d,
        bankId: b.id,
        financeStatus: 'reconciled',
        version: d.version + 1,
        updatedByUid: params.actor.uid,
        updatedAt: now,
      });
    }

    tx.set(doc(db, 'matches', matchId), {
      id: matchId,
      bankId: b.id,
      targetId: handovers.map((h) => h.id).join(', '),
      targetType: 'handover',
      action: 'กระทบยอดนำฝากเงินสด (ไม่นับยอดซ้ำ)',
      reviewerUid: params.actor.uid,
      reviewerName: params.actor.username,
      confirmedByUid: params.actor.uid,
      confirmedByName: params.actor.username,
      note: params.note.trim(),
      date: today,
      createdAt: now,
    });
  });

  await appendAuditEvent({
    actor: params.actor,
    action: 'reconcile_cash_deposit',
    entityType: 'bank_transaction',
    entityId: params.bankId,
    afterSummary: `กระทบยอดนำฝากชุด ${params.handoverIds.join(', ')} (ไม่เพิ่มยอดบริจาค)`,
    reason: params.note.trim(),
  });
}

// ============================================================================
// Stage 3: CONFIRM — Approve & Count (with Optimistic Locking & SoD) OR Return
// ============================================================================
export async function confirmReviewedDonation(params: {
  actor: StaffActor;
  donationId: string;
}): Promise<{ affectedIds: string[]; mergedMasterId?: string }> {
  if (params.actor.role !== 'confirm') throw new Error('เฉพาะผู้มีอำนาจยืนยันยอดเท่านั้น');
  const now = new Date().toISOString();
  const today = todayBangkok();
  const affectedIds: string[] = [];
  let mergedMasterId: string | undefined;

  await runTransaction(db, async (tx) => {
    const primaryRef = doc(db, 'donations', params.donationId);
    const primarySnap = await tx.get(primaryRef);
    if (!primarySnap.exists()) throw new Error('ไม่พบรายการ');
    const primary = primarySnap.data() as Donation;
    if (primary.status !== 'reviewed') {
      throw new Error('รายการนี้ถูกยืนยันไปแล้วหรือไม่อยู่ในคิวยืนยัน');
    }

    if (primary.reviewHandoverId) {
      const hRef = doc(db, 'handovers', primary.reviewHandoverId);
      const hSnap = await tx.get(hRef);
      if (!hSnap.exists()) throw new Error('ไม่พบชุดนำส่งเงินสด');
      const h = hSnap.data() as Handover;
      if (h.status !== 'checked' || h.actualSatang !== h.expectedSatang || !h.receipt) {
        throw new Error('ชุดตรวจรับเงินสดไม่สมบูรณ์');
      }

      const group: Donation[] = [];
      for (const id of h.donationIds) {
        const s = await tx.get(doc(db, 'donations', id));
        if (s.exists()) group.push(s.data() as Donation);
      }

      assertCanConfirmDonation(params.actor.uid, group, h, null);

      tx.set(hRef, {
        ...h,
        status: 'received',
        checkerUid: params.actor.uid,
        checkerName: params.actor.username,
        receivedDate: today,
        version: h.version + 1,
        updatedByUid: params.actor.uid,
        updatedAt: now,
      });

      for (const d of group) {
        tx.set(doc(db, 'donations', d.id), {
          ...d,
          status: 'verified',
          financeStatus: 'received',
          receipt: h.receipt,
          confirmedByUid: params.actor.uid,
          confirmedByName: params.actor.username,
          verifiedAt: now,
          reviewHandoverId: '',
          version: d.version + 1,
          updatedByUid: params.actor.uid,
          updatedAt: now,
        });
        affectedIds.push(d.id);
      }
      return;
    }

    // Bank Transfer Confirmation (or Unknown-Donor Late-Slip Merge)
    if (!primary.reviewBankId) throw new Error('ไม่พบรหัสรายการธนาคารที่เชื่อมไว้');
    const bRef = doc(db, 'bank_transactions', primary.reviewBankId);
    const bSnap = await tx.get(bRef);
    if (!bSnap.exists()) throw new Error('ไม่พบรายการธนาคาร');
    const b = bSnap.data() as BankTransaction;
    if (b.reviewId !== primary.id) throw new Error('รายการธนาคารไม่ตรงกับการจอง');

    assertCanConfirmDonation(params.actor.uid, [primary], null, b);

    const matchId = genId('M');

    if (b.donationId) {
      // Merge late slip into previously confirmed unknown-donor master record (NO DOUBLE COUNT!)
      const masterRef = doc(db, 'donations', b.donationId);
      const masterSnap = await tx.get(masterRef);
      if (!masterSnap.exists()) throw new Error('ไม่พบรายการยอดหลักเดิม');
      const master = masterSnap.data() as Donation;
      if (master.status !== 'verified' || master.identity !== 'unknown' || master.amountSatang !== primary.amountSatang) {
        throw new Error('ไม่สามารถรวมรายการเข้ายอดหลักเดิมได้');
      }

      tx.set(masterRef, {
        ...master,
        name: primary.name,
        display: primary.display,
        category: primary.category,
        source: primary.source,
        consent: primary.consent,
        identity: primary.identity,
        ref: primary.ref || master.ref || b.ref,
        evidenceIds: [...(master.evidenceIds || []), ...(primary.evidenceIds || [])].slice(0, 10),
        confirmedByUid: params.actor.uid,
        confirmedByName: params.actor.username,
        version: master.version + 1,
        updatedByUid: params.actor.uid,
        updatedAt: now,
      });

      tx.set(primaryRef, {
        ...primary,
        status: 'merged',
        financeStatus: 'merged',
        mergedInto: master.id,
        reviewBankId: '',
        confirmedByUid: params.actor.uid,
        confirmedByName: params.actor.username,
        version: primary.version + 1,
        updatedByUid: params.actor.uid,
        updatedAt: now,
      });

      tx.set(bRef, {
        ...b,
        reviewId: '',
        purpose: 'project',
        version: b.version + 1,
        updatedByUid: params.actor.uid,
        updatedAt: now,
      });

      tx.set(doc(db, 'matches', matchId), {
        id: matchId,
        bankId: b.id,
        targetId: master.id,
        targetType: 'donation',
        action: 'รวมสลิปเข้ายอดไม่ทราบชื่อเดิม (ไม่นับยอดซ้ำ)',
        reviewerUid: primary.reviewerUid,
        reviewerName: primary.reviewerName,
        confirmedByUid: params.actor.uid,
        confirmedByName: params.actor.username,
        note: primary.reviewNote,
        date: today,
        createdAt: now,
      });

      mergedMasterId = master.id;
      affectedIds.push(master.id, primary.id);
    } else {
      tx.set(primaryRef, {
        ...primary,
        status: 'verified',
        financeStatus: 'reconciled',
        bankId: b.id,
        reviewBankId: '',
        confirmedByUid: params.actor.uid,
        confirmedByName: params.actor.username,
        verifiedAt: now,
        version: primary.version + 1,
        updatedByUid: params.actor.uid,
        updatedAt: now,
      });

      tx.set(bRef, {
        ...b,
        donationId: primary.id,
        reviewId: '',
        purpose: 'project',
        version: b.version + 1,
        updatedByUid: params.actor.uid,
        updatedAt: now,
      });

      tx.set(doc(db, 'matches', matchId), {
        id: matchId,
        bankId: b.id,
        targetId: primary.id,
        targetType: 'donation',
        action: primary.identity === 'unknown' ? 'ยืนยันเงินโอนไม่ทราบชื่อ' : 'ยืนยันเงินโอนบริจาค',
        reviewerUid: primary.reviewerUid,
        reviewerName: primary.reviewerName,
        confirmedByUid: params.actor.uid,
        confirmedByName: params.actor.username,
        note: primary.reviewNote,
        date: today,
        createdAt: now,
      });

      affectedIds.push(primary.id);
    }
  });

  await syncPublicReadModel(affectedIds, params.actor.uid);

  await appendAuditEvent({
    actor: params.actor,
    action: mergedMasterId ? 'confirm_merge_unknown_transfer' : 'confirm_donation',
    entityType: 'donation',
    entityId: mergedMasterId || params.donationId,
    afterSummary: mergedMasterId
      ? `รวม ${params.donationId} เข้า ${mergedMasterId} ไม่บวกซ้ำ`
      : `ยืนยันยอดสำเร็จ (${affectedIds.join(', ')})`,
  });

  return { affectedIds, mergedMasterId };
}

export async function returnReviewedDonation(params: {
  actor: StaffActor;
  donationId: string;
  reason: string;
}): Promise<void> {
  if (params.actor.role !== 'confirm') throw new Error('เฉพาะผู้มีอำนาจยืนยันยอดเท่านั้น');
  if (!params.reason.trim()) throw new Error('กรุณาระบุเหตุผลที่ส่งกลับ');

  const now = new Date().toISOString();

  await runTransaction(db, async (tx) => {
    const primaryRef = doc(db, 'donations', params.donationId);
    const primarySnap = await tx.get(primaryRef);
    if (!primarySnap.exists()) throw new Error('ไม่พบรายการ');
    const primary = primarySnap.data() as Donation;
    if (primary.status !== 'reviewed') throw new Error('รายการไม่อยู่ในคิวยืนยัน');

    let group: Donation[] = [primary];

    if (primary.reviewHandoverId) {
      const hRef = doc(db, 'handovers', primary.reviewHandoverId);
      const hSnap = await tx.get(hRef);
      if (hSnap.exists()) {
        const h = hSnap.data() as Handover;
        group = [];
        for (const id of h.donationIds) {
          const s = await tx.get(doc(db, 'donations', id));
          if (s.exists()) group.push(s.data() as Donation);
        }
        tx.set(hRef, {
          ...h,
          status: 'pending',
          version: h.version + 1,
          updatedByUid: params.actor.uid,
          updatedAt: now,
        });
      }
    }

    if (primary.reviewBankId) {
      const bRef = doc(db, 'bank_transactions', primary.reviewBankId);
      const bSnap = await tx.get(bRef);
      if (bSnap.exists()) {
        const b = bSnap.data() as BankTransaction;
        if (b.reviewId === primary.id) {
          tx.set(bRef, {
            ...b,
            reviewId: '',
            version: b.version + 1,
            updatedByUid: params.actor.uid,
            updatedAt: now,
          });
        }
      }
    }

    for (const d of group) {
      const isSyntheticBank = d.kind === 'bank';
      tx.set(doc(db, 'donations', d.id), {
        ...d,
        status: isSyntheticBank ? 'cancelled' : 'pending_review',
        financeStatus: 'pending',
        issue: params.reason.trim(),
        reviewBankId: '',
        reviewHandoverId: '',
        ...(isSyntheticBank ? { cancelledAt: now } : {}),
        version: d.version + 1,
        updatedByUid: params.actor.uid,
        updatedAt: now,
      });
    }
  });

  await appendAuditEvent({
    actor: params.actor,
    action: 'return_reviewed_donation',
    entityType: 'donation',
    entityId: params.donationId,
    reason: params.reason.trim(),
    afterSummary: 'ส่งกลับตรวจสอบและปลดรายการที่จองไว้',
  });
}

// ============================================================================
// Stage 4: DIRECTOR — Edit Any Status, Plans, Settings, Staging Seed/Reset
// ============================================================================
export async function directorCorrectDonation(params: {
  actor: StaffActor;
  donationId: string;
  name: string;
  display: string;
  amountBaht: string | number;
  date: string;
  source: string;
  collector: string;
  category: string;
  consent: ConsentLevel;
  kind: DonationKind;
  bank: string;
  reason: string;
}): Promise<{ reopened: boolean; affectedIds: string[] }> {
  if (params.actor.role !== 'director') throw new Error('เฉพาะผู้บริหารเท่านั้นที่แก้ไขรายการทุกสถานะได้');
  const amountSatang = bahtToSatang(params.amountBaht);
  if (!params.reason.trim() || !params.name.trim() || !isIsoDate(params.date) || amountSatang <= 0) {
    throw new Error('กรุณากรอกชื่อ จำนวนเงิน วันที่ และเหตุผลการแก้ไขให้ครบถ้วน');
  }

  const now = new Date().toISOString();
  let reopened = false;
  const affectedIds: string[] = [];
  const mediaIdsToRevoke: string[] = [];
  let beforeSummary = '';
  let afterSummary = '';

  // Pre-fetch bank txs referencing this donation/handover for clean unlink inside transaction
  const bankSnaps = await getDocs(query(collection(db, 'bank_transactions'), limit(1500)));
  const allBankTxs = bankSnaps.docs.map((d) => d.data() as BankTransaction);

  await runTransaction(db, async (tx) => {
    const dRef = doc(db, 'donations', params.donationId);
    const dSnap = await tx.get(dRef);
    if (!dSnap.exists()) throw new Error('ไม่พบรายการบริจาค');
    const orig = dSnap.data() as Donation;

    let nextKind = params.kind || orig.kind;
    const nextBank = nextKind === 'cash' ? '' : params.bank.trim() || 'ออมสิน';
    reopened = doesCorrectionRequireReopen(orig, {
      amountSatang,
      date: params.date,
      kind: nextKind,
      bank: nextBank,
    });

    if (reopened && nextKind === 'legacy') {
      nextKind = ['เงินสด', 'กิจกรรม'].includes(orig.channel) ? 'cash' : 'transfer';
    }
    if (reopened && nextKind === 'bank') {
      nextKind = 'transfer';
    }

    let handover: Handover | null = null;
    let group: Donation[] = [orig];
    if (orig.handoverId) {
      const hSnap = await tx.get(doc(db, 'handovers', orig.handoverId));
      if (hSnap.exists()) {
        handover = hSnap.data() as Handover;
        group = [];
        for (const id of handover.donationIds) {
          const s = await tx.get(doc(db, 'donations', id));
          if (s.exists()) group.push(s.data() as Donation);
        }
      }
    }

    // Collect sibling handovers & donations if deposit needs unlinking
    const depositBanks = handover
      ? allBankTxs.filter((b) => b.handoverIds?.includes(handover!.id))
      : [];
    const siblingHandovers: Handover[] = [];
    const siblingDonations: Donation[] = [];

    if (reopened && handover) {
      for (const dbTx of depositBanks) {
        for (const otherHid of dbTx.handoverIds || []) {
          if (otherHid !== handover.id) {
            const ohSnap = await tx.get(doc(db, 'handovers', otherHid));
            if (ohSnap.exists()) {
              const oh = ohSnap.data() as Handover;
              siblingHandovers.push(oh);
              for (const odid of oh.donationIds) {
                const odSnap = await tx.get(doc(db, 'donations', odid));
                if (odSnap.exists()) siblingDonations.push(odSnap.data() as Donation);
              }
            }
          }
        }
      }
    }

    const nameOrConsentChanged =
      orig.name !== params.name.trim() || orig.consent !== normalizeConsent(params.consent);
    if (nameOrConsentChanged || reopened) {
      for (const p of orig.photos || []) {
        if (p.publicMediaId) mediaIdsToRevoke.push(p.publicMediaId);
      }
    }

    beforeSummary = `name=${orig.name}, amount=${orig.amountSatang}, date=${orig.date}, kind=${orig.kind}, consent=${orig.consent}, status=${orig.status}`;

    const updatedPrimary: Donation = {
      ...orig,
      name: params.name.trim(),
      display: params.display.trim() || params.name.trim(),
      date: params.date,
      amountSatang,
      source: params.source.trim() || orig.source,
      collector: params.collector.trim(),
      category: params.category,
      consent: normalizeConsent(params.consent),
      kind: nextKind,
      channel: nextKind === 'cash' ? 'เงินสด' : 'โอนเงิน',
      bank: nextBank,
      photoConsent: nameOrConsentChanged ? false : orig.photoConsent,
      cardStatus: '', // Always invalidate old card on edit!
      cardRevision: (orig.cardRevision || 0) + 1,
      lastEditorUid: params.actor.uid,
      version: orig.version + 1,
      updatedByUid: params.actor.uid,
      updatedAt: now,
    };

    if (nameOrConsentChanged) {
      updatedPrimary.photos = (orig.photos || []).map(({ publicMediaId: _drop, ...rest }) => rest);
    }

    afterSummary = `name=${updatedPrimary.name}, amount=${updatedPrimary.amountSatang}, date=${updatedPrimary.date}, kind=${updatedPrimary.kind}, consent=${updatedPrimary.consent}, reopened=${reopened}`;

    if (!reopened) {
      tx.set(dRef, updatedPrimary);
      affectedIds.push(orig.id);
      return;
    }

    // Reopen: suspend verified total, unlink bank matches (NEVER mutate bank statement amount/date!)
    for (const x of group) {
      const target = x.id === orig.id ? updatedPrimary : x;
      const linkedBanks = allBankTxs.filter((b) => b.donationId === x.id || b.reviewId === x.id);
      for (const b of linkedBanks) {
        const bRef = doc(db, 'bank_transactions', b.id);
        const freshB = (await tx.get(bRef)).data() as BankTransaction | undefined;
        if (freshB) {
          tx.set(bRef, {
            ...freshB,
            donationId: freshB.donationId === x.id ? '' : freshB.donationId,
            reviewId: freshB.reviewId === x.id ? '' : freshB.reviewId,
            version: freshB.version + 1,
            updatedByUid: params.actor.uid,
            updatedAt: now,
          });
        }
      }

      tx.set(doc(db, 'donations', x.id), {
        ...target,
        status: 'pending_review',
        financeStatus: handover ? 'handover_pending' : 'pending',
        bankId: '',
        receipt: '',
        reviewerUid: '',
        reviewerName: '',
        reviewDate: '',
        reviewNote: '',
        reviewBankId: '',
        reviewHandoverId: '',
        confirmedByUid: '',
        confirmedByName: '',
        verifiedAt: '',
        cardStatus: '',
        issue: `แก้ไขโดยผู้บริหาร · ${params.reason.trim()}`,
        lastEditorUid: params.actor.uid,
        version: x.version + 1,
        updatedByUid: params.actor.uid,
        updatedAt: now,
      });
      affectedIds.push(x.id);
    }

    if (handover) {
      const newExpected = group.reduce(
        (acc, x) => acc + (x.id === orig.id ? amountSatang : x.amountSatang),
        0
      );
      const { actualSatang: _dropActual, ...handoverWithoutActual } = handover;
      tx.set(doc(db, 'handovers', handover.id), {
        ...handoverWithoutActual,
        expectedSatang: newExpected,
        receipt: '',
        checkerUid: '',
        checkerName: '',
        receivedDate: '',
        bankId: '',
        status: 'pending',
        version: handover.version + 1,
        updatedByUid: params.actor.uid,
        updatedAt: now,
      });

      // Unlink cash deposit bank tx & return sibling handovers to 'received'
      for (const dbTx of depositBanks) {
        const bRef = doc(db, 'bank_transactions', dbTx.id);
        const freshB = (await tx.get(bRef)).data() as BankTransaction | undefined;
        if (freshB) {
          tx.set(bRef, {
            ...freshB,
            handoverIds: [],
            version: freshB.version + 1,
            updatedByUid: params.actor.uid,
            updatedAt: now,
          });
        }
      }
      for (const oh of siblingHandovers) {
        tx.set(doc(db, 'handovers', oh.id), {
          ...oh,
          status: 'received',
          bankId: '',
          version: oh.version + 1,
          updatedByUid: params.actor.uid,
          updatedAt: now,
        });
      }
      for (const od of siblingDonations) {
        tx.set(doc(db, 'donations', od.id), {
          ...od,
          bankId: '',
          financeStatus: 'received',
          version: od.version + 1,
          updatedByUid: params.actor.uid,
          updatedAt: now,
        });
      }
    }
  });

  // Clean up revoked public photos
  for (const mid of mediaIdsToRevoke) {
    await deletePublicMediaAsset(mid);
  }

  await syncPublicReadModel(affectedIds, params.actor.uid);

  await appendAuditEvent({
    actor: params.actor,
    action: reopened ? 'director_correct_and_reopen' : 'director_correct_metadata',
    entityType: 'donation',
    entityId: params.donationId,
    beforeSummary,
    afterSummary,
    reason: params.reason.trim(),
  });

  return { reopened, affectedIds };
}

export async function saveAppSettings(params: {
  actor: StaffActor;
  targetBaht: number;
  showTarget: boolean;
  environment?: 'staging' | 'production';
}): Promise<AppSettings> {
  if (params.actor.role !== 'director') throw new Error('เฉพาะผู้บริหารเท่านั้น');
  const targetSatang = bahtToSatang(params.targetBaht);
  if (targetSatang <= 0) throw new Error('เป้าหมายต้องมากกว่า 0');
  const current = await getAppSettings();
  const next: AppSettings = {
    targetSatang,
    showTarget: params.showTarget,
    environment: params.environment || current.environment,
    eventDate: current.eventDate || CAMPAIGN_EVENT_DATE,
    updatedByUid: params.actor.uid,
    updatedAt: new Date().toISOString(),
  };
  await setDoc(doc(db, 'settings', 'app'), next);
  await syncPublicReadModel([], params.actor.uid);
  await appendAuditEvent({
    actor: params.actor,
    action: 'update_settings',
    entityType: 'settings',
    entityId: 'app',
    afterSummary: `targetSatang=${next.targetSatang}, showTarget=${next.showTarget}, env=${next.environment}`,
  });
  return next;
}

export async function saveDirectorPlan(params: {
  actor: StaffActor;
  id?: string;
  dimension: 'main' | 'fund' | 'donor';
  name: string;
  start: string;
  end: string;
  goalBaht: number | string;
  milestones: PlanMilestone[];
  note: string;
  existingPlans: Plan[];
}): Promise<Plan> {
  if (params.actor.role !== 'director') throw new Error('เฉพาะผู้บริหารเท่านั้น');
  const goalSatang = bahtToSatang(params.goalBaht);
  const validMilestones = validatePlanInput(params.start, params.end, goalSatang, params.milestones);
  const name = params.dimension === 'main' ? 'ภาพรวมโครงการ' : params.name.trim();
  if (!name) throw new Error('กรุณาระบุชื่อแผนหรือกลุ่ม');

  if (
    params.dimension !== 'main' &&
    params.existingPlans.some(
      (p) => p.dimension === params.dimension && p.id !== params.id && p.name === name
    )
  ) {
    throw new Error('ชื่อกลุ่มซ้ำในมิตินี้');
  }

  const id = params.dimension === 'main' ? 'main' : params.id || genId('PLN');
  const plan: Plan = {
    id,
    dimension: params.dimension,
    name,
    start: params.start,
    end: params.end,
    goalSatang,
    milestones: validMilestones,
    note: params.note.trim(),
    updatedByUid: params.actor.uid,
    updatedAt: new Date().toISOString(),
  };

  await setDoc(doc(db, 'plans', id), plan);
  await appendAuditEvent({
    actor: params.actor,
    action: 'save_plan',
    entityType: 'plan',
    entityId: id,
    afterSummary: `${plan.dimension} · ${plan.name} · goal=${plan.goalSatang}`,
  });
  return plan;
}

export async function deleteDirectorPlan(params: {
  actor: StaffActor;
  planId: string;
  assignments: PlanAssignment[];
}): Promise<void> {
  if (params.actor.role !== 'director') throw new Error('เฉพาะผู้บริหารเท่านั้น');
  if (params.planId === 'main') throw new Error('ไม่สามารถลบแผนหลักได้');

  const batch = writeBatch(db);
  batch.delete(doc(db, 'plans', params.planId));
  for (const a of params.assignments) {
    if (a.planId === params.planId) {
      batch.delete(doc(db, 'plan_assignments', a.id));
    }
  }
  await batch.commit();

  await appendAuditEvent({
    actor: params.actor,
    action: 'delete_plan',
    entityType: 'plan',
    entityId: params.planId,
    afterSummary: 'ลบกลุ่มแผนและปลดการจัดกลุ่ม (คงยอดบริจาคเดิมครบถ้วน)',
  });
}

export async function savePlanAssignmentsBatch(params: {
  actor: StaffActor;
  dimension: 'fund' | 'donor';
  mapping: Record<string, string>; // donationId -> planId ('' to unassign)
}): Promise<void> {
  if (params.actor.role !== 'director') throw new Error('เฉพาะผู้บริหารเท่านั้น');
  const now = new Date().toISOString();
  const batch = writeBatch(db);

  for (const [donationId, planId] of Object.entries(params.mapping)) {
    const assignmentId = `${donationId}_${params.dimension}`;
    const ref = doc(db, 'plan_assignments', assignmentId);
    if (!planId) {
      batch.delete(ref);
    } else {
      const item: PlanAssignment = {
        id: assignmentId,
        donationId,
        dimension: params.dimension,
        planId,
        updatedByUid: params.actor.uid,
        updatedAt: now,
      };
      batch.set(ref, item);
    }
  }

  await batch.commit();
  await appendAuditEvent({
    actor: params.actor,
    action: 'update_plan_assignments',
    entityType: 'plan_assignment',
    entityId: params.dimension,
    afterSummary: `อัปเดตการจัดกลุ่มมิติ ${params.dimension} (${Object.keys(params.mapping).length} รายการ)`,
  });
}

// ============================================================================
// Stage 5: PR — Thank-You Cards, Donor Photos & Public Media Slots
// ============================================================================
export async function updateDonorPhotoConsent(params: {
  actor: StaffActor;
  donationId: string;
  photoConsent: boolean;
}): Promise<void> {
  if (!['pr', 'director'].includes(params.actor.role)) {
    throw new Error('ไม่มีสิทธิ์จัดการความยินยอมรูปภาพ');
  }
  const now = new Date().toISOString();
  const mediaToDelete: string[] = [];

  await runTransaction(db, async (tx) => {
    const ref = doc(db, 'donations', params.donationId);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('ไม่พบรายการบริจาค');
    const d = snap.data() as Donation;
    if (params.photoConsent && !['all', 'name'].includes(d.consent)) {
      throw new Error('ไม่สามารถเปิดสิทธิ์ภาพได้เมื่อผู้บริจาคไม่ยินยอมเปิดเผยชื่อ');
    }

    const updatedPhotos = (d.photos || []).map((p) => {
      if (!params.photoConsent && p.publicMediaId) {
        mediaToDelete.push(p.publicMediaId);
        const { publicMediaId: _drop, ...rest } = p;
        return rest;
      }
      return p;
    });

    tx.set(ref, {
      ...d,
      photoConsent: params.photoConsent,
      cardStatus: d.cardStatus ? 'draft' : '',
      photos: updatedPhotos,
      version: d.version + 1,
      updatedByUid: params.actor.uid,
      updatedAt: now,
    });
  });

  // Immediately delete public photo files & clear cache on revocation!
  for (const mid of mediaToDelete) {
    await deletePublicMediaAsset(mid);
  }

  await syncPublicReadModel([params.donationId], params.actor.uid);
  await appendAuditEvent({
    actor: params.actor,
    action: params.photoConsent ? 'grant_photo_consent' : 'revoke_photo_consent',
    entityType: 'donation',
    entityId: params.donationId,
    afterSummary: `photoConsent=${params.photoConsent}`,
  });
}

export async function uploadPrDonorPhotos(params: {
  actor: StaffActor;
  donationId: string;
  files: File[];
}): Promise<void> {
  if (params.actor.role !== 'pr') throw new Error('เฉพาะทีมประชาสัมพันธ์เท่านั้น');
  const snap = await getDoc(doc(db, 'donations', params.donationId));
  if (!snap.exists()) throw new Error('ไม่พบรายการ');
  const d = snap.data() as Donation;
  if (!d.photoConsent || !['all', 'name'].includes(d.consent)) {
    throw new Error('กรุณายืนยันสิทธิ์การใช้ภาพผู้บริจาคก่อนอัปโหลด');
  }

  const slice = params.files.slice(0, 3);
  if (!slice.length) return;

  const newPhotos = [];
  for (const file of slice) {
    const pid = genId('PH');
    const att = await uploadPrivateAttachment({
      id: pid,
      ownerId: d.id,
      type: 'donor_photo',
      file,
      uploadedByUid: params.actor.uid,
    });
    newPhotos.push({
      id: pid,
      privateAttachmentId: att.id,
      name: att.fileName,
      use: true,
    });
  }

  // Delete previously published public photos until re-approved
  for (const old of d.photos || []) {
    if (old.publicMediaId) await deletePublicMediaAsset(old.publicMediaId);
  }

  await setDoc(doc(db, 'donations', d.id), {
    ...d,
    photos: newPhotos,
    cardStatus: 'draft',
    version: d.version + 1,
    updatedByUid: params.actor.uid,
    updatedAt: new Date().toISOString(),
  });

  await syncPublicReadModel([d.id], params.actor.uid);
  await appendAuditEvent({
    actor: params.actor,
    action: 'pr_upload_donor_photos',
    entityType: 'donation',
    entityId: d.id,
    afterSummary: `อัปโหลดภาพผู้บริจาค ${newPhotos.length} ภาพ (สถานะการ์ด draft)`,
  });
}

export async function clearPrDonorPhotos(params: {
  actor: StaffActor;
  donationId: string;
}): Promise<void> {
  if (params.actor.role !== 'pr') throw new Error('เฉพาะทีมประชาสัมพันธ์เท่านั้น');
  const snap = await getDoc(doc(db, 'donations', params.donationId));
  if (!snap.exists()) return;
  const d = snap.data() as Donation;

  for (const p of d.photos || []) {
    if (p.publicMediaId) await deletePublicMediaAsset(p.publicMediaId);
  }

  await setDoc(doc(db, 'donations', d.id), {
    ...d,
    photos: [],
    cardStatus: d.cardStatus ? 'draft' : '',
    version: d.version + 1,
    updatedByUid: params.actor.uid,
    updatedAt: new Date().toISOString(),
  });

  await syncPublicReadModel([d.id], params.actor.uid);
  await appendAuditEvent({
    actor: params.actor,
    action: 'pr_clear_donor_photos',
    entityType: 'donation',
    entityId: d.id,
  });
}

export async function transitionPrCardStatus(params: {
  actor: StaffActor;
  donationId: string;
  nextStatus: CardStatus;
}): Promise<void> {
  if (params.actor.role !== 'pr') throw new Error('เฉพาะทีมประชาสัมพันธ์เท่านั้น');
  const snap = await getDoc(doc(db, 'donations', params.donationId));
  if (!snap.exists()) throw new Error('ไม่พบรายการ');
  const d = snap.data() as Donation;

  if (d.status !== 'verified' || !['all', 'name'].includes(d.consent)) {
    throw new Error('รายการนี้ยังไม่ยืนยันหรือไม่ได้รับอนุญาตให้เผยแพร่');
  }

  let updatedPhotos = d.photos || [];
  // Publish donor photos to public_media ONLY when approved or posted AND photoConsent is true!
  if ((params.nextStatus === 'approved' || params.nextStatus === 'posted') && d.photoConsent) {
    const published = [];
    for (const p of updatedPhotos) {
      if (p.use) {
        const pubId = p.publicMediaId || `PUBPH-${p.id}`;
        await publishPrivatePhotoToPublic({
          privateAttachmentId: p.privateAttachmentId,
          publicMediaId: pubId,
          ownerId: d.id,
          updatedByUid: params.actor.uid,
        });
        published.push({ ...p, publicMediaId: pubId });
      } else {
        published.push(p);
      }
    }
    updatedPhotos = published;
  }

  await setDoc(doc(db, 'donations', d.id), {
    ...d,
    photos: updatedPhotos,
    cardStatus: params.nextStatus,
    cardRevision: (d.cardRevision || 0) + 1,
    version: d.version + 1,
    updatedByUid: params.actor.uid,
    updatedAt: new Date().toISOString(),
  });

  await syncPublicReadModel([d.id], params.actor.uid);
  await appendAuditEvent({
    actor: params.actor,
    action: `pr_card_${params.nextStatus || 'reset'}`,
    entityType: 'card',
    entityId: d.id,
    afterSummary: `cardStatus=${params.nextStatus}`,
  });
}

export async function uploadPrPublicSlotImage(params: {
  actor: StaffActor;
  slot: Exclude<MediaSlot, 'donor_photo'>;
  file: File;
  verifiedFinance?: boolean;
}): Promise<PublicMedia> {
  if (!['pr', 'director'].includes(params.actor.role)) {
    throw new Error('เฉพาะทีมประชาสัมพันธ์หรือผู้บริหารเท่านั้น');
  }
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(params.file.type) || params.file.size > 10 * 1024 * 1024) {
    throw new Error('รองรับไฟล์ภาพ JPG, PNG หรือ WebP ขนาดไม่เกิน 10 MB');
  }
  const preservePng = params.slot === 'logo' || params.slot === 'skyline' || params.slot === 'donation_qr' || params.slot === 'public_qr';
  const { blob, mimeType } = await resizeImageIfNeeded(params.file, 1800, preservePng);
  const mediaId = `slot-${params.slot}`;
  const meta = await uploadPublicMediaAsset({
    id: mediaId,
    slot: params.slot,
    blob,
    fileName: params.file.name,
    mimeType,
    updatedByUid: params.actor.uid,
    verifiedFinance: params.verifiedFinance,
  });

  await appendAuditEvent({
    actor: params.actor,
    action: 'upload_public_media',
    entityType: 'public_media',
    entityId: mediaId,
    afterSummary: `${params.slot}: ${params.file.name}`,
  });

  return meta;
}

export async function deletePrPublicSlotImage(params: {
  actor: StaffActor;
  slot: Exclude<MediaSlot, 'donor_photo'>;
}): Promise<void> {
  if (!['pr', 'director'].includes(params.actor.role)) {
    throw new Error('เฉพาะทีมประชาสัมพันธ์หรือผู้บริหารเท่านั้น');
  }
  const mediaId = `slot-${params.slot}`;
  await deletePublicMediaAsset(mediaId);
  await appendAuditEvent({
    actor: params.actor,
    action: 'delete_public_media',
    entityType: 'public_media',
    entityId: mediaId,
  });
}

// ============================================================================
// Staging Synthetic Seed & Clear (Never for real donations in production!)
// ============================================================================
export async function seedStagingSyntheticData(actor: StaffActor): Promise<{
  createdDonations: number;
  createdBankTx: number;
}> {
  if (actor.role !== 'director') throw new Error('เฉพาะผู้บริหารเท่านั้น');
  const settings = await getAppSettings();
  if (settings.environment === 'production') {
    throw new Error('ไม่อนุญาตให้สร้างข้อมูลทดสอบสังเคราะห์ในโหมด Production');
  }

  const now = new Date().toISOString();
  const sampleDonations: Donation[] = [
    {
      id: 'SYN-D001',
      date: '2026-12-05',
      name: 'ผู้มีจิตศรัทธา ครอบครัวสมมติ 1',
      display: 'ครอบครัวสมมติ 1',
      amountSatang: 100_000_000, // 1,000,000.00
      category: 'บุคคลและครอบครัว',
      kind: 'transfer',
      source: 'รับมอบที่โรงพยาบาล',
      channel: 'โอนเงิน',
      collector: '',
      collectorUid: '',
      bank: 'ออมสิน',
      ref: 'SYN-REF-001',
      identity: 'known',
      consent: 'all',
      consentNote: 'ข้อมูลสังเคราะห์ Staging',
      photoConsent: false,
      status: 'verified',
      financeStatus: 'reconciled',
      bankId: 'SYN-B001',
      handoverId: '',
      mergedInto: '',
      receipt: '',
      note: 'รายการทดสอบ consent=all',
      issue: '',
      createdByUid: 'SYN-INTAKE',
      createdByName: 'ทดสอบ-รับบริจาค',
      lastEditorUid: '',
      reviewerUid: 'SYN-REVIEW',
      reviewerName: 'ทดสอบ-ตรวจยอด',
      reviewDate: '2026-12-05',
      reviewNote: 'ตรวจตรง Statement สังเคราะห์',
      reviewBankId: '',
      reviewHandoverId: '',
      confirmedByUid: 'SYN-CONFIRM',
      confirmedByName: 'ทดสอบ-ยืนยัน',
      verifiedAt: '2026-12-05T10:00:00.000Z',
      cancelledAt: '',
      cardStatus: 'posted',
      cardRevision: 1,
      photos: [],
      evidenceIds: [],
      version: 1,
      createdAt: '2026-12-05T08:00:00.000Z',
      updatedAt: now,
    },
    {
      id: 'SYN-D002',
      date: '2026-12-10',
      name: 'พระครูสมมติ เมตตาธรรม',
      display: 'พระครูสมมติ เมตตาธรรม (วัดตัวอย่าง)',
      amountSatang: 50_000_000, // 500,000.00
      category: 'วัดและเครือข่ายศรัทธา',
      kind: 'transfer',
      source: 'วัดและเครือข่ายศรัทธา',
      channel: 'โอนเงิน',
      collector: '',
      collectorUid: '',
      bank: 'ออมสิน',
      ref: 'SYN-REF-002',
      identity: 'known',
      consent: 'all',
      consentNote: 'ทดสอบคำนำหน้าสมณศักดิ์ ขอกราบขอบพระคุณ',
      photoConsent: false,
      status: 'verified',
      financeStatus: 'reconciled',
      bankId: 'SYN-B002',
      handoverId: '',
      mergedInto: '',
      receipt: '',
      note: 'ทดสอบการ์ดสมณศักดิ์',
      issue: '',
      createdByUid: 'SYN-INTAKE',
      createdByName: 'ทดสอบ-รับบริจาค',
      lastEditorUid: '',
      reviewerUid: 'SYN-REVIEW',
      reviewerName: 'ทดสอบ-ตรวจยอด',
      reviewDate: '2026-12-10',
      reviewNote: 'ตรวจตรงสมุดบัญชี',
      reviewBankId: '',
      reviewHandoverId: '',
      confirmedByUid: 'SYN-CONFIRM',
      confirmedByName: 'ทดสอบ-ยืนยัน',
      verifiedAt: '2026-12-10T10:00:00.000Z',
      cancelledAt: '',
      cardStatus: 'approved',
      cardRevision: 1,
      photos: [],
      evidenceIds: [],
      version: 1,
      createdAt: '2026-12-10T08:00:00.000Z',
      updatedAt: now,
    },
    {
      id: 'SYN-D003',
      date: '2026-12-15',
      name: 'ห้างหุ้นส่วนตัวอย่าง แม่วางพาณิชย์ จำกัด',
      display: 'หจก.ตัวอย่าง แม่วางพาณิชย์',
      amountSatang: 25_000_000, // 250,000.00
      category: 'ภาคธุรกิจ',
      kind: 'transfer',
      source: 'เข้าพบผู้บริจาค',
      channel: 'โอนเงิน',
      collector: '',
      collectorUid: '',
      bank: 'ออมสิน',
      ref: 'SYN-REF-003',
      identity: 'known',
      consent: 'name',
      consentNote: 'แสดงชื่อเท่านั้น ไม่เปิดเผยยอด',
      photoConsent: false,
      status: 'verified',
      financeStatus: 'reconciled',
      bankId: 'SYN-B003',
      handoverId: '',
      mergedInto: '',
      receipt: '',
      note: 'ทดสอบ consent=name',
      issue: '',
      createdByUid: 'SYN-INTAKE',
      createdByName: 'ทดสอบ-รับบริจาค',
      lastEditorUid: '',
      reviewerUid: 'SYN-REVIEW',
      reviewerName: 'ทดสอบ-ตรวจยอด',
      reviewDate: '2026-12-15',
      reviewNote: 'ตรวจแล้ว',
      reviewBankId: '',
      reviewHandoverId: '',
      confirmedByUid: 'SYN-CONFIRM',
      confirmedByName: 'ทดสอบ-ยืนยัน',
      verifiedAt: '2026-12-15T10:00:00.000Z',
      cancelledAt: '',
      cardStatus: 'draft',
      cardRevision: 1,
      photos: [],
      evidenceIds: [],
      version: 1,
      createdAt: '2026-12-15T08:00:00.000Z',
      updatedAt: now,
    },
    {
      id: 'SYN-D004',
      date: '2026-12-18',
      name: 'ผู้บริจาคไม่ประสงค์ออกนาม (สมมติ)',
      display: '',
      amountSatang: 10_000_000, // 100,000.00
      category: 'ชุมชนและหน่วยงาน',
      kind: 'cash',
      source: 'ชุมชน / หน่วยงาน',
      channel: 'เงินสด',
      collector: 'ทดสอบ-รับบริจาค',
      collectorUid: 'SYN-INTAKE',
      bank: '',
      ref: '',
      identity: 'anonymous',
      consent: 'anon',
      consentNote: 'ทดสอบ consent=anon',
      photoConsent: false,
      status: 'verified',
      financeStatus: 'received',
      bankId: '',
      handoverId: '',
      mergedInto: '',
      receipt: 'RC-SYN-004',
      note: '',
      issue: '',
      createdByUid: 'SYN-INTAKE',
      createdByName: 'ทดสอบ-รับบริจาค',
      lastEditorUid: '',
      reviewerUid: 'SYN-REVIEW',
      reviewerName: 'ทดสอบ-ตรวจยอด',
      reviewDate: '2026-12-18',
      reviewNote: 'ตรวจนับครบ',
      reviewBankId: '',
      reviewHandoverId: '',
      confirmedByUid: 'SYN-CONFIRM',
      confirmedByName: 'ทดสอบ-ยืนยัน',
      verifiedAt: '2026-12-18T10:00:00.000Z',
      cancelledAt: '',
      cardStatus: '',
      cardRevision: 0,
      photos: [],
      evidenceIds: [],
      version: 1,
      createdAt: '2026-12-18T08:00:00.000Z',
      updatedAt: now,
    },
    {
      id: 'SYN-D005',
      date: '2026-12-20',
      name: 'ผู้บริจาคไม่เผยแพร่ (สมมติ)',
      display: '',
      amountSatang: 600_000, // 6,000.00
      category: 'ออนไลน์',
      kind: 'bank',
      source: 'Statement',
      channel: 'โอนเงิน',
      collector: '',
      collectorUid: '',
      bank: 'ออมสิน',
      ref: 'SYN-REF-005',
      identity: 'unknown',
      consent: 'none',
      consentNote: 'ทดสอบยอดไม่ทราบผู้โอน (consent=none)',
      photoConsent: false,
      status: 'verified',
      financeStatus: 'reconciled',
      bankId: 'SYN-B005',
      handoverId: '',
      mergedInto: '',
      receipt: '',
      note: 'พร้อมทดสอบจับคู่สลิปตามมาภายหลัง 6,000 บาท',
      issue: '',
      createdByUid: 'SYN-REVIEW',
      createdByName: 'ทดสอบ-ตรวจยอด',
      lastEditorUid: '',
      reviewerUid: 'SYN-REVIEW2',
      reviewerName: 'ทดสอบ-ตรวจยอด 2',
      reviewDate: '2026-12-20',
      reviewNote: 'ยืนยันยอดเงินเข้าโครงการไม่ทราบชื่อ',
      reviewBankId: '',
      reviewHandoverId: '',
      confirmedByUid: 'SYN-CONFIRM',
      confirmedByName: 'ทดสอบ-ยืนยัน',
      verifiedAt: '2026-12-20T10:00:00.000Z',
      cancelledAt: '',
      cardStatus: '',
      cardRevision: 0,
      photos: [],
      evidenceIds: [],
      version: 1,
      createdAt: '2026-12-20T08:00:00.000Z',
      updatedAt: now,
    },
    {
      id: 'SYN-D006',
      date: '2026-12-22',
      name: 'น้องมะลิ (สัตว์เลี้ยง) และเจ้าของสมมติ',
      display: 'น้องมะลิ (สัตว์เลี้ยง)',
      amountSatang: 36_040, // 360.40 — ทดสอบทศนิยม 2 ตำแหน่ง!
      category: 'กิจกรรม',
      kind: 'transfer',
      source: 'LINE / Facebook',
      channel: 'โอนเงิน',
      collector: '',
      collectorUid: '',
      bank: 'ออมสิน',
      ref: 'SYN-REF-006',
      identity: 'known',
      consent: 'all',
      consentNote: 'ทดสอบยอดทศนิยม 2 ตำแหน่ง',
      photoConsent: false,
      status: 'verified',
      financeStatus: 'reconciled',
      bankId: 'SYN-B006',
      handoverId: '',
      mergedInto: '',
      receipt: '',
      note: '',
      issue: '',
      createdByUid: 'SYN-INTAKE',
      createdByName: 'ทดสอบ-รับบริจาค',
      lastEditorUid: '',
      reviewerUid: 'SYN-REVIEW',
      reviewerName: 'ทดสอบ-ตรวจยอด',
      reviewDate: '2026-12-22',
      reviewNote: 'ตรวจแล้ว',
      reviewBankId: '',
      reviewHandoverId: '',
      confirmedByUid: 'SYN-CONFIRM',
      confirmedByName: 'ทดสอบ-ยืนยัน',
      verifiedAt: '2026-12-22T10:00:00.000Z',
      cancelledAt: '',
      cardStatus: '',
      cardRevision: 0,
      photos: [],
      evidenceIds: [],
      version: 1,
      createdAt: '2026-12-22T08:00:00.000Z',
      updatedAt: now,
    },
    {
      id: 'SYN-D007',
      date: '2026-12-28',
      name: 'ผู้แจ้งโอนรอตรวจ (สมมติ 6,000 บาท)',
      display: 'ครอบครัวสมมติ รอรวมสลิป',
      amountSatang: 600_000, // 6,000.00 — สามารถจับคู่รวมกับ SYN-B005 ได้!
      category: 'บุคคลและครอบครัว',
      kind: 'transfer',
      source: 'LINE / Facebook',
      channel: 'โอนเงิน',
      collector: '',
      collectorUid: '',
      bank: 'ออมสิน',
      ref: 'SYN-SLIP-007',
      identity: 'known',
      consent: 'all',
      consentNote: '',
      photoConsent: false,
      status: 'pending_review',
      financeStatus: 'pending',
      bankId: '',
      handoverId: '',
      mergedInto: '',
      receipt: '',
      note: 'สลิปตามมาภายหลังสำหรับยอด 6,000 บาท (SYN-B005)',
      issue: '',
      createdByUid: 'SYN-INTAKE',
      createdByName: 'ทดสอบ-รับบริจาค',
      lastEditorUid: '',
      reviewerUid: '',
      reviewerName: '',
      reviewDate: '',
      reviewNote: '',
      reviewBankId: '',
      reviewHandoverId: '',
      confirmedByUid: '',
      confirmedByName: '',
      verifiedAt: '',
      cancelledAt: '',
      cardStatus: '',
      cardRevision: 0,
      photos: [],
      evidenceIds: [],
      version: 1,
      createdAt: '2026-12-28T08:00:00.000Z',
      updatedAt: now,
    },
    {
      id: 'SYN-D008',
      date: '2026-12-29',
      name: 'ผู้บริจาคเงินสด A (สมมติ 600 บาท)',
      display: 'ผู้บริจาคเงินสด A',
      amountSatang: 60_000, // 600.00
      category: 'บุคคลและครอบครัว',
      kind: 'cash',
      source: 'รับมอบที่โรงพยาบาล',
      channel: 'เงินสด',
      collector: 'ทดสอบ-รับบริจาค',
      collectorUid: 'SYN-INTAKE',
      bank: '',
      ref: '',
      identity: 'known',
      consent: 'all',
      consentNote: '',
      photoConsent: false,
      status: 'pending_review',
      financeStatus: 'pending',
      bankId: '',
      handoverId: '',
      mergedInto: '',
      receipt: '',
      note: 'จับชุดกับ SYN-D009 (400 บาท) เพื่อทดสอบ 600+400=1,000',
      issue: '',
      createdByUid: 'SYN-INTAKE',
      createdByName: 'ทดสอบ-รับบริจาค',
      lastEditorUid: '',
      reviewerUid: '',
      reviewerName: '',
      reviewDate: '',
      reviewNote: '',
      reviewBankId: '',
      reviewHandoverId: '',
      confirmedByUid: '',
      confirmedByName: '',
      verifiedAt: '',
      cancelledAt: '',
      cardStatus: '',
      cardRevision: 0,
      photos: [],
      evidenceIds: [],
      version: 1,
      createdAt: '2026-12-29T08:00:00.000Z',
      updatedAt: now,
    },
    {
      id: 'SYN-D009',
      date: '2026-12-29',
      name: 'ผู้บริจาคเงินสด B (สมมติ 400 บาท)',
      display: 'ผู้บริจาคเงินสด B',
      amountSatang: 40_000, // 400.00
      category: 'บุคคลและครอบครัว',
      kind: 'cash',
      source: 'รับมอบที่โรงพยาบาล',
      channel: 'เงินสด',
      collector: 'ทดสอบ-รับบริจาค',
      collectorUid: 'SYN-INTAKE',
      bank: '',
      ref: '',
      identity: 'known',
      consent: 'all',
      consentNote: '',
      photoConsent: false,
      status: 'pending_review',
      financeStatus: 'pending',
      bankId: '',
      handoverId: '',
      mergedInto: '',
      receipt: '',
      note: 'จับชุดกับ SYN-D008 (600 บาท) เพื่อทดสอบ 600+400=1,000',
      issue: '',
      createdByUid: 'SYN-INTAKE',
      createdByName: 'ทดสอบ-รับบริจาค',
      lastEditorUid: '',
      reviewerUid: '',
      reviewerName: '',
      reviewDate: '',
      reviewNote: '',
      reviewBankId: '',
      reviewHandoverId: '',
      confirmedByUid: '',
      confirmedByName: '',
      verifiedAt: '',
      cancelledAt: '',
      cardStatus: '',
      cardRevision: 0,
      photos: [],
      evidenceIds: [],
      version: 1,
      createdAt: '2026-12-29T08:01:00.000Z',
      updatedAt: now,
    },
  ];

  const sampleBankTx: BankTransaction[] = [
    {
      id: 'SYN-B005',
      bank: 'ออมสิน',
      date: '2026-12-20',
      amountSatang: 600_000,
      ref: 'SYN-REF-005',
      dedupKey: 'ออมสิน|syn-ref-005',
      type: 'incoming',
      purpose: 'project',
      importId: '',
      createdByUid: 'SYN-BANK',
      createdByName: 'ทดสอบ-นำเข้าบัญชี',
      donationId: 'SYN-D005',
      reviewId: '',
      handoverIds: [],
      note: 'เงินเข้าไม่ทราบชื่อ 6,000 บาท (พร้อมทดสอบรวมสลิป SYN-D007)',
      version: 1,
      createdAt: '2026-12-20T07:00:00.000Z',
      updatedAt: now,
    },
    {
      id: 'SYN-B010',
      bank: 'ออมสิน',
      date: '2026-12-30',
      amountSatang: 2_000_000,
      ref: 'SYN-REF-010',
      dedupKey: 'ออมสิน|syn-ref-010',
      type: 'incoming',
      purpose: 'unknown',
      importId: '',
      createdByUid: 'SYN-BANK',
      createdByName: 'ทดสอบ-นำเข้าบัญชี',
      donationId: '',
      reviewId: '',
      handoverIds: [],
      note: 'เงินโอนเข้ารอตรวจสอบ 20,000 บาท',
      version: 1,
      createdAt: '2026-12-30T07:00:00.000Z',
      updatedAt: now,
    },
  ];

  const samplePlans: Plan[] = [
    {
      id: 'main',
      dimension: 'main',
      name: 'ภาพรวมโครงการ',
      start: CAMPAIGN_START_DATE,
      end: CAMPAIGN_EVENT_DATE,
      goalSatang: DEFAULT_TARGET_SATANG,
      milestones: [
        { date: '2026-12-31', cumulativeGoalSatang: 250_000_000 },
        { date: '2027-01-31', cumulativeGoalSatang: 550_000_000 },
        { date: '2027-02-28', cumulativeGoalSatang: 850_000_000 },
      ],
      note: 'แผนระดมทุนหลัก ครบ 3 รอบ 36 ปี โรงพยาบาลแม่วาง',
      updatedByUid: actor.uid,
      updatedAt: now,
    },
    {
      id: 'SYN-FUND-A',
      dimension: 'fund',
      name: 'กองผ้าป่าสายวัดและศรัทธา (ตัวอย่าง)',
      start: CAMPAIGN_START_DATE,
      end: CAMPAIGN_EVENT_DATE,
      goalSatang: 300_000_000,
      milestones: [],
      note: 'ผู้ประสานงาน: ทีมสายบุญตัวอย่าง',
      updatedByUid: actor.uid,
      updatedAt: now,
    },
    {
      id: 'SYN-DONOR-B',
      dimension: 'donor',
      name: 'กลุ่มผู้สนับสนุนหลักในอำเภอ (ตัวอย่าง)',
      start: CAMPAIGN_START_DATE,
      end: CAMPAIGN_EVENT_DATE,
      goalSatang: 400_000_000,
      milestones: [],
      note: 'ผู้ประสานงาน: ทีมชุมชนตัวอย่าง',
      updatedByUid: actor.uid,
      updatedAt: now,
    },
  ];

  const batch = writeBatch(db);
  for (const d of sampleDonations) {
    batch.set(doc(db, 'donations', d.id), d);
  }
  for (const b of sampleBankTx) {
    batch.set(doc(db, 'bank_transactions', b.id), b);
  }
  for (const p of samplePlans) {
    batch.set(doc(db, 'plans', p.id), p);
  }
  batch.set(doc(db, 'plan_assignments', 'SYN-D001_fund'), {
    id: 'SYN-D001_fund',
    donationId: 'SYN-D001',
    dimension: 'fund',
    planId: 'SYN-FUND-A',
    updatedByUid: actor.uid,
    updatedAt: now,
  });
  batch.set(doc(db, 'plan_assignments', 'SYN-D001_donor'), {
    id: 'SYN-D001_donor',
    donationId: 'SYN-D001',
    dimension: 'donor',
    planId: 'SYN-DONOR-B',
    updatedByUid: actor.uid,
    updatedAt: now,
  });
  batch.set(doc(db, 'settings', 'app'), {
    targetSatang: DEFAULT_TARGET_SATANG,
    showTarget: true,
    environment: 'staging',
    eventDate: CAMPAIGN_EVENT_DATE,
    updatedByUid: actor.uid,
    updatedAt: now,
  });

  await batch.commit();
  await syncPublicReadModel(undefined, actor.uid);

  await appendAuditEvent({
    actor,
    action: 'seed_staging_synthetic_data',
    entityType: 'system',
    entityId: 'staging-seed',
    afterSummary: `สร้างข้อมูลสังเคราะห์ ${sampleDonations.length} รายการบริจาค และ ${sampleBankTx.length} รายการธนาคาร`,
  });

  return { createdDonations: sampleDonations.length, createdBankTx: sampleBankTx.length };
}

export async function clearStagingSyntheticData(actor: StaffActor): Promise<void> {
  if (actor.role !== 'director') throw new Error('เฉพาะผู้บริหารเท่านั้น');
  const settings = await getAppSettings();
  if (settings.environment === 'production') {
    throw new Error('ไม่อนุญาตให้ล้างข้อมูลในโหมด Production');
  }

  const colNames = [
    'donations',
    'public_donors',
    'handovers',
    'bank_transactions',
    'statement_imports',
    'matches',
    'plans',
    'plan_assignments',
  ];

  for (const name of colNames) {
    const snap = await getDocs(query(collection(db, name), limit(500)));
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    if (!snap.empty) await batch.commit();
  }

  await syncPublicReadModel(undefined, actor.uid);
  await appendAuditEvent({
    actor,
    action: 'clear_staging_data',
    entityType: 'system',
    entityId: 'staging-clear',
    afterSummary: 'ล้างข้อมูลทดสอบสังเคราะห์ทั้งหมดเรียบร้อย (คงบัญชีผู้ใช้และ Audit Log เดิมไว้)',
  });
}
