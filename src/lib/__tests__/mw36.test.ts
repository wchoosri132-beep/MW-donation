import { describe, expect, it } from 'vitest';
import {
  assertCanConfirmDonation,
  assertCanReviewDonation,
  bahtToSatang,
  buildPublicDonorRecord,
  computePlanSeries,
  computePlanTargetAt,
  computePublicSummary,
  doesCorrectionRequireReopen,
  escapeCsvCell,
  filterAndSortPublicDonors,
  filterDonationsForPlan,
  formatSatang,
  isMonkHonorific,
  normalizeConsent,
  previewBankStatementCsv,
  sumActualUpTo,
  validatePlanInput,
  validateRosterImport,
} from '../domain';
import { buildPostCaption } from '../cardRenderer';
import type {
  AppSettings,
  BankTransaction,
  Donation,
  Handover,
  Plan,
  PlanAssignment,
  StaffUser,
} from '../../types';

function makeDonation(overrides: Partial<Donation> = {}): Donation {
  return {
    id: 'DON-001',
    date: '2026-12-10',
    name: 'คุณสมชาย ตัวอย่าง',
    display: 'คุณสมชาย ตัวอย่าง',
    amountSatang: 100_000, // 1,000 THB
    category: 'บุคคลและครอบครัว',
    kind: 'transfer',
    source: 'รับมอบที่โรงพยาบาล',
    channel: 'โอนเงิน',
    collector: '',
    collectorUid: '',
    bank: 'ออมสิน',
    ref: 'REF-001',
    identity: 'known',
    consent: 'all',
    consentNote: '',
    photoConsent: false,
    status: 'verified',
    financeStatus: 'reconciled',
    bankId: 'BANK-001',
    handoverId: '',
    mergedInto: '',
    receipt: '',
    note: '',
    issue: '',
    createdByUid: 'USR-INTAKE',
    createdByName: 'เจ้าหน้าที่รับบริจาค',
    lastEditorUid: '',
    reviewerUid: 'USR-REVIEW',
    reviewerName: 'เจ้าหน้าที่ตรวจยอด',
    reviewDate: '2026-12-10',
    reviewNote: 'ตรวจตรง Statement',
    reviewBankId: '',
    reviewHandoverId: '',
    confirmedByUid: 'USR-CONFIRM',
    confirmedByName: 'ผู้ยืนยันยอด',
    verifiedAt: '2026-12-10T10:00:00.000Z',
    cancelledAt: '',
    cardStatus: '',
    cardRevision: 0,
    photos: [],
    evidenceIds: [],
    version: 1,
    createdAt: '2026-12-10T08:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
    ...overrides,
  };
}

