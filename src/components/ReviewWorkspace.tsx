import React, { useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  Plus,
  CheckCircle2,
  AlertTriangle,
  Paperclip,
  Landmark,
  Banknote,
  Upload,
  Download,
} from 'lucide-react';
import {
  BANKS,
  BANK_TYPE_LABELS,
  PURPOSE_LABELS,
  formatSatang,
  formatThaiDate,
  previewBankStatementCsv,
  satangToBaht,
  todayBangkok,
} from '../lib/domain';
import {
  commitBankStatementImport,
  createManualBankTransaction,
  reconcileCashDeposit,
  reviewCashDonationOrHandover,
  reviewTransferDonation,
  reviewUnknownBankIncome,
  updateBankClassification,
  type StaffActor,
} from '../lib/firestoreRepo';
import { triggerBlobDownload } from '../lib/mediaStore';
import { Modal } from './Modal';
import { EvidenceViewerModal } from './EvidenceViewerModal';
import type {
  BankName,
  BankTransaction,
  BankTxPurpose,
  BankTxType,
  Donation,
  EvidenceMeta,
  Handover,
} from '../types';

interface ReviewWorkspaceProps {
  actor: StaffActor;
  donations: Donation[];
  handovers: Handover[];
  bankTx: BankTransaction[];
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export function ReviewWorkspace({
  actor,
  donations,
  handovers,
  bankTx,
  onRefresh,
  onToast,
}: ReviewWorkspaceProps) {
  const [tab, setTab] = useState<'claims' | 'bank' | 'deposit'>('claims');
  const [evModal, setEvModal] = useState<{ title: string; items: EvidenceMeta[] } | null>(null);

  // Cash review modal state
  const [cashTarget, setCashTarget] = useState<Donation | null>(null);
  const [cashActualBaht, setCashActualBaht] = useState('');
  const [cashReceipt, setCashReceipt] = useState('');
  const [cashNote, setCashNote] = useState('');
  const [busy, setBusy] = useState(false);

  // Transfer review modal state
  const [transferTarget, setTransferTarget] = useState<Donation | null>(null);
  const [selectedBankId, setSelectedBankId] = useState('');
  const [manualBankDate, setManualBankDate] = useState(todayBangkok());
  const [manualBankRef, setManualBankRef] = useState('');
  const [transferNote, setTransferNote] = useState('');

  // Manual bank tx modal
  const [bankAddOpen, setBankAddOpen] = useState(false);
  const [newBankName, setNewBankName] = useState<BankName>('ออมสิน');
  const [newBankDate, setNewBankDate] = useState(todayBangkok());
  const [newBankAmount, setNewBankAmount] = useState('');
  const [newBankRef, setNewBankRef] = useState('');
  const [newBankType, setNewBankType] = useState<BankTxType>('incoming');
  const [newBankPurpose, setNewBankPurpose] = useState<BankTxPurpose>('unknown');
  const [newBankNote, setNewBankNote] = useState('');

  // Bank CSV import modal
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvFileName, setCsvFileName] = useState('');
  const [csvText, setCsvText] = useState('');

  // Bank classify modal
  const [classifyTarget, setClassifyTarget] = useState<BankTransaction | null>(null);
  const [classifyType, setClassifyType] = useState<BankTxType>('other');
  const [classifyPurpose, setClassifyPurpose] = useState<BankTxPurpose>('other');
  const [classifyNote, setClassifyNote] = useState('');

  // Unknown bank income review modal
  const [bankReviewTarget, setBankReviewTarget] = useState<BankTransaction | null>(null);
  const [bankClaimId, setBankClaimId] = useState('unknown');
  const [bankReviewNote, setBankReviewNote] = useState('');

  // Deposit reconciliation modal
  const [depositBankTarget, setDepositBankTarget] = useState<BankTransaction | null>(null);
  const [depositHandoverIds, setDepositHandoverIds] = useState<string[]>([]);
  const [depositNote, setDepositNote] = useState('');

  const pendingClaims = useMemo(
    () => donations.filter((d) => d.status === 'pending_review' && !d.cancelledAt && !d.mergedInto),
    [donations]
  );

  // Deduplicate handover groups in claims list
  const claimUnits = useMemo(() => {
    const seenHo = new Set<string>();
    const list: Array<{ primary: Donation; group: Donation[]; handover: Handover | null }> = [];
    for (const d of pendingClaims) {
      if (d.handoverId) {
        if (seenHo.has(d.handoverId)) continue;
        seenHo.add(d.handoverId);
        const ho = handovers.find((h) => h.id === d.handoverId) || null;
        const grp = ho
          ? donations.filter((x) => ho.donationIds.includes(x.id))
          : [d];
        list.push({ primary: d, group: grp, handover: ho });
      } else {
        list.push({ primary: d, group: [d], handover: null });
      }
    }
    return list;
  }, [pendingClaims, handovers, donations]);

  const csvPreview = useMemo(() => {
    if (!csvText.trim()) return null;
    return previewBankStatementCsv(csvText, bankTx);
  }, [csvText, bankTx]);

