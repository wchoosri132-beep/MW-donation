import React, { useMemo, useState } from 'react';
import {
  Users,
  Download,
  Upload,
  Edit3,
  KeyRound,
  Database,
  Trash2,
  AlertTriangle,
  History,
  UserPlus,
  Search,
  Mail,
} from 'lucide-react';
import {
  BANKS,
  CATEGORIES,
  CONSENT_LABELS,
  ROLE_ALLOWLIST,
  ROLE_LABELS,
  SYSTEM_OWNER_EMAIL,
  buildRosterExport,
  doesCorrectionRequireReopen,
  escapeCsvCell,
  formatInt,
  formatSatang,
  formatThaiDate,
  formatThaiDateTime,
  isVerifiedCounted,
  satangToBaht,
  validateRosterImport,
  type RosterValidationResult,
} from '../lib/domain';
import {
  addDirectorEmail,
  clearStagingSyntheticData,
  createOrBootstrapStaffUser,
  directorCorrectDonation,
  importApprovedRosterUsers,
  removeDirectorEmail,
  resetStaffPassword,
  saveAppSettings,
  seedStagingSyntheticData,
  toggleStaffAccountActive,
  type StaffActor,
} from '../lib/firestoreRepo';
import { triggerBlobDownload } from '../lib/mediaStore';
import { Modal } from './Modal';
import { PlanningPanel } from './PlanningPanel';
import type {
  AppSettings,
  AuditEvent,
  BankTransaction,
  ConsentLevel,
  DirectorEmail,
  Donation,
  DonationKind,
  Handover,
  Plan,
  PlanAssignment,
  ReconciliationMatch,
  StaffRole,
  StaffUser,
} from '../types';

interface DirectorWorkspaceProps {
  actor: StaffActor;
  firebaseUserEmail: string;
  donations: Donation[];
  handovers: Handover[];
  bankTx: BankTransaction[];
  matches: ReconciliationMatch[];
  plans: Plan[];
  assignments: PlanAssignment[];
  auditEvents: AuditEvent[];
  staffUsers: StaffUser[];
  directorEmails: DirectorEmail[];
  settings: AppSettings;
  onRefresh: () => Promise<void>;
  onRefreshUsers: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export function DirectorWorkspace({
  actor,
  firebaseUserEmail,
  donations,
  handovers,
  bankTx,
  matches,
  plans,
  assignments,
  auditEvents,
  staffUsers,
  directorEmails,
  settings,
  onRefresh,
  onRefreshUsers,
  onToast,
}: DirectorWorkspaceProps) {
  const [tab, setTab] = useState<'overview' | 'ledger' | 'manage' | 'settings'>('overview');
  const [ledgerQuery, setLedgerQuery] = useState('');
  const [busy, setBusy] = useState(false);

  // Director Gmail allowlist inputs
  const [newDirectorEmail, setNewDirectorEmail] = useState('');
  const [newDirectorLabel, setNewDirectorLabel] = useState('');
  const isSystemOwner = firebaseUserEmail.trim().toLowerCase() === SYSTEM_OWNER_EMAIL.toLowerCase();

  // Director Edit-Any-Status Modal
  const [editDonation, setEditDonation] = useState<Donation | null>(null);
  const [edName, setEdName] = useState('');
  const [edDisplay, setEdDisplay] = useState('');
  const [edAmountBaht, setEdAmountBaht] = useState('');
  const [edDate, setEdDate] = useState('');
  const [edSource, setEdSource] = useState('');
  const [edCollector, setEdCollector] = useState('');
  const [edCategory, setEdCategory] = useState<string>(CATEGORIES[0]);
  const [edConsent, setEdConsent] = useState<ConsentLevel>('all');
  const [edKind, setEdKind] = useState<DonationKind>('transfer');
  const [edBank, setEdBank] = useState('ออมสิน');
  const [edReason, setEdReason] = useState('');

  // Add / Reset Staff User Modals
  const [addUserOpen, setAddUserOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newRole, setNewRole] = useState<StaffRole>('intake');
  const [newPassword, setNewPassword] = useState('');

  const [resetTarget, setResetTarget] = useState<StaffUser | null>(null);
  const [resetPw, setResetPw] = useState('');

  // Roster JSON Import modal
  const [rosterModalOpen, setRosterModalOpen] = useState(false);
  const [rosterPreview, setRosterPreview] = useState<RosterValidationResult | null>(null);
  const [rosterImportedCodes, setRosterImportedCodes] = useState<
    Array<{ username: string; role: StaffRole; activationCode: string }>
  >([]);

  // Settings form
  const [targetBahtInput, setTargetBahtInput] = useState(
    String(satangToBaht(settings.targetSatang))
  );
  const [showTargetInput, setShowTargetInput] = useState(settings.showTarget);
  const [envInput, setEnvInput] = useState<'staging' | 'production'>(settings.environment);

  const verifiedList = useMemo(() => donations.filter(isVerifiedCounted), [donations]);
  const verifiedTotalSatang = useMemo(
    () => verifiedList.reduce((acc, d) => acc + d.amountSatang, 0),
    [verifiedList]
  );
  const pendingCount = useMemo(
    () => donations.filter((d) => d.status === 'pending_review' && !d.cancelledAt).length,
    [donations]
  );
  const reviewedCount = useMemo(
    () => donations.filter((d) => d.status === 'reviewed' && !d.cancelledAt).length,
    [donations]
  );

  const filteredLedger = useMemo(() => {
    const q = ledgerQuery.trim().toLowerCase();
    if (!q) return donations;
    return donations.filter(
      (d) =>
        d.id.toLowerCase().includes(q) ||
        d.name.toLowerCase().includes(q) ||
        d.display.toLowerCase().includes(q) ||
        d.ref.toLowerCase().includes(q) ||
        d.category.toLowerCase().includes(q)
    );
  }, [donations, ledgerQuery]);

  const openDirectorEdit = (d: Donation) => {
    setEditDonation(d);
    setEdName(d.name);
    setEdDisplay(d.display || '');
    setEdAmountBaht(String(satangToBaht(d.amountSatang)));
    setEdDate(d.date);
    setEdSource(d.source || '');
    setEdCollector(d.collector || '');
    setEdCategory(d.category || CATEGORIES[0]);
    setEdConsent(d.consent);
    setEdKind(d.kind);
    setEdBank(d.bank || 'ออมสิน');
    setEdReason('');
  };

  const willReopenEdit = useMemo(() => {
    if (!editDonation) return false;
    const amtSatang = Math.round(Number(edAmountBaht || 0) * 100);
    return doesCorrectionRequireReopen(editDonation, {
      amountSatang: amtSatang,
      date: edDate,
      kind: edKind,
      bank: edKind === 'cash' ? '' : edBank,
    });
  }, [editDonation, edAmountBaht, edDate, edKind, edBank]);

  const handleDirectorEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editDonation) return;
    setBusy(true);
    try {
      const res = await directorCorrectDonation({
        actor,
        donationId: editDonation.id,
        name: edName,
        display: edDisplay,
        amountBaht: edAmountBaht,
        date: edDate,
        source: edSource,
        collector: edCollector,
        category: edCategory,
        consent: edConsent,
        kind: edKind,
        bank: edBank,
        reason: edReason,
      });
      setEditDonation(null);
      await onRefresh();
      onToast(
        'success',
        res.reopened
          ? `แก้ไขและเปิดตรวจซ้ำเรียบร้อยแล้ว (${res.affectedIds.length} รายการ) — ระงับยอดและปลดเชื่อมโยงเดิมแล้ว`
          : 'แก้ไขรายละเอียดรายการและอัปเดตหน้าสาธารณะเรียบร้อยแล้ว'
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถแก้ไขรายการได้');
    } finally {
      setBusy(false);
    }
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await createOrBootstrapStaffUser({
        actor,
        username: newUsername,
        role: newRole,
        password: newPassword,
      });
      setAddUserOpen(false);
      setNewUsername('');
      setNewPassword('');
      await onRefreshUsers();
      onToast('success', `เพิ่มผู้ใช้ "${res.user.username}" เรียบร้อยแล้ว`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถเพิ่มผู้ใช้ได้');
    } finally {
      setBusy(false);
    }
  };