const DEFAULT_SETTINGS: AppSettings = {
  targetSatang: 1_000_000_000, // 10,000,000 THB
  showTarget: true,
  environment: 'staging',
  eventDate: '2027-03-07',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

describe('MW36 Smart Giving — Acceptance Test Suite', () => {
  it('1. Enforces Separation of Duties strictly by Staff userId (blocks self-review & self-confirm)', () => {
    const d = makeDonation({
      status: 'pending_review',
      createdByUid: 'USR-1',
      collectorUid: 'USR-1',
    });
    const ho: Handover = {
      id: 'HO-1',
      date: '2026-12-10',
      donationIds: [d.id],
      collector: 'A',
      collectorUid: 'USR-1',
      submittedBy: 'A',
      submittedByUid: 'USR-1',
      expectedSatang: 100_000,
      receipt: '',
      reviewerUid: '',
      reviewerName: '',
      checkerUid: '',
      checkerName: '',
      status: 'pending',
      bankId: '',
      note: '',
      receiveNote: '',
      receivedDate: '',
      version: 1,
      createdAt: '',
      updatedAt: '',
    };

    expect(() => assertCanReviewDonation('USR-1', [d], ho, null)).toThrow();
    expect(() => assertCanReviewDonation('USR-2', [d], ho, null)).not.toThrow();

    const reviewed = makeDonation({
      status: 'reviewed',
      createdByUid: 'USR-1',
      reviewerUid: 'USR-2',
    });
    const bankTx: BankTransaction = {
      id: 'B-1',
      bank: 'ออมสิน',
      date: '2026-12-10',
      amountSatang: 100_000,
      ref: 'R1',
      dedupKey: 'ออมสิน|r1',
      type: 'incoming',
      purpose: 'project',
      importId: '',
      createdByUid: 'USR-3',
      createdByName: 'C',
      donationId: '',
      reviewId: reviewed.id,
      handoverIds: [],
      note: '',
      version: 1,
      createdAt: '',
      updatedAt: '',
    };

    expect(() => assertCanConfirmDonation('USR-1', [reviewed], null, bankTx)).toThrow();
    expect(() => assertCanConfirmDonation('USR-2', [reviewed], null, bankTx)).toThrow();
    expect(() => assertCanConfirmDonation('USR-3', [reviewed], null, bankTx)).toThrow();
    expect(() => assertCanConfirmDonation('USR-4', [reviewed], null, bankTx)).not.toThrow();
  });

  it('2. Cash workflow: mismatch (950 vs 600+400) never counts; exact 1,000 confirmed & deposited counts once', () => {
    const c1 = makeDonation({
      id: 'C1',
      kind: 'cash',
      amountSatang: bahtToSatang(600),
      status: 'pending_review',
      financeStatus: 'handover_mismatch',
    });
    const c2 = makeDonation({
      id: 'C2',
      kind: 'cash',
      amountSatang: bahtToSatang(400),
      status: 'pending_review',
      financeStatus: 'handover_mismatch',
    });

    const summaryMismatch = computePublicSummary([c1, c2], DEFAULT_SETTINGS, '2026-12-10T10:00:00Z');
    expect(summaryMismatch.totalSatang).toBe(0);

    // After exact count = 1,000 and confirm + cash deposit reconciliation
    const c1Done = { ...c1, status: 'verified' as const, financeStatus: 'reconciled' as const };
    const c2Done = { ...c2, status: 'verified' as const, financeStatus: 'reconciled' as const };
    const summaryDone = computePublicSummary([c1Done, c2Done], DEFAULT_SETTINGS, '2026-12-10T11:00:00Z');
    expect(summaryDone.totalSatang).toBe(100_000); // 1,000.00 THB — deposit reconciliation never double-counts!
    expect(summaryDone.verifiedCount).toBe(2);
  });

  it('3. Unknown transfer 6,000 + late slip merge does not double-count, and CSV duplicate import is rejected', () => {
    const master = makeDonation({
      id: 'BANKDON-1',
      amountSatang: 600_000,
      status: 'verified',
      identity: 'known',
      consent: 'all',
    });
    const mergedSlip = makeDonation({
      id: 'TR-LATE',
      amountSatang: 600_000,
      status: 'merged',
      financeStatus: 'merged',
      mergedInto: 'BANKDON-1',
    });

    const summary = computePublicSummary([master, mergedSlip], DEFAULT_SETTINGS, '2026-12-12T10:00:00Z');
    expect(summary.totalSatang).toBe(600_000); // 6,000 THB counted once
    expect(summary.verifiedCount).toBe(1);

    // CSV deduplication check
    const existing: BankTransaction[] = [
      {
        id: 'ST-001',
        bank: 'ออมสิน',
        date: '2026-12-10',
        amountSatang: 600_000,
        ref: 'GSB-999',
        dedupKey: 'ออมสิน|gsb-999',
        type: 'incoming',
        purpose: 'project',
        importId: '',
        createdByUid: 'U1',
        createdByName: 'A',
        donationId: '',
        reviewId: '',
        handoverIds: [],
        note: '',
        version: 1,
        createdAt: '',
        updatedAt: '',
      },
    ];
    const csv = [
      'Entry_ID,Bank,Date,Amount,Reference,Type,Purpose,Note',
      'ST-001,ออมสิน,2026-12-10,6000,GSB-999,incoming,project,ซ้ำ ID',
      'ST-002,ออมสิน,2026-12-10,6000,GSB-999,incoming,project,ซ้ำ Ref',
      'ST-003,กรุงไทย,2026-12-11,500.40,KTB-100,incoming,project,รายการใหม่',
    ].join('\n');

    const preview = previewBankStatementCsv(csv, existing);
    expect(preview.valid).toHaveLength(1);
    expect(preview.valid[0].amountSatang).toBe(50_040);
    expect(preview.duplicates).toHaveLength(2);
    expect(preview.invalid).toHaveLength(0);
  });

  it('4. Director correction from 6,000 to 5,000 triggers reopen while display-only edit does not', () => {
    const orig = makeDonation({ amountSatang: 600_000, date: '2026-12-10', kind: 'transfer', bank: 'ออมสิน' });
    expect(
      doesCorrectionRequireReopen(orig, {
        amountSatang: 500_000,
        date: '2026-12-10',
        kind: 'transfer',
        bank: 'ออมสิน',
      })
    ).toBe(true);

    expect(
      doesCorrectionRequireReopen(orig, {
        amountSatang: 600_000,
        date: '2026-12-10',
        kind: 'transfer',
        bank: 'ออมสิน',
      })
    ).toBe(false);
  });

  it('5. Privacy & Consent (all, name, anon, none, unknown fail-closed) + photoConsent revocation never leak hidden data', () => {
    expect(normalizeConsent('unexpected_value')).toBe('none');

    const dAll = makeDonation({
      id: 'D-ALL',
      display: 'ผู้บริจาคเปิดเผยครบ',
      amountSatang: 500_000,
      category: 'ภาคธุรกิจ',
      consent: 'all',
      photoConsent: true,
      cardStatus: 'approved',
      photos: [{ id: 'P1', privateAttachmentId: 'P1', publicMediaId: 'PUB-P1', name: 'a.jpg', use: true }],
    });
    const dName = makeDonation({
      id: 'D-NAME',
      display: 'ผู้บริจาคแสดงชื่ออย่างเดียว',
      amountSatang: 9_999_900, // Hidden amount!
      category: 'ภาคธุรกิจ',
      consent: 'name',
      photoConsent: false, // Revoked photo consent
      cardStatus: 'approved',
      photos: [{ id: 'P2', privateAttachmentId: 'P2', publicMediaId: 'PUB-P2', name: 'b.jpg', use: true }],
    });
    const dAnon = makeDonation({
      id: 'D-ANON',
      name: 'ชื่อจริงต้องไม่รั่ว',
      display: 'ชื่อจริงต้องไม่รั่ว',
      amountSatang: 8_888_800,
      consent: 'anon',
    });
    const dNone = makeDonation({
      id: 'D-NONE',
      name: 'ห้ามขึ้นหน้าสาธารณะ',
      amountSatang: 7_777_700,
      consent: 'none',
    });

    const pubAll = buildPublicDonorRecord(dAll, '2026-12-10T10:00:00Z')!;
    const pubName = buildPublicDonorRecord(dName, '2026-12-10T10:00:00Z')!;
    const pubAnon = buildPublicDonorRecord(dAnon, '2026-12-10T10:00:00Z')!;
    const pubNone = buildPublicDonorRecord(dNone, '2026-12-10T10:00:00Z');

    expect(pubAll.amountSatang).toBe(500_000);
    expect(pubAll.approvedPhotoMediaIds).toEqual(['PUB-P1']);

    // Consent 'name': no amount, no category, no photos when photoConsent is false!
    expect(pubName.amountSatang).toBeUndefined();
    expect(pubName.category).toBeUndefined();
    expect(pubName.approvedPhotoMediaIds).toBeUndefined();
    expect(pubName.canOpenCard).toBe(true);

    // Consent 'anon': generic name, no real name, no amount, no card
    expect(pubAnon.displayName).toBe('ผู้ไม่ประสงค์ออกนาม');
    expect(pubAnon.amountSatang).toBeUndefined();
    expect(pubAnon.canOpenCard).toBe(false);

    // Consent 'none': excluded from public wall completely
    expect(pubNone).toBeNull();

    // Filtering by category 'ภาคธุรกิจ' MUST NOT leak dName!
    const catFiltered = filterAndSortPublicDonors([pubAll, pubName, pubAnon], '', 'ภาคธุรกิจ', 'high');
    expect(catFiltered.map((x) => x.donationId)).toEqual(['D-ALL']);

    // Sorting by amount high-to-low MUST keep hidden-amount records at bottom without leaking order
    const sorted = filterAndSortPublicDonors([pubName, pubAnon, pubAll], '', '', 'high');
    expect(sorted[0].donationId).toBe('D-ALL');
  });

  it('6. Planning: 2 independent dimensions share verified donation without double counting; future periods are null (not 0)', () => {
    const verified = [makeDonation({ id: 'D1', date: '2026-12-05', amountSatang: 100_000 })];
    const mainPlan: Plan = {
      id: 'main',
      dimension: 'main',
      name: 'ภาพรวม',
      start: '2026-12-01',
      end: '2027-03-07',
      goalSatang: 1_000_000,
      milestones: [{ date: '2026-12-31', cumulativeGoalSatang: 300_000 }],
      note: '',
      updatedByUid: 'D',
      updatedAt: '',
    };
    const fundA: Plan = { ...mainPlan, id: 'FUND-A', dimension: 'fund', name: 'กอง A' };
    const donorB: Plan = { ...mainPlan, id: 'DONOR-B', dimension: 'donor', name: 'กลุ่ม B' };
    const assigns: PlanAssignment[] = [
      { id: 'D1_fund', donationId: 'D1', dimension: 'fund', planId: 'FUND-A', updatedByUid: 'D', updatedAt: '' },
      { id: 'D1_donor', donationId: 'D1', dimension: 'donor', planId: 'DONOR-B', updatedByUid: 'D', updatedAt: '' },
    ];

    expect(sumActualUpTo(filterDonationsForPlan(verified, fundA, assigns), '2026-12-31')).toBe(100_000);
    expect(sumActualUpTo(filterDonationsForPlan(verified, donorB, assigns), '2026-12-31')).toBe(100_000);
    expect(sumActualUpTo(filterDonationsForPlan(verified, mainPlan, assigns), '2026-12-31')).toBe(100_000);

    // Monthly series on 2026-12-15: Dec has actual 100,000; Jan/Feb/Mar are future -> null!
    const series = computePlanSeries(mainPlan, verified, '2026-12-15', true);
    expect(series[0].periodEnd).toBe('2026-12-31');
    expect(series[0].targetSatang).toBe(300_000);
    expect(series[0].actualSatang).toBe(100_000);
    expect(series[1].actualSatang).toBeNull();
    expect(computePlanTargetAt(mainPlan, '2026-12-31')).toBe(300_000);

    // Reject decreasing milestones
    expect(() =>
      validatePlanInput('2026-12-01', '2027-03-07', 1_000_000, [
        { date: '2026-12-31', cumulativeGoalSatang: 500_000 },
        { date: '2027-01-31', cumulativeGoalSatang: 400_000 },
      ])
    ).toThrow();
  });

  it('7. Card formatting (monk honorific, 2 decimals) & mw36-roster-v1 import validation & CSV injection defense', () => {
    expect(isMonkHonorific('พระครูสมมติ')).toBe(true);
    expect(isMonkHonorific('หลวงพ่อตัวอย่าง')).toBe(true);
    expect(isMonkHonorific('คุณสมชาย')).toBe(false);

    expect(formatSatang(40)).toBe('0.40');
    expect(formatSatang(600_000)).toBe('6,000');
    expect(formatSatang(10_000_000)).toBe('100,000');

    const monkCaption = buildPostCaption({
      displayName: 'พระครูเมตตา',
      amountSatang: 36_040,
      showAmount: true,
      environment: 'production',
    });
    expect(monkCaption).toContain('ขอกราบขอบพระคุณ พระครูเมตตา');
    expect(monkCaption).toContain('360.40 บาท');

    // CSV Formula Injection Protection
    expect(escapeCsvCell('=CMD()')).toBe('"\'=CMD()"');
    expect(escapeCsvCell('+123')).toBe('"\'+123"');

    // Roster Import rejects passwords, duplicates, and unknown roles
    const existingUsers: StaffUser[] = [
      {
        uid: 'U1',
        username: 'existing-user',
        usernameLower: 'existing-user',
        role: 'intake',
        active: true,
        status: 'active',
        mfaEnabled: false,
        sessionEpoch: 1,
        version: 1,
        createdAt: '',
        updatedAt: '',
      },
    ];
    const rosterCheck = validateRosterImport(
      {
        schema: 'mw36-roster-v1',
        users: [
          { username: 'bad-secret', role: 'intake', password: '123' },
          { username: 'existing-user', role: 'review' },
          { username: 'bad-role', role: 'superadmin' },
          { username: 'good-staff', role: 'confirm' },
          { username: 'good-director', role: 'director' },
        ],
      },
      existingUsers
    );
    expect(rosterCheck.valid).toHaveLength(2);
    expect(rosterCheck.rejected).toHaveLength(3);
    expect(rosterCheck.hasDirectorRole).toBe(true);
  });
});