  const matchingBankCandidates = useMemo(() => {
    if (!transferTarget) return [];
    return bankTx.filter((b) => {
      if (b.type !== 'incoming' || b.purpose === 'other' || b.reviewId) return false;
      if (b.bank !== transferTarget.bank || b.amountSatang !== transferTarget.amountSatang) return false;
      if (b.donationId) {
        // Allow matching previously verified UNKNOWN-donor bank tx for late-slip merge!
        const master = donations.find((x) => x.id === b.donationId);
        return Boolean(master && master.status === 'verified' && master.identity === 'unknown');
      }
      return true;
    });
  }, [transferTarget, bankTx, donations]);

  const receivedHandovers = useMemo(
    () => handovers.filter((h) => h.status === 'received'),
    [handovers]
  );

  const openDepositBankTxs = useMemo(
    () =>
      bankTx.filter(
        (b) => b.type === 'cash_deposit' && b.purpose !== 'other' && (!b.handoverIds || b.handoverIds.length === 0)
      ),
    [bankTx]
  );

  const openCashReview = (primary: Donation, expectedSatang: number) => {
    setCashTarget(primary);
    setCashActualBaht(String(satangToBaht(expectedSatang)));
    setCashReceipt(primary.receipt || '');
    setCashNote('');
  };

  const handleCashReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cashTarget) return;
    setBusy(true);
    try {
      const res = await reviewCashDonationOrHandover({
        actor,
        donationId: cashTarget.id,
        actualBaht: cashActualBaht,
        receipt: cashReceipt,
        note: cashNote,
      });
      setCashTarget(null);
      await onRefresh();
      if (res.matched) {
        onToast('success', `ตรวจนับเงินสดตรงยอด ส่งชุด ${res.handoverId} ให้ผู้ยืนยันยอดแล้ว`);
      } else {
        onToast('info', 'บันทึกยอดไม่ตรงแล้ว — รายการถูกระงับไว้และยังไม่นับรวมยอด');
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถบันทึกการตรวจเงินสดได้');
    } finally {
      setBusy(false);
    }
  };

  const openTransferReview = (d: Donation) => {
    setTransferTarget(d);
    setSelectedBankId('');
    setManualBankDate(d.date);
    setManualBankRef(d.ref || '');
    setTransferNote('');
  };

  const handleTransferReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTarget || !selectedBankId) return;
    setBusy(true);
    try {
      await reviewTransferDonation({
        actor,
        donationId: transferTarget.id,
        bankId: selectedBankId,
        manualBankDate,
        manualBankRef,
        manualAmountBaht: satangToBaht(transferTarget.amountSatang),
        note: transferNote,
        existingTxs: bankTx,
      });
      setTransferTarget(null);
      await onRefresh();
      onToast('success', `จับคู่รายการโอน ${transferTarget.id} และส่งต่อผู้ยืนยันยอดแล้ว`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถตรวจจับคู่เงินโอนได้');
    } finally {
      setBusy(false);
    }
  };

  const handleAddManualBank = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const created = await createManualBankTransaction({
        actor,
        bank: newBankName,
        date: newBankDate,
        amountBaht: newBankAmount,
        ref: newBankRef,
        type: newBankType,
        purpose: newBankPurpose,
        note: newBankNote,
        existingTxs: bankTx,
      });
      setBankAddOpen(false);
      setNewBankAmount('');
      setNewBankRef('');
      setNewBankNote('');
      await onRefresh();
      onToast('success', `เพิ่มรายการธนาคาร ${created.id} เรียบร้อยแล้ว`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถเพิ่มรายการธนาคารได้');
    } finally {
      setBusy(false);
    }
  };

  const handleCommitCsv = async () => {
    if (!csvPreview || csvPreview.valid.length === 0) return;
    setBusy(true);
    try {
      const res = await commitBankStatementImport({
        actor,
        fileName: csvFileName || 'statement.csv',
        csvText,
        existingTxs: bankTx,
      });
      setCsvModalOpen(false);
      setCsvText('');
      setCsvFileName('');
      await onRefresh();
      onToast(
        'success',
        `นำเข้า Statement สำเร็จ ${res.importedCount} รายการ (ข้ามซ้ำ ${res.duplicateCount}, ไม่ผ่าน ${res.invalidCount})`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถนำเข้า CSV ได้');
    } finally {
      setBusy(false);
    }
  };

  const downloadSampleStatementCsv = () => {
    const sample = [
      'Entry_ID,Bank,Date,Amount,Reference,Type,Purpose,Note',
      `ST-${Date.now().toString().slice(-4)}-1,ออมสิน,${todayBangkok()},5000.00,GSB-REF-001,incoming,project,ตัวอย่างเงินโอนเข้า`,
      `ST-${Date.now().toString().slice(-4)}-2,กรุงไทย,${todayBangkok()},1000.00,KTB-DEP-001,cash_deposit,project,ตัวอย่างนำฝากเงินสด`,
    ].join('\n');
    triggerBlobDownload(new Blob(['\ufeff' + sample], { type: 'text/csv;charset=utf-8' }), 'MW36-statement-sample.csv');
  };

  const handleClassifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!classifyTarget) return;
    setBusy(true);
    try {
      await updateBankClassification({
        actor,
        bankId: classifyTarget.id,
        type: classifyType,
        purpose: classifyPurpose,
        note: classifyNote,
      });
      setClassifyTarget(null);
      await onRefresh();
      onToast('success', 'จัดประเภทรายการธนาคารเรียบร้อยแล้ว');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถจัดประเภทได้');
    } finally {
      setBusy(false);
    }
  };

  const handleReviewBankIncomeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bankReviewTarget) return;
    setBusy(true);
    try {
      await reviewUnknownBankIncome({
        actor,
        bankId: bankReviewTarget.id,
        claimId: bankClaimId,
        note: bankReviewNote,
      });
      setBankReviewTarget(null);
      await onRefresh();
      onToast('success', 'ส่งรายการเงินเข้าธนาคารให้ผู้มีอำนาจยืนยันแล้ว');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถส่งตรวจสอบได้');
    } finally {
      setBusy(false);
    }
  };

  const handleReconcileDepositSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!depositBankTarget) return;
    setBusy(true);
    try {
      await reconcileCashDeposit({
        actor,
        bankId: depositBankTarget.id,
        handoverIds: depositHandoverIds,
        note: depositNote,
      });
      setDepositBankTarget(null);
      setDepositHandoverIds([]);
      setDepositNote('');
      await onRefresh();
      onToast('success', 'กระทบยอดนำฝากเงินสดเรียบร้อยแล้ว (ไม่นับยอดบริจาคซ้ำ)');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถกระทบยอดนำฝากได้');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* 3 Review Tabs matching prototype v3.js */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#dce5de] pb-2">
        <button
          type="button"
          onClick={() => setTab('claims')}
          className={`px-4 py-2 rounded-lg text-sm font-bold transition-colors ${
            tab === 'claims'
              ? 'bg-[#14533c] text-white'
              : 'bg-white border border-[#cfdcd3] text-[#1e2d24] hover:bg-[#f6f8f5]'
          }`}
        >
          1. รายการแจ้งบริจาค ({claimUnits.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('bank')}
          className={`px-4 py-2 rounded-lg text-sm font-bold transition-colors ${
            tab === 'bank'
              ? 'bg-[#14533c] text-white'
              : 'bg-white border border-[#cfdcd3] text-[#1e2d24] hover:bg-[#f6f8f5]'
          }`}
        >
          2. รายการธนาคาร ({bankTx.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('deposit')}
          className={`px-4 py-2 rounded-lg text-sm font-bold transition-colors ${
            tab === 'deposit'
              ? 'bg-[#14533c] text-white'
              : 'bg-white border border-[#cfdcd3] text-[#1e2d24] hover:bg-[#f6f8f5]'
          }`}
        >
          3. นำฝากเงินสด ({openDepositBankTxs.length} / ชุดรอฝาก {receivedHandovers.length})
        </button>
      </div>

      {/* TAB 1: Pending Claims */}
      {tab === 'claims' && (
        <section className="bg-white rounded-xl border border-[#dce5de] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#dce5de] bg-[#fbfcfb]">
            <h3 className="text-sm font-bold text-[#14533c]">
              คิวตรวจนับเงินสดและจับคู่หลักฐานโอนเงิน
            </h3>
            <p className="text-xs text-[#5a6c60]">
              ระบบบังคับแยกหน้าที่ (SoD): ผู้ตรวจสอบต้องเป็นคนละคนกับผู้บันทึก ผู้รับเงินสด และผู้บันทึก Statement
            </p>
          </div>
          <div className="overflow-x-auto mw-scroll">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="bg-[#f6f8f5] text-[#5a6c60] border-b border-[#dce5de] text-xs">
                <tr>
                  <th className="px-3.5 py-2.5">รหัส / วันที่</th>
                  <th className="px-3.5 py-2.5">รายละเอียดรายการ</th>
                  <th className="px-3.5 py-2.5">ช่องทาง / ผู้บันทึก</th>
                  <th className="px-3.5 py-2.5 text-right">ยอดแจ้ง</th>
                  <th className="px-3.5 py-2.5 text-right">ดำเนินการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf2ee]">
                {claimUnits.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-xs text-[#5a6c60]">
                      ไม่มีรายการรอตรวจสอบในขณะนี้
                    </td>
                  </tr>
                ) : (
                  claimUnits.map(({ primary, group, handover }) => {
                    const expectedSatang = handover
                      ? handover.expectedSatang
                      : group.reduce((acc, x) => acc + x.amountSatang, 0);
                    const allEvidence = group.flatMap((x) => x.evidenceIds || []);
                    const selfEntered = group.some(
                      (x) =>
                        x.createdByUid === actor.uid ||
                        x.collectorUid === actor.uid ||
                        x.lastEditorUid === actor.uid
                    );

                    return (
                      <tr key={handover ? handover.id : primary.id} className="hover:bg-[#fbfcfb]">
                        <td className="px-3.5 py-3 whitespace-nowrap">
                          <p className="font-mono text-xs font-bold text-[#14533c]">
                            {handover ? handover.id : primary.id}
                          </p>
                          <p className="text-[11px] text-[#5a6c60]">
                            {formatThaiDate(handover ? handover.date : primary.date)}
                          </p>
                        </td>
                        <td className="px-3.5 py-3">
                          {handover ? (
                            <div>
                              <p className="font-bold text-[#1e2d24]">
                                ชุดนำส่งเงินสด ({group.length} รายการ)
                              </p>
                              <p className="text-xs text-[#5a6c60]">
                                {group.map((g) => `${g.name} (${formatSatang(g.amountSatang)})`).join(', ')}
                              </p>
                            </div>
                          ) : (
                            <div>
                              <p className="font-bold text-[#1e2d24]">{primary.name}</p>
                              <p className="text-xs text-[#5a6c60]">
                                {primary.category} · {primary.ref ? `Ref: ${primary.ref}` : primary.note || '-'}
                              </p>
                            </div>
                          )}
                          {primary.issue && (
                            <p className="text-[11px] text-[#b42318] flex items-center gap-1 mt-1 font-semibold">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              {primary.issue}
                            </p>
                          )}
                        </td>
                        <td className="px-3.5 py-3 text-xs">
                          <p className="font-semibold text-[#1e2d24]">
                            {primary.kind === 'cash' ? 'เงินสด' : `โอน ${primary.bank}`}
                          </p>
                          <p className="text-[#5a6c60]">
                            บันทึกโดย: {primary.createdByName}
                          </p>
                        </td>
                        <td className="px-3.5 py-3 text-right font-extrabold tabular-nums whitespace-nowrap text-[#8c520d]">
                          {formatSatang(expectedSatang)} บาท
                        </td>
                        <td className="px-3.5 py-3 text-right whitespace-nowrap space-x-1.5">
                          {allEvidence.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setEvModal({
                                  title: handover ? handover.id : primary.id,
                                  items: allEvidence,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded border border-[#cfdcd3] text-xs hover:bg-[#f6f8f5]"
                            >
                              <Paperclip className="w-3.5 h-3.5" />
                              หลักฐาน ({allEvidence.length})
                            </button>
                          )}
                          {selfEntered ? (
                            <span className="text-[11px] font-semibold text-[#b42318]">
                              แยกหน้าที่ (บันทึกเอง)
                            </span>
                          ) : primary.kind === 'cash' ? (
                            <button
                              type="button"
                              onClick={() => openCashReview(primary, expectedSatang)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#14533c] text-white text-xs font-bold hover:bg-[#0e3d2b]"
                            >
                              <Banknote className="w-3.5 h-3.5" />
                              ตรวจนับเงินสด
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openTransferReview(primary)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#14533c] text-white text-xs font-bold hover:bg-[#0e3d2b]"
                            >
                              <Landmark className="w-3.5 h-3.5" />
                              ตรวจจับคู่บัญชี
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 2: Bank Transactions & Statement CSV Import */}
      {tab === 'bank' && (
        <section className="bg-white rounded-xl border border-[#dce5de] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#dce5de] bg-[#fbfcfb] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#14533c]">
                รายการเคลื่อนไหวบัญชีธนาคาร (ออมสิน / กรุงไทย)
              </h3>
              <p className="text-xs text-[#5a6c60]">
                นำเข้าจาก Statement CSV (ตรวจซ้ำก่อนนำเข้า) หรือบันทึกจากสมุดบัญชี และจัดประเภทรายการ
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={downloadSampleStatementCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#cfdcd3] bg-white text-xs font-semibold hover:bg-[#f6f8f5]"
              >
                <Download className="w-3.5 h-3.5" />
                ไฟล์ตัวอย่าง CSV
              </button>
              <button
                type="button"
                onClick={() => setCsvModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#14533c] text-[#14533c] text-xs font-bold hover:bg-[#e9f3ee]"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                นำเข้า Statement CSV
              </button>
              <button
                type="button"
                onClick={() => setBankAddOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#14533c] text-white text-xs font-bold hover:bg-[#0e3d2b]"
              >
                <Plus className="w-3.5 h-3.5" />
                เพิ่มรายการธนาคาร
              </button>
            </div>
          </div>

          <div className="overflow-x-auto mw-scroll">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="bg-[#f6f8f5] text-[#5a6c60] border-b border-[#dce5de] text-xs">
                <tr>
                  <th className="px-3.5 py-2.5">รหัส / วันที่</th>
                  <th className="px-3.5 py-2.5">ธนาคาร / Ref</th>
                  <th className="px-3.5 py-2.5">ประเภท / โครงการ</th>
                  <th className="px-3.5 py-2.5 text-right">จำนวนเงิน</th>
                  <th className="px-3.5 py-2.5">สถานะเชื่อมโยง</th>
                  <th className="px-3.5 py-2.5 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf2ee]">
                {bankTx.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-xs text-[#5a6c60]">
                      ยังไม่มีรายการบัญชีธนาคาร
                    </td>
                  </tr>
                ) : (
                  bankTx.map((b) => {
                    const isLinked = Boolean(b.donationId || b.reviewId || b.handoverIds?.length);
                    const canSendUnknown =
                      b.type === 'incoming' &&
                      b.purpose !== 'other' &&
                      !isLinked &&
                      b.createdByUid !== actor.uid;

                    return (
                      <tr key={b.id} className="hover:bg-[#fbfcfb]">
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <p className="font-mono text-xs font-bold text-[#14533c]">{b.id}</p>
                          <p className="text-[11px] text-[#5a6c60]">{formatThaiDate(b.date)}</p>
                        </td>
                        <td className="px-3.5 py-2.5">
                          <p className="font-semibold text-[#1e2d24]">ธนาคาร{b.bank}</p>
                          <p className="text-[11px] font-mono text-[#5a6c60]">{b.ref || '-'}</p>
                        </td>
                        <td className="px-3.5 py-2.5 text-xs">
                          <p className="font-medium text-[#1e2d24]">{BANK_TYPE_LABELS[b.type]}</p>
                          <p className="text-[11px] text-[#5a6c60]">
                            {PURPOSE_LABELS[b.purpose]} · {b.note || '-'}
                          </p>
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-bold tabular-nums whitespace-nowrap">
                          {formatSatang(b.amountSatang)}
                        </td>
                        <td className="px-3.5 py-2.5 text-xs">
                          {b.donationId ? (
                            <span className="font-semibold text-[#14533c]">
                              ยืนยันแล้ว ({b.donationId})
                            </span>
                          ) : b.reviewId ? (
                            <span className="font-semibold text-[#8c520d]">
                              รอยืนยัน ({b.reviewId})
                            </span>
                          ) : b.handoverIds?.length ? (
                            <span className="font-semibold text-[#14533c]">
                              กระทบนำฝาก ({b.handoverIds.join(', ')})
                            </span>
                          ) : b.purpose === 'other' ? (
                            <span className="text-[#5a6c60]">ไม่ใช่โครงการ</span>
                          ) : (
                            <span className="text-[#8c520d] font-medium">รอจับคู่</span>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1.5">
                          {!isLinked && (
                            <button
                              type="button"
                              onClick={() => {
                                setClassifyTarget(b);
                                setClassifyType(b.type);
                                setClassifyPurpose(b.purpose);
                                setClassifyNote(b.note || '');
                              }}
                              className="px-2.5 py-1 rounded border border-[#cfdcd3] text-xs font-semibold hover:bg-[#f6f8f5]"
                            >
                              จัดประเภท
                            </button>
                          )}
                          {canSendUnknown && (
                            <button
                              type="button"
                              onClick={() => {
                                setBankReviewTarget(b);
                                setBankClaimId('unknown');
                                setBankReviewNote('ตรวจพบเงินเข้าโครงการใน Statement');
                              }}
                              className="px-2.5 py-1 rounded bg-[#14533c] text-white text-xs font-bold hover:bg-[#0e3d2b]"
                            >
                              ส่งยืนยันยอด
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 3: Cash Deposit Reconciliation */}
      {tab === 'deposit' && (
        <section className="space-y-4">
          <div className="p-4 rounded-xl bg-[#e9f3ee] border border-[#b9dbc9] text-xs text-[#0e3d2b]">
            <strong>หลักการกระทบยอดนำฝากเงินสด:</strong> เงินสดถูกนับรวมในยอดบริจาคตั้งแต่ขั้นตอนยืนยันรับเงินสดแล้ว
            การจับคู่รายการนำฝากเงินสดในหน้านี้ใช้เพื่อตรวจสอบว่าเงินสดถูกนำเข้าบัญชีธนาคารครบถ้วน <strong>โดยไม่เพิ่มยอดบริจาคซ้ำ</strong>
          </div>

          <div className="bg-white rounded-xl border border-[#dce5de] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#dce5de] bg-[#fbfcfb]">
              <h3 className="text-sm font-bold text-[#14533c]">
                รายการนำฝากเงินสดในบัญชีที่รอกระทบยอด ({openDepositBankTxs.length})
              </h3>
            </div>
            <div className="divide-y divide-[#edf2ee]">
              {openDepositBankTxs.length === 0 ? (
                <p className="p-6 text-center text-xs text-[#5a6c60]">
                  ไม่มีรายการนำฝากเงินสดค้างกระทบยอด (สามารถเพิ่มรายการธนาคารประเภท "นำฝากเงินสด" ในแท็บที่ 2)
                </p>
              ) : (
                openDepositBankTxs.map((b) => (
                  <div
                    key={b.id}
                    className="p-4 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="text-xs">
                      <p className="font-bold text-[#1e2d24] text-sm">
                        {b.id} · ธนาคาร{b.bank} · {formatSatang(b.amountSatang)} บาท
                      </p>
                      <p className="text-[#5a6c60]">
                        วันที่ {formatThaiDate(b.date)} · Ref: {b.ref || '-'} · บันทึกโดย {b.createdByName}
                      </p>
                    </div>
                    {b.createdByUid === actor.uid ? (
                      <span className="text-xs font-semibold text-[#b42318]">
                        แยกหน้าที่ (บันทึก Statement เอง)
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setDepositBankTarget(b);
                          setDepositHandoverIds([]);
                          setDepositNote('');
                        }}
                        className="px-3.5 py-2 rounded-lg bg-[#14533c] text-white text-xs font-bold hover:bg-[#0e3d2b]"
                      >
                        เลือกชุดนำส่งมากระทบยอด
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      )}

      {/* Modal: Cash Count Verification */}
      <Modal
        open={Boolean(cashTarget)}
        onClose={() => setCashTarget(null)}
        title="ตรวจนับเงินสดและออกเลขที่ใบเสร็จ"
        subtitle={cashTarget ? `รายการ ${cashTarget.handoverId || cashTarget.id}` : ''}
        size="sm"
      >
        <form onSubmit={handleCashReviewSubmit} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
              ยอดเงินสดที่ตรวจนับได้จริง (บาท) *
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={cashActualBaht}
              onChange={(e) => setCashActualBaht(e.target.value)}
              required
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm tabular-nums"
            />
            <p className="text-[11px] text-[#5a6c60] mt-1">
              หากกรอกยอดไม่ตรงกับยอดแจ้ง ระบบจะบันทึกสถานะ "ไม่ตรงยอด" และระงับไม่ให้ส่งยืนยัน
            </p>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
              เลขที่ใบเสร็จรับเงิน / เอกสารรับมอบ (บังคับเมื่อยอดตรง)
            </label>
            <input
              type="text"
              value={cashReceipt}
              onChange={(e) => setCashReceipt(e.target.value)}
              placeholder="เช่น RC-2570-001"
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
              หมายเหตุการตรวจนับ *
            </label>
            <input
              type="text"
              value={cashNote}
              onChange={(e) => setCashNote(e.target.value)}
              required
              placeholder="เช่น ตรวจนับเงินสดครบถ้วนต่อหน้าผู้ส่งมอบ"
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setCashTarget(null)}
              className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-bold"
            >
              {busy ? 'กำลังบันทึก...' : 'บันทึกผลตรวจนับ'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Transfer Matching */}
      <Modal
        open={Boolean(transferTarget)}
        onClose={() => setTransferTarget(null)}
        title="ตรวจจับคู่รายการเงินโอนกับบัญชีธนาคาร"
        subtitle={
          transferTarget
            ? `${transferTarget.name} · ธนาคาร${transferTarget.bank} · ${formatSatang(
                transferTarget.amountSatang
              )} บาท`
            : ''
        }
        size="md"
      >
        <form onSubmit={handleTransferReviewSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#1e2d24] mb-1.5">
              เลือกรายการธนาคารที่ยอดและธนาคารตรงกัน *
            </label>
            <select
              value={selectedBankId}
              onChange={(e) => setSelectedBankId(e.target.value)}
              required
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
            >
              <option value="">-- เลือกรายการธนาคาร --</option>
              {matchingBankCandidates.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.id} · {formatThaiDate(b.date)} · {formatSatang(b.amountSatang)} บาท · Ref:{' '}
                  {b.ref || '-'} {b.donationId ? '(รวมเข้ายอดไม่ทราบชื่อเดิม)' : ''}
                </option>
              ))}
              <option value="manual">+ บันทึกตรงจากสมุดบัญชี / Statement (สร้างรายการใหม่)</option>
            </select>
          </div>

          {selectedBankId === 'manual' && (
            <div className="grid sm:grid-cols-2 gap-3 p-3.5 rounded-lg bg-[#f6f8f5] border border-[#dce5de]">
              <div>
                <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                  วันที่เงินเข้าในสมุดบัญชี *
                </label>
                <input
                  type="date"
                  value={manualBankDate}
                  onChange={(e) => setManualBankDate(e.target.value)}
                  required
                  className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                  เลขอ้างอิงในสมุดบัญชี
                </label>
                <input
                  type="text"
                  value={manualBankRef}
                  onChange={(e) => setManualBankRef(e.target.value)}
                  className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm font-mono bg-white"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
              หลักฐาน / หมายเหตุการตรวจสอบ *
            </label>
            <input
              type="text"
              value={transferNote}
              onChange={(e) => setTransferNote(e.target.value)}
              required
              placeholder="เช่น ตรวจตรงสลิปและ Statement ธนาคาร"
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setTransferTarget(null)}
              className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={busy || !selectedBankId}
              className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-bold disabled:opacity-50"
            >
              {busy ? 'กำลังส่ง...' : 'ส่งให้ผู้มีอำนาจยืนยันยอด'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Manual Bank Transaction */}
      <Modal
        open={bankAddOpen}
        onClose={() => setBankAddOpen(false)}
        title="เพิ่มรายการบัญชีธนาคาร"
        size="md"
      >
        <form onSubmit={handleAddManualBank} className="space-y-3.5">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">ธนาคาร</label>
              <select
                value={newBankName}
                onChange={(e) => setNewBankName(e.target.value as BankName)}
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
              >
                {BANKS.map((b) => (
                  <option key={b} value={b}>
                    ธนาคาร{b}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">วันที่เงินเข้า *</label>
              <input
                type="date"
                value={newBankDate}
                onChange={(e) => setNewBankDate(e.target.value)}
                required
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">จำนวนเงิน (บาท) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={newBankAmount}
                onChange={(e) => setNewBankAmount(e.target.value)}
                required
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">เลขอ้างอิง (Ref)</label>
              <input
                type="text"
                value={newBankRef}
                onChange={(e) => setNewBankRef(e.target.value)}
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">ประเภทรายการ</label>
              <select
                value={newBankType}
                onChange={(e) => setNewBankType(e.target.value as BankTxType)}
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
              >
                {(Object.keys(BANK_TYPE_LABELS) as BankTxType[]).map((k) => (
                  <option key={k} value={k}>
                    {BANK_TYPE_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">วัตถุประสงค์</label>
              <select
                value={newBankPurpose}
                onChange={(e) => setNewBankPurpose(e.target.value as BankTxPurpose)}
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
              >
                {(Object.keys(PURPOSE_LABELS) as BankTxPurpose[]).map((k) => (
                  <option key={k} value={k}>
                    {PURPOSE_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">หมายเหตุ</label>
            <input
              type="text"
              value={newBankNote}
              onChange={(e) => setNewBankNote(e.target.value)}
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setBankAddOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-bold"
            >
              บันทึกรายการธนาคาร
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Statement CSV Import with Preview */}
      <Modal
        open={csvModalOpen}
        onClose={() => setCsvModalOpen(false)}
        title="นำเข้า Statement ธนาคาร (CSV)"
        subtitle="ระบบตรวจสอบรายการซ้ำและรูปแบบข้อมูลก่อนยืนยันนำเข้าทุกครั้ง"
        size="lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setCsvModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm"
            >
              ปิด
            </button>
            <button
              type="button"
              disabled={busy || !csvPreview || csvPreview.valid.length === 0}
              onClick={handleCommitCsv}
              className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-bold disabled:opacity-50"
            >
              {busy
                ? 'กำลังนำเข้า...'
                : `ยืนยันนำเข้า ${csvPreview?.valid.length || 0} รายการ`}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <label className="flex items-center justify-center gap-2 p-4 rounded-xl border-2 border-dashed border-[#9fb3a5] bg-[#f6f8f5] text-sm font-semibold text-[#14533c] cursor-pointer hover:bg-[#edf2ee]">
            <Upload className="w-5 h-5" />
            <span>{csvFileName || 'เลือกไฟล์ Statement (.csv) — หัวคอลัมน์ Entry_ID, Bank, Date, Amount, Reference, Type, Purpose, Note'}</span>
            <input
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setCsvFileName(file.name);
                file.text().then((txt) => setCsvText(txt));
              }}
            />
          </label>

          {csvPreview && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2.5 text-center text-xs">
                <div className="p-3 rounded-lg bg-[#e9f3ee] border border-[#b9dbc9]">
                  <p className="text-[#0e3d2b] font-semibold">พร้อมนำเข้า</p>
                  <p className="text-xl font-extrabold text-[#14533c] tabular-nums">
                    {csvPreview.valid.length}
                  </p>
                  <p className="text-[11px] text-[#0e3d2b] tabular-nums">
                    {formatSatang(csvPreview.totalValidSatang)} บาท
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-[#fff7e6] border border-[#e4cc92]">
                  <p className="text-[#7c490c] font-semibold">รายการซ้ำ (ข้ามอัตโนมัติ)</p>
                  <p className="text-xl font-extrabold text-[#8c520d] tabular-nums">
                    {csvPreview.duplicates.length}
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-[#fef3f2] border border-[#fecdca]">
                  <p className="text-[#b42318] font-semibold">ข้อมูลไม่ถูกต้อง</p>
                  <p className="text-xl font-extrabold text-[#b42318] tabular-nums">
                    {csvPreview.invalid.length}
                  </p>
                </div>
              </div>

              {csvPreview.duplicates.length > 0 && (
                <div className="text-xs bg-[#fff7e6] p-3 rounded-lg border border-[#e4cc92] space-y-1">
                  <p className="font-bold text-[#7c490c]">รายการซ้ำที่ถูกปฏิเสธ:</p>
                  {csvPreview.duplicates.slice(0, 6).map((d) => (
                    <p key={`${d.rowNum}-${d.id}`} className="text-[#8c520d]">
                      แถว {d.rowNum} ({d.id}): {d.reason}
                    </p>
                  ))}
                </div>
              )}

              {csvPreview.invalid.length > 0 && (
                <div className="text-xs bg-[#fef3f2] p-3 rounded-lg border border-[#fecdca] space-y-1">
                  <p className="font-bold text-[#b42318]">แถวที่ไม่ผ่านการตรวจสอบ:</p>
                  {csvPreview.invalid.slice(0, 6).map((inv) => (
                    <p key={inv.rowNum} className="text-[#b42318]">
                      แถว {inv.rowNum}: {inv.reason}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>

      {/* Modal: Bank Classification */}
      <Modal
        open={Boolean(classifyTarget)}
        onClose={() => setClassifyTarget(null)}
        title={`จัดประเภทรายการธนาคาร ${classifyTarget?.id || ''}`}
        size="sm"
      >
        <form onSubmit={handleClassifySubmit} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold mb-1">ประเภทรายการ</label>
            <select
              value={classifyType}
              onChange={(e) => setClassifyType(e.target.value as BankTxType)}
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
            >
              {(Object.keys(BANK_TYPE_LABELS) as BankTxType[]).map((k) => (
                <option key={k} value={k}>
                  {BANK_TYPE_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">วัตถุประสงค์</label>
            <select
              value={classifyPurpose}
              onChange={(e) => setClassifyPurpose(e.target.value as BankTxPurpose)}
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
            >
              {(Object.keys(PURPOSE_LABELS) as BankTxPurpose[]).map((k) => (
                <option key={k} value={k}>
                  {PURPOSE_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">เหตุผล *</label>
            <input
              type="text"
              value={classifyNote}
              onChange={(e) => setClassifyNote(e.target.value)}
              required
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setClassifyTarget(null)}
              className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-bold"
            >
              บันทึก
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Send Unmatched Bank Income to Confirm */}
      <Modal
        open={Boolean(bankReviewTarget)}
        onClose={() => setBankReviewTarget(null)}
        title={`ส่งรายการธนาคาร ${bankReviewTarget?.id || ''} ยืนยันยอด`}
        subtitle={
          bankReviewTarget
            ? `ธนาคาร${bankReviewTarget.bank} · ${formatSatang(bankReviewTarget.amountSatang)} บาท`
            : ''
        }
        size="sm"
      >
        <form onSubmit={handleReviewBankIncomeSubmit} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold mb-1">จับคู่กับรายการแจ้งโอน</label>
            <select
              value={bankClaimId}
              onChange={(e) => setBankClaimId(e.target.value)}
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
            >
              <option value="unknown">ยังไม่ทราบชื่อผู้บริจาค (นับยอดเป็นโครงการ ไม่แสดงชื่อ)</option>
              {pendingClaims
                .filter(
                  (d) =>
                    d.kind === 'transfer' &&
                    d.bank === bankReviewTarget?.bank &&
                    d.amountSatang === bankReviewTarget?.amountSatang
                )
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.id} · {d.name}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">หมายเหตุการตรวจสอบ *</label>
            <input
              type="text"
              value={bankReviewNote}
              onChange={(e) => setBankReviewNote(e.target.value)}
              required
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setBankReviewTarget(null)}
              className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-bold"
            >
              ส่งผู้ยืนยันยอด
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Cash Deposit Reconciliation */}
      <Modal
        open={Boolean(depositBankTarget)}
        onClose={() => setDepositBankTarget(null)}
        title={`กระทบยอดนำฝากเงินสด (${depositBankTarget?.id || ''})`}
        subtitle={
          depositBankTarget
            ? `ยอดนำฝากในธนาคาร: ${formatSatang(depositBankTarget.amountSatang)} บาท`
            : ''
        }
        size="md"
      >
        <form onSubmit={handleReconcileDepositSubmit} className="space-y-4">
          <div className="space-y-2 max-h-60 overflow-y-auto mw-scroll">
            {receivedHandovers.length === 0 ? (
              <p className="text-xs text-[#5a6c60]">ไม่มีชุดเงินสดที่ยืนยันรับแล้วและรอนำฝาก</p>
            ) : (
              receivedHandovers.map((h) => {
                const checked = depositHandoverIds.includes(h.id);
                return (
                  <label
                    key={h.id}
                    className={`flex items-center justify-between p-3 rounded-lg border cursor-pointer text-xs ${
                      checked ? 'border-[#14533c] bg-[#e9f3ee]' : 'border-[#dce5de]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setDepositHandoverIds((prev) =>
                            prev.includes(h.id) ? prev.filter((x) => x !== h.id) : [...prev, h.id]
                          )
                        }
                      />
                      <div>
                        <p className="font-bold text-[#1e2d24]">
                          {h.id} · ใบเสร็จ {h.receipt}
                        </p>
                        <p className="text-[#5a6c60]">
                          {h.donationIds.length} รายการ · ผู้รับ: {h.collector}
                        </p>
                      </div>
                    </div>
                    <span className="font-extrabold tabular-nums text-[#14533c]">
                      {formatSatang(h.expectedSatang)} บาท
                    </span>
                  </label>
                );
              })
            )}
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">
              เลขที่ใบนำฝาก (Pay-in Slip) / หมายเหตุ *
            </label>
            <input
              type="text"
              value={depositNote}
              onChange={(e) => setDepositNote(e.target.value)}
              required
              placeholder="เช่น นำฝากเข้าบัญชีออมสิน ใบนำฝาก #1234"
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
            />
          </div>
          <div className="flex items-center justify-between pt-2 border-t border-[#edf2ee]">
            <span className="text-xs font-bold text-[#1e2d24] tabular-nums">
              ยอดชุดที่เลือก:{' '}
              {formatSatang(
                receivedHandovers
                  .filter((h) => depositHandoverIds.includes(h.id))
                  .reduce((acc, h) => acc + h.expectedSatang, 0)
              )}{' '}
              บาท
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDepositBankTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={busy || depositHandoverIds.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-bold disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                ยืนยันกระทบยอด
              </button>
            </div>
          </div>
        </form>
      </Modal>

      <EvidenceViewerModal
        open={Boolean(evModal)}
        title={evModal?.title || ''}
        items={evModal?.items || []}
        onClose={() => setEvModal(null)}
      />
    </div>
  );
}