  const handleResetPw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setBusy(true);
    try {
      const uname = resetTarget.username;
      await resetStaffPassword({
        actor,
        targetUid: resetTarget.uid,
        newPassword: resetPw,
      });
      setResetTarget(null);
      setResetPw('');
      await onRefreshUsers();
      onToast('success', `รีเซ็ตรหัสผ่านและยกเลิกเซสชันเดิมของ "${uname}" แล้ว`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถรีเซ็ตรหัสผ่านได้');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleActive = async (u: StaffUser) => {
    setBusy(true);
    try {
      await toggleStaffAccountActive({ actor, targetUid: u.uid, active: !u.active });
      await onRefreshUsers();
      onToast('info', `${u.active ? 'ปิดการใช้งาน' : 'เปิดการใช้งาน'} "${u.username}" แล้ว`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถเปลี่ยนสถานะผู้ใช้ได้');
    } finally {
      setBusy(false);
    }
  };

  const handleAddDirectorEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDirectorEmail.trim()) return;
    setBusy(true);
    try {
      const added = await addDirectorEmail({
        actor,
        addedByEmail: firebaseUserEmail,
        email: newDirectorEmail,
        label: newDirectorLabel,
      });
      setNewDirectorEmail('');
      setNewDirectorLabel('');
      await onRefresh();
      onToast('success', `เพิ่มบัญชี Gmail ผู้บริหาร "${added.email}" เรียบร้อยแล้ว`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถเพิ่มอีเมลผู้บริหารได้');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveDirectorEmail = async (email: string) => {
    setBusy(true);
    try {
      await removeDirectorEmail({ actor, email });
      await onRefresh();
      onToast('info', `เพิกถอนสิทธิ์ Gmail "${email}" แล้ว`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถเพิกถอนอีเมลได้');
    } finally {
      setBusy(false);
    }
  };

  const handleExportRoster = () => {
    const data = buildRosterExport(staffUsers);
    triggerBlobDownload(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
      'MW36-users.json'
    );
    onToast('success', 'ส่งออกรายชื่อเจ้าหน้าที่ (ไม่มีรหัสผ่าน) เป็น MW36-users.json แล้ว');
  };

  const handleRosterFileChange = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text());
      const res = validateRosterImport(parsed, staffUsers);
      setRosterPreview(res);
      setRosterImportedCodes([]);
    } catch (err) {
      setRosterPreview(null);
      onToast('error', err instanceof Error ? err.message : 'ไฟล์ JSON ไม่ถูกต้อง');
    }
  };

  const handleConfirmRosterImport = async () => {
    if (!rosterPreview || rosterPreview.valid.length === 0) return;
    setBusy(true);
    try {
      const created = await importApprovedRosterUsers({
        actor,
        entries: rosterPreview.valid,
      });
      setRosterImportedCodes(created);
      setRosterPreview(null);
      await onRefreshUsers();
      onToast(
        'success',
        `นำเข้าบัญชีรอรับสิทธิ์ ${created.length} รายการ — มอบรหัสเปิดใช้งานแบบใช้ครั้งเดียวให้เจ้าของบัญชี`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถนำเข้ารายชื่อได้');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await saveAppSettings({
        actor,
        targetBaht: Number(targetBahtInput),
        showTarget: showTargetInput,
        environment: envInput,
      });
      await onRefresh();
      onToast('success', 'บันทึกการตั้งค่าระบบเรียบร้อยแล้ว');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถบันทึกการตั้งค่าได้');
    } finally {
      setBusy(false);
    }
  };

  // CSV Exports (Formula-injection protected via escapeCsvCell)
  const exportCsv = (filename: string, headers: string[], rows: unknown[][]) => {
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...rows.map((r) => r.map(escapeCsvCell).join(',')),
    ];
    triggerBlobDownload(
      new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }),
      filename
    );
  };

  const handleExportMasterCsv = () => {
    exportCsv(
      'MW36-donations-master.csv',
      ['ID', 'Date', 'Name', 'Display', 'AmountTHB', 'Category', 'Kind', 'Bank', 'Ref', 'Consent', 'Status', 'FinanceStatus', 'CreatedBy', 'ReviewedBy', 'ConfirmedBy'],
      donations.map((d) => [
        d.id, d.date, d.name, d.display, satangToBaht(d.amountSatang).toFixed(2),
        d.category, d.kind, d.bank, d.ref, d.consent, d.status, d.financeStatus,
        d.createdByName, d.reviewerName, d.confirmedByName,
      ])
    );
  };

  const handleExportPublicCsv = () => {
    exportCsv(
      'MW36-public-donors.csv',
      ['ID', 'Date', 'DisplayName', 'AmountTHB', 'Category', 'Consent'],
      verifiedList
        .filter((d) => d.consent !== 'none')
        .map((d) => [
          d.id,
          d.date,
          d.consent === 'anon' ? 'ผู้ไม่ประสงค์ออกนาม' : d.display || d.name,
          d.consent === 'all' ? satangToBaht(d.amountSatang).toFixed(2) : '',
          d.consent === 'all' ? d.category : '',
          d.consent,
        ])
    );
  };

  const handleExportBankCsv = () => {
    exportCsv(
      'MW36-bank-transactions.csv',
      ['ID', 'Bank', 'Date', 'AmountTHB', 'Ref', 'Type', 'Purpose', 'DonationID', 'HandoverIDs', 'Note'],
      bankTx.map((b) => [
        b.id, b.bank, b.date, satangToBaht(b.amountSatang).toFixed(2),
        b.ref, b.type, b.purpose, b.donationId, b.handoverIds, b.note,
      ])
    );
  };

  const handleExportHandoverCsv = () => {
    exportCsv(
      'MW36-cash-handovers.csv',
      ['ID', 'Date', 'Collector', 'ExpectedTHB', 'ActualTHB', 'Receipt', 'Status', 'BankID', 'DonationIDs'],
      handovers.map((h) => [
        h.id, h.date, h.collector, satangToBaht(h.expectedSatang).toFixed(2),
        typeof h.actualSatang === 'number' ? satangToBaht(h.actualSatang).toFixed(2) : '',
        h.receipt, h.status, h.bankId, h.donationIds,
      ])
    );
  };

  const handleExportAuditCsv = () => {
    exportCsv(
      'MW36-audit-log.csv',
      ['ID', 'CreatedAt', 'Actor', 'Role', 'Action', 'EntityType', 'EntityID', 'Before', 'After', 'Reason'],
      auditEvents.map((a) => [
        a.id, a.createdAt, a.actorName, a.actorRole, a.action,
        a.entityType, a.entityId, a.beforeSummary || '', a.afterSummary || '', a.reason || '',
      ])
    );
  };

  const handleExportJsonBackup = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      environment: settings.environment,
      settings,
      donations,
      handovers,
      bankTx,
      matches,
      plans,
      assignments,
      auditEvents,
    };
    triggerBlobDownload(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      `MW36-backup-${new Date().toISOString().slice(0, 10)}.json`
    );
  };

  const handleSeedStaging = async () => {
    setBusy(true);
    try {
      const res = await seedStagingSyntheticData(actor);
      await onRefresh();
      onToast(
        'success',
        `เตรียมข้อมูลทดสอบสังเคราะห์ ${res.createdDonations} รายการบริจาค และ ${res.createdBankTx} รายการธนาคารแล้ว`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถสร้างข้อมูลทดสอบได้');
    } finally {
      setBusy(false);
    }
  };

  const handleClearStaging = async () => {
    setBusy(true);
    try {
      await clearStagingSyntheticData(actor);
      await onRefresh();
      onToast('info', 'ล้างข้อมูลทดสอบสังเคราะห์ทั้งหมดเรียบร้อยแล้ว');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถล้างข้อมูลได้');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Director Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#dce5de] pb-2">
        {[
          { id: 'overview', label: 'ภาพรวมและแผนระดมทุน' },
          { id: 'ledger', label: `ทะเบียนทั้งหมด (${donations.length})` },
          { id: 'manage', label: `ผู้ใช้และสิทธิ์ (${staffUsers.length})` },
          { id: 'settings', label: 'ตั้งค่า ส่งออก และ Audit Log' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id as typeof tab)}
            className={`px-4 py-2 rounded-lg text-sm font-bold transition-colors ${
              tab === item.id
                ? 'bg-[#14533c] text-white'
                : 'bg-white border border-[#cfdcd3] text-[#1e2d24] hover:bg-[#f6f8f5]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* TAB 1: Overview & Planning */}
      {tab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="mw-gold-total rounded-xl p-4 border border-[#d69b22]/50">
              <p className="text-xs font-bold text-[#573005]">ยอดบริจาคยืนยันแล้ว</p>
              <p className="text-2xl font-extrabold tabular-nums text-[#2c1502] mt-1">
                {formatSatang(verifiedTotalSatang)}
              </p>
              <p className="text-[11px] font-semibold text-[#573005]">
                {formatInt(verifiedList.length)} รายการยืนยัน
              </p>
            </div>
            <div className="bg-white rounded-xl border border-[#dce5de] p-4">
              <p className="text-xs font-semibold text-[#5a6c60]">รอตรวจสอบยอด</p>
              <p className="text-2xl font-extrabold text-[#8c520d] tabular-nums mt-1">
                {formatInt(pendingCount)}
              </p>
              <p className="text-[11px] text-[#5a6c60]">รายการแจ้งใหม่ / เงินสด</p>
            </div>
            <div className="bg-white rounded-xl border border-[#dce5de] p-4">
              <p className="text-xs font-semibold text-[#5a6c60]">รอผู้มีอำนาจยืนยัน</p>
              <p className="text-2xl font-extrabold text-[#14533c] tabular-nums mt-1">
                {formatInt(reviewedCount)}
              </p>
              <p className="text-[11px] text-[#5a6c60]">ผ่านการตรวจสอบแล้ว</p>
            </div>
            <div className="bg-white rounded-xl border border-[#dce5de] p-4">
              <p className="text-xs font-semibold text-[#5a6c60]">รายการธนาคารทั้งหมด</p>
              <p className="text-2xl font-extrabold text-[#1e2d24] tabular-nums mt-1">
                {formatInt(bankTx.length)}
              </p>
              <p className="text-[11px] text-[#5a6c60]">
                ชุดเงินสด {formatInt(handovers.length)} ชุด
              </p>
            </div>
          </div>

          <PlanningPanel
            actor={actor}
            donations={donations}
            plans={plans}
            assignments={assignments}
            targetSatang={settings.targetSatang}
            onRefresh={onRefresh}
            onToast={onToast}
          />
        </div>
      )}

      {/* TAB 2: Full Master Ledger + Director Edit Any Status */}
      {tab === 'ledger' && (
        <section className="bg-white rounded-xl border border-[#dce5de] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#dce5de] bg-[#fbfcfb] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#14533c]">
                ทะเบียนรายการบริจาคทั้งหมดและเครื่องมือแก้ไขรายการทุกสถานะ
              </h3>
              <p className="text-xs text-[#5a6c60]">
                หากแก้ไขยอดเงิน วันที่ ช่องทาง หรือธนาคาร ระบบจะเปิดตรวจซ้ำและปลดเชื่อมโยงเดิมอัตโนมัติพร้อมบันทึก Audit Log
              </p>
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-[#5a6c60] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={ledgerQuery}
                onChange={(e) => setLedgerQuery(e.target.value)}
                placeholder="ค้นหารหัส ชื่อ หรือเลขอ้างอิง..."
                className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-[#cfdcd3] text-xs bg-white"
              />
            </div>
          </div>
          <div className="overflow-x-auto mw-scroll">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#f6f8f5] text-[#5a6c60] border-b border-[#dce5de]">
                <tr>
                  <th className="px-3 py-2.5">รหัส / วันที่</th>
                  <th className="px-3 py-2.5">ผู้บริจาค / การเผยแพร่</th>
                  <th className="px-3 py-2.5">ช่องทาง</th>
                  <th className="px-3 py-2.5 text-right">จำนวนเงิน</th>
                  <th className="px-3 py-2.5">สถานะ</th>
                  <th className="px-3 py-2.5 text-right">แก้ไข</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf2ee]">
                {filteredLedger.map((d) => (
                  <tr key={d.id} className="hover:bg-[#fbfcfb]">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <p className="font-mono font-bold text-[#14533c]">{d.id}</p>
                      <p className="text-[11px] text-[#5a6c60]">{formatThaiDate(d.date)}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-semibold text-[#1e2d24]">{d.name}</p>
                      <p className="text-[11px] text-[#5a6c60]">
                        {d.category} • {CONSENT_LABELS[d.consent]}
                      </p>
                    </td>
                    <td className="px-3 py-2.5">
                      <p>{d.kind === 'cash' ? 'เงินสด' : `${d.kind} ${d.bank}`}</p>
                      <p className="text-[11px] text-[#5a6c60]">{d.handoverId || d.bankId || '-'}</p>
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold tabular-nums whitespace-nowrap">
                      {formatSatang(d.amountSatang)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          d.status === 'verified'
                            ? 'text-[#14533c]'
                            : d.status === 'merged'
                            ? 'text-[#8c520d]'
                            : d.status === 'cancelled'
                            ? 'text-[#b42318]'
                            : 'text-[#5a6c60]'
                        }`}
                      >
                        {d.status} ({d.financeStatus})
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openDirectorEdit(d)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#14533c] text-[#14533c] font-semibold hover:bg-[#e9f3ee]"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        แก้ไขทุกสถานะ
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 3: User & Role Management + Director Gmail Allowlist */}
      {tab === 'manage' && (
        <div className="space-y-4">
          <section className="bg-white rounded-xl border border-[#dce5de] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#dce5de] bg-[#fbfcfb] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#14533c] flex items-center gap-1.5">
                  <Users className="w-4 h-4" />
                  จัดการบัญชีเจ้าหน้าที่ทั้ง 5 บทบาท
                </h3>
                <p className="text-xs text-[#5a6c60]">
                  เจ้าหน้าที่ทั่วไป (บันทึก / ตรวจสอบ / ยืนยัน / ประชาสัมพันธ์) ใช้ชื่อผู้ใช้ + รหัสผ่านได้จากทุกเครื่อง (คอม มือถือ แท็บเล็ต) โดยไม่ต้องล็อกอิน Google
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleExportRoster}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#cfdcd3] text-xs font-semibold hover:bg-[#f6f8f5]"
                >
                  <Download className="w-3.5 h-3.5" />
                  ส่งออก MW36-users.json
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRosterPreview(null);
                    setRosterImportedCodes([]);
                    setRosterModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#14533c] text-[#14533c] text-xs font-bold hover:bg-[#e9f3ee]"
                >
                  <Upload className="w-3.5 h-3.5" />
                  นำเข้า MW36-users.json
                </button>
                <button
                  type="button"
                  onClick={() => setAddUserOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#14533c] text-white text-xs font-bold hover:bg-[#0e3d2b]"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  เพิ่มเจ้าหน้าที่
                </button>
              </div>
            </div>

            <div className="overflow-x-auto mw-scroll">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="bg-[#f6f8f5] text-[#5a6c60] border-b border-[#dce5de] text-xs">
                  <tr>
                    <th className="px-3.5 py-2.5">ชื่อผู้ใช้</th>
                    <th className="px-3.5 py-2.5">บทบาท</th>
                    <th className="px-3.5 py-2.5">สถานะ</th>
                    <th className="px-3.5 py-2.5 text-right">จัดการสิทธิ์</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf2ee]">
                  {staffUsers.map((u) => (
                    <tr key={u.uid}>
                      <td className="px-3.5 py-2.5">
                        <p className="font-bold text-[#1e2d24]">{u.username}</p>
                        <p className="text-[11px] font-mono text-[#5a6c60]">{u.uid}</p>
                      </td>
                      <td className="px-3.5 py-2.5 text-xs font-semibold text-[#14533c]">
                        {ROLE_LABELS[u.role]}
                      </td>
                      <td className="px-3.5 py-2.5 text-xs">
                        <span
                          className={`font-semibold ${
                            u.status === 'active'
                              ? 'text-[#14533c]'
                              : u.status === 'pending_activation'
                              ? 'text-[#8c520d]'
                              : 'text-[#b42318]'
                          }`}
                        >
                          {u.status === 'active'
                            ? 'ใช้งานอยู่'
                            : u.status === 'pending_activation'
                            ? 'รอเปิดใช้งานด้วยรหัส'
                            : 'ปิดใช้งาน'}
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setResetTarget(u);
                            setResetPw('');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#cfdcd3] text-xs font-semibold hover:bg-[#f6f8f5]"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          รีเซ็ตรหัส
                        </button>
                        {u.uid !== actor.uid && (
                          <button
                            type="button"
                            onClick={() => handleToggleActive(u)}
                            className={`px-2.5 py-1 rounded text-xs font-bold ${
                              u.active
                                ? 'border border-[#fecdca] bg-[#fef3f2] text-[#b42318]'
                                : 'bg-[#14533c] text-white'
                            }`}
                          >
                            {u.active ? 'ปิดใช้งาน' : 'เปิดใช้งาน'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Director-Only Gmail Allowlist Card */}
          <section className="bg-white rounded-xl border border-[#dce5de] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#dce5de] bg-[#fbfcfb]">
              <h3 className="text-sm font-bold text-[#14533c] flex items-center gap-1.5">
                <Mail className="w-4 h-4" />
                บัญชี Gmail ที่อนุญาตสำหรับสิทธิ์ผู้บริหาร / แอดมิน
              </h3>
              <p className="text-xs text-[#5a6c60] mt-0.5">
                เฉพาะบทบาทผู้บริหารเท่านั้นที่ต้องยืนยันตัวตนด้วยบัญชี Google / Gmail ด้านล่างก่อนกรอกชื่อผู้ใช้และรหัสผ่าน
              </p>
            </div>
            <div className="p-4 space-y-3">
              <div className="divide-y divide-[#edf2ee] border border-[#dce5de] rounded-lg text-xs">
                <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-[#f6f8f5]/70">
                  <div>
                    <p className="font-mono font-bold text-[#1e2d24]">{SYSTEM_OWNER_EMAIL}</p>
                    <p className="text-[11px] text-[#5a6c60]">ผู้ดูแลระบบหลัก (System Owner — ถาวร)</p>
                  </div>
                  <span className="font-semibold text-[#14533c]">สิทธิ์หลัก</span>
                </div>
                {directorEmails
                  .filter((d) => d.email.toLowerCase() !== SYSTEM_OWNER_EMAIL.toLowerCase())
                  .map((entry) => (
                    <div
                      key={entry.email}
                      className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <p className="font-mono font-semibold text-[#1e2d24]">{entry.email}</p>
                        {entry.label && (
                          <p className="text-[11px] text-[#5a6c60]">{entry.label}</p>
                        )}
                      </div>
                      {isSystemOwner && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRemoveDirectorEmail(entry.email)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#fecdca] bg-[#fef3f2] text-[#b42318] font-bold hover:bg-[#fee4e2]"
                        >
                          <Trash2 className="w-3 h-3" />
                          เพิกถอน
                        </button>
                      )}
                    </div>
                  ))}
              </div>

              {isSystemOwner && (
                <form
                  onSubmit={handleAddDirectorEmail}
                  className="grid sm:grid-cols-[1fr_1fr_auto] gap-2 pt-1"
                >
                  <input
                    type="email"
                    required
                    value={newDirectorEmail}
                    onChange={(e) => setNewDirectorEmail(e.target.value)}
                    placeholder="เพิ่มอีเมล Gmail ผู้บริหาร เช่น director@gmail.com"
                    className="rounded-lg border border-[#cfdcd3] px-3 py-2 text-xs"
                  />
                  <input
                    type="text"
                    value={newDirectorLabel}
                    onChange={(e) => setNewDirectorLabel(e.target.value)}
                    placeholder="ชื่อหรือตำแหน่ง (ไม่บังคับ)"
                    className="rounded-lg border border-[#cfdcd3] px-3 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-3.5 py-2 rounded-lg bg-[#14533c] text-white text-xs font-bold hover:bg-[#0e3d2b] disabled:opacity-60"
                  >
                    เพิ่มสิทธิ์ Gmail
                  </button>
                </form>
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 4: Settings, CSV/JSON Exports, Staging Tools & Audit Log */}
      {tab === 'settings' && (
        <div className="space-y-4">
          <div className="grid lg:grid-cols-2 gap-4">
            {/* Campaign Settings */}
            <form
              onSubmit={handleSaveSettings}
              className="bg-white rounded-xl border border-[#dce5de] p-5 space-y-4"
            >
              <h3 className="text-sm font-bold text-[#14533c]">ตั้งค่าโครงการและสภาพแวดล้อม</h3>
              <div>
                <label className="block text-xs font-semibold mb-1">เป้าหมายการระดมทุน (บาท)</label>
                <input
                  type="number"
                  min="1"
                  value={targetBahtInput}
                  onChange={(e) => setTargetBahtInput(e.target.value)}
                  className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm tabular-nums"
                />
              </div>
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={showTargetInput}
                  onChange={(e) => setShowTargetInput(e.target.checked)}
                />
                แสดงแถบเป้าหมายความคืบหน้าบนหน้าสาธารณะ
              </label>
              <div>
                <label className="block text-xs font-semibold mb-1">โหมดการทำงานระบบ</label>
                <select
                  value={envInput}
                  onChange={(e) => setEnvInput(e.target.value as 'staging' | 'production')}
                  className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
                >
                  <option value="staging">Staging (ทดสอบระบบ — เปิดตัวสร้าง/ล้างข้อมูลสังเคราะห์)</option>
                  <option value="production">Production (ใช้งานจริง — ล็อกการสร้าง/ล้างข้อมูลทดสอบ)</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-bold hover:bg-[#0e3d2b]"
              >
                บันทึกการตั้งค่า
              </button>
            </form>

            {/* Exports & Staging Controls */}
            <div className="space-y-4">
              <div className="bg-white rounded-xl border border-[#dce5de] p-5 space-y-3">
                <h3 className="text-sm font-bold text-[#14533c] flex items-center gap-1.5">
                  <Download className="w-4 h-4" />
                  ส่งออกรายงานและไฟล์สำรองข้อมูล (ป้องกัน Formula Injection)
                </h3>
                <div className="grid sm:grid-cols-2 gap-2 text-xs">
                  <button
                    type="button"
                    onClick={handleExportMasterCsv}
                    className="px-3 py-2 rounded-lg border border-[#cfdcd3] font-semibold hover:bg-[#f6f8f5] text-left"
                  >
                    1. ทะเบียนบริจาคทั้งหมด (CSV)
                  </button>
                  <button
                    type="button"
                    onClick={handleExportPublicCsv}
                    className="px-3 py-2 rounded-lg border border-[#cfdcd3] font-semibold hover:bg-[#f6f8f5] text-left"
                  >
                    2. ทำเนียบสาธารณะ (CSV)
                  </button>
                  <button
                    type="button"
                    onClick={handleExportBankCsv}
                    className="px-3 py-2 rounded-lg border border-[#cfdcd3] font-semibold hover:bg-[#f6f8f5] text-left"
                  >
                    3. รายการธนาคาร (CSV)
                  </button>
                  <button
                    type="button"
                    onClick={handleExportHandoverCsv}
                    className="px-3 py-2 rounded-lg border border-[#cfdcd3] font-semibold hover:bg-[#f6f8f5] text-left"
                  >
                    4. ชุดนำส่งเงินสด (CSV)
                  </button>
                  <button
                    type="button"
                    onClick={handleExportAuditCsv}
                    className="px-3 py-2 rounded-lg border border-[#cfdcd3] font-semibold hover:bg-[#f6f8f5] text-left"
                  >
                    5. บันทึกตรวจสอบย้อนหลัง (CSV)
                  </button>
                  <button
                    type="button"
                    onClick={handleExportJsonBackup}
                    className="px-3 py-2 rounded-lg bg-[#14533c] text-white font-bold hover:bg-[#0e3d2b] text-left"
                  >
                    สำรองฐานข้อมูลทั้งหมด (JSON)
                  </button>
                </div>
              </div>

              {/* Staging Seed / Clear Box */}
              <div className="bg-[#fffaf0] rounded-xl border border-[#e4cc92] p-4 space-y-2.5">
                <h3 className="text-sm font-bold text-[#7c490c] flex items-center gap-1.5">
                  <Database className="w-4 h-4" />
                  ข้อมูลทดสอบสังเคราะห์ (Staging เท่านั้น)
                </h3>
                <p className="text-xs text-[#8c520d]">
                  สร้างชุดข้อมูลสังเคราะห์ครบตามเกณฑ์ตรวจรับ (consent 4 ระดับ, ทศนิยม 2 ตำแหน่ง, เงินสด 600+400, ยอดไม่ทราบชื่อ 6,000 + สลิปรอรวม) และสามารถล้างข้อมูลทั้งหมดก่อนขึ้นใช้งานจริง
                </p>
                {settings.environment === 'production' ? (
                  <p className="text-xs font-bold text-[#b42318]">
                    ปิดใช้งานอัตโนมัติในโหมด Production เพื่อปกป้องข้อมูลบริจาคจริง
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleSeedStaging}
                      className="px-3.5 py-2 rounded-lg bg-[#8c520d] text-white text-xs font-bold hover:brightness-110"
                    >
                      เตรียมข้อมูลทดสอบสังเคราะห์
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleClearStaging}
                      className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg border border-[#fecdca] bg-white text-[#b42318] text-xs font-bold hover:bg-[#fef3f2]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      ล้างข้อมูลทดสอบทั้งหมด
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Append-only Audit Log Table */}
          <section className="bg-white rounded-xl border border-[#dce5de] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#dce5de] bg-[#fbfcfb] flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#14533c] flex items-center gap-1.5">
                <History className="w-4 h-4" />
                ประวัติการตรวจสอบย้อนหลัง (Append-only Audit Log — ล่าสุด {auditEvents.length} รายการ)
              </h3>
            </div>
            <div className="overflow-x-auto mw-scroll max-h-80">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#f6f8f5] text-[#5a6c60] sticky top-0 border-b border-[#dce5de]">
                  <tr>
                    <th className="px-3 py-2">วัน-เวลา</th>
                    <th className="px-3 py-2">ผู้ดำเนินการ</th>
                    <th className="px-3 py-2">การกระทำ / รายการ</th>
                    <th className="px-3 py-2">รายละเอียด / เหตุผล</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf2ee]">
                  {auditEvents.map((ev) => (
                    <tr key={ev.id}>
                      <td className="px-3 py-2 whitespace-nowrap text-[#5a6c60] tabular-nums">
                        {formatThaiDateTime(ev.createdAt)}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className="font-semibold text-[#1e2d24]">{ev.actorName}</span>{' '}
                        <span className="text-[#5a6c60]">({ev.actorRole})</span>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] text-[#14533c]">
                        {ev.action} · {ev.entityId}
                      </td>
                      <td className="px-3 py-2 text-[#1e2d24]">
                        {ev.afterSummary || ev.beforeSummary || '-'}
                        {ev.reason && (
                          <span className="text-[#8c520d]"> · เหตุผล: {ev.reason}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Modal: Director Edit Any Status */}
      <Modal
        open={Boolean(editDonation)}
        onClose={() => setEditDonation(null)}
        title={`แก้ไขข้อมูลรายการทุกสถานะ (${editDonation?.id || ''})`}
        subtitle="บันทึก Audit Log พร้อมเหตุผลทุกครั้ง"
        size="lg"
      >
        <form onSubmit={handleDirectorEditSubmit} className="space-y-3.5">
          {willReopenEdit && (
            <div className="p-3 rounded-lg bg-[#fff7e6] border border-[#e4cc92] text-xs text-[#7c490c] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                <strong>แจ้งเตือนการเปิดตรวจซ้ำ:</strong> ท่านกำลังแก้ไขยอดเงิน วันที่ ช่องทาง หรือธนาคาร
                ระบบจะระงับยอดออกจากหน้าสาธารณะ ปลดการเชื่อมโยงเดิม (โดยไม่แก้ยอด Statement ธนาคาร)
                และส่งกลับเข้าคิวตรวจสอบและยืนยันใหม่
              </span>
            </div>
          )}

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">ชื่อผู้บริจาค *</label>
              <input
                type="text"
                value={edName}
                onChange={(e) => setEdName(e.target.value)}
                required
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">ชื่อแสดงสาธารณะ</label>
              <input
                type="text"
                value={edDisplay}
                onChange={(e) => setEdDisplay(e.target.value)}
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">จำนวนเงิน (บาท) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={edAmountBaht}
                onChange={(e) => setEdAmountBaht(e.target.value)}
                required
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">วันที่บริจาค *</label>
              <input
                type="date"
                value={edDate}
                onChange={(e) => setEdDate(e.target.value)}
                required
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">หมวดผู้บริจาค</label>
              <select
                value={edCategory}
                onChange={(e) => setEdCategory(e.target.value)}
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">ระดับการเผยแพร่</label>
              <select
                value={edConsent}
                onChange={(e) => setEdConsent(e.target.value as ConsentLevel)}
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
              >
                {(Object.keys(CONSENT_LABELS) as ConsentLevel[]).map((k) => (
                  <option key={k} value={k}>
                    {CONSENT_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">ช่องทาง</label>
              <select
                value={edKind}
                onChange={(e) => setEdKind(e.target.value as DonationKind)}
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
              >
                <option value="transfer">โอนเงิน (transfer)</option>
                <option value="cash">เงินสด (cash)</option>
                <option value="bank">เงินโอน Statement (bank)</option>
              </select>
            </div>
            {edKind !== 'cash' && (
              <div>
                <label className="block text-xs font-semibold mb-1">ธนาคาร</label>
                <select
                  value={edBank}
                  onChange={(e) => setEdBank(e.target.value)}
                  className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
                >
                  {BANKS.map((b) => (
                    <option key={b} value={b}>
                      ธนาคาร{b}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold mb-1">ผู้รับเงิน / แหล่งที่มา</label>
              <input
                type="text"
                value={edKind === 'cash' ? edCollector : edSource}
                onChange={(e) =>
                  edKind === 'cash' ? setEdCollector(e.target.value) : setEdSource(e.target.value)
                }
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">เหตุผลการแก้ไข (บังคับ) *</label>
            <input
              type="text"
              value={edReason}
              onChange={(e) => setEdReason(e.target.value)}
              required
              placeholder="เช่น แก้ไขตัวสะกดชื่อผู้บริจาค หรือปรับยอดที่บันทึกผิด"
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setEditDonation(null)}
              className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-bold"
            >
              {busy ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Add Staff User */}
      <Modal
        open={addUserOpen}
        onClose={() => setAddUserOpen(false)}
        title="เพิ่มบัญชีเจ้าหน้าที่ใหม่"
        size="sm"
      >
        <form onSubmit={handleAddUser} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold mb-1">ชื่อผู้ใช้ *</label>
            <input
              type="text"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              required
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">บทบาท *</label>
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as StaffRole)}
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
            >
              {ROLE_ALLOWLIST.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">รหัสผ่าน (อย่างน้อย 8 ตัว) *</label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              minLength={8}
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setAddUserOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-bold"
            >
              สร้างบัญชี
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Reset Password */}
      <Modal
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title={`รีเซ็ตรหัสผ่าน: ${resetTarget?.username || ''}`}
        subtitle="การรีเซ็ตจะยกเลิกเซสชันเดิมของผู้ใช้นี้ทันที"
        size="sm"
      >
        <form onSubmit={handleResetPw} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold mb-1">รหัสผ่านใหม่ (อย่างน้อย 8 ตัว) *</label>
            <input
              type="password"
              value={resetPw}
              onChange={(e) => setResetPw(e.target.value)}
              required
              minLength={8}
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setResetTarget(null)}
              className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-bold"
            >
              ยืนยันรีเซ็ตรหัส
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Roster JSON Import (mw36-roster-v1) */}
      <Modal
        open={rosterModalOpen}
        onClose={() => setRosterModalOpen(false)}
        title="นำเข้ารายชื่อเจ้าหน้าที่ (MW36-users.json / mw36-roster-v1)"
        subtitle="ระบบปฏิเสธรหัสผ่าน/digest และสร้างบัญชีสถานะรอรับสิทธิ์พร้อมรหัสเปิดใช้งานแบบใช้ครั้งเดียว"
        size="md"
      >
        <div className="space-y-4">
          <label className="flex items-center justify-center gap-2 p-4 rounded-xl border-2 border-dashed border-[#9fb3a5] bg-[#f6f8f5] text-xs font-semibold text-[#14533c] cursor-pointer hover:bg-[#edf2ee]">
            <Upload className="w-4 h-4" />
            <span>เลือกไฟล์ MW36-users.json (schema: mw36-roster-v1)</span>
            <input
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleRosterFileChange(f);
              }}
            />
          </label>

          {rosterPreview && (
            <div className="space-y-3 text-xs">
              <div className="p-3 rounded-lg bg-[#e9f3ee] border border-[#b9dbc9]">
                <p className="font-bold text-[#14533c]">
                  ผ่านการตรวจสอบ {rosterPreview.valid.length} รายการ · ไม่ผ่าน/ซ้ำ{' '}
                  {rosterPreview.rejected.length} รายการ
                </p>
              </div>
              {rosterPreview.rejected.length > 0 && (
                <div className="p-2.5 rounded-lg bg-[#fef3f2] border border-[#fecdca] text-[#b42318] space-y-0.5">
                  {rosterPreview.rejected.map((r, i) => (
                    <p key={i}>
                      • {r.username}: {r.reason}
                    </p>
                  ))}
                </div>
              )}
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy || rosterPreview.valid.length === 0}
                  onClick={handleConfirmRosterImport}
                  className="px-4 py-2 rounded-lg bg-[#14533c] text-white font-bold disabled:opacity-50"
                >
                  ยืนยันนำเข้า {rosterPreview.valid.length} บัญชี
                </button>
              </div>
            </div>
          )}

          {rosterImportedCodes.length > 0 && (
            <div className="space-y-2 text-xs">
              <p className="font-bold text-[#14533c]">
                รหัสเปิดใช้งานแบบใช้ครั้งเดียว (ส่งมอบให้เจ้าหน้าที่แต่ละท่านเพื่อตั้งรหัสผ่านเอง):
              </p>
              <div className="divide-y divide-[#edf2ee] border border-[#dce5de] rounded-lg">
                {rosterImportedCodes.map((c) => (
                  <div key={c.username} className="px-3 py-2 flex items-center justify-between">
                    <span>
                      <strong>{c.username}</strong> ({ROLE_LABELS[c.role]})
                    </span>
                    <code className="font-mono font-bold text-[#8c520d] bg-[#fffaf0] px-2 py-0.5 rounded border border-[#e4cc92]">
                      {c.activationCode}
                    </code>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
