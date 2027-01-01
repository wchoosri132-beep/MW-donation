import React, { useMemo, useState } from 'react';
import {
  PlusCircle,
  Banknote,
  Building2,
  Paperclip,
  Edit3,
  PackageCheck,
  AlertTriangle,
  CheckSquare,
} from 'lucide-react';
import {
  BANKS,
  CATEGORIES,
  CONSENT_LABELS,
  SOURCES,
  formatSatang,
  formatThaiDate,
  satangToBaht,
  todayBangkok,
} from '../lib/domain';
import { createCashHandoverBatch, saveIntakeDonation, type StaffActor } from '../lib/firestoreRepo';
import { Modal } from './Modal';
import { EvidenceViewerModal } from './EvidenceViewerModal';
import type { ConsentLevel, Donation, EvidenceMeta, Handover } from '../types';

interface IntakeWorkspaceProps {
  actor: StaffActor;
  donations: Donation[];
  handovers: Handover[];
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export function IntakeWorkspace({
  actor,
  donations,
  handovers,
  onRefresh,
  onToast,
}: IntakeWorkspaceProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [kind, setKind] = useState<'cash' | 'transfer'>('transfer');
  const [date, setDate] = useState(todayBangkok());
  const [amountBaht, setAmountBaht] = useState('');
  const [name, setName] = useState('');
  const [display, setDisplay] = useState('');
  const [category, setCategory] = useState<string>(CATEGORIES[0]);
  const [source, setSource] = useState<string>(SOURCES[0]);
  const [consent, setConsent] = useState<ConsentLevel>('all');
  const [collector, setCollector] = useState(actor.username);
  const [bank, setBank] = useState<string>(BANKS[0]);
  const [ref, setRef] = useState('');
  const [note, setNote] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Handover batching state
  const [selectedCashIds, setSelectedCashIds] = useState<string[]>([]);
  const [handoverModalOpen, setHandoverModalOpen] = useState(false);
  const [handoverDate, setHandoverDate] = useState(todayBangkok());
  const [handoverNote, setHandoverNote] = useState('');
  const [handoverBusy, setHandoverBusy] = useState(false);

  // Evidence preview
  const [evModal, setEvModal] = useState<{ title: string; items: EvidenceMeta[] } | null>(null);

  const pendingDonations = useMemo(
    () =>
      donations.filter(
        (d) =>
          (d.status === 'pending_review' || d.status === 'reviewed') &&
          !d.cancelledAt &&
          !d.mergedInto
      ),
    [donations]
  );

  const batchableCash = useMemo(
    () =>
      donations.filter(
        (d) =>
          d.kind === 'cash' &&
          d.status === 'pending_review' &&
          !d.handoverId &&
          !d.cancelledAt
      ),
    [donations]
  );

  const selectedCashSumSatang = useMemo(
    () =>
      batchableCash
        .filter((d) => selectedCashIds.includes(d.id))
        .reduce((acc, d) => acc + d.amountSatang, 0),
    [batchableCash, selectedCashIds]
  );

  const resetForm = () => {
    setEditingId(null);
    setKind('transfer');
    setDate(todayBangkok());
    setAmountBaht('');
    setName('');
    setDisplay('');
    setCategory(CATEGORIES[0]);
    setSource(SOURCES[0]);
    setConsent('all');
    setCollector(actor.username);
    setBank(BANKS[0]);
    setRef('');
    setNote('');
    setFiles([]);
  };

  const startEdit = (d: Donation) => {
    if (d.status !== 'pending_review' || d.kind === 'bank') return;
    setEditingId(d.id);
    setKind(d.kind === 'cash' ? 'cash' : 'transfer');
    setDate(d.date);
    setAmountBaht(String(satangToBaht(d.amountSatang)));
    setName(d.name === 'ไม่ทราบชื่อผู้บริจาค' ? '' : d.name);
    setDisplay(d.display || '');
    setCategory(d.category || CATEGORIES[0]);
    setSource(d.source || SOURCES[0]);
    setConsent(d.consent);
    setCollector(d.collector || actor.username);
    setBank(d.bank || BANKS[0]);
    setRef(d.ref || '');
    setNote(d.note || '');
    setFiles([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const saved = await saveIntakeDonation({
        actor,
        existingId: editingId || undefined,
        kind,
        date,
        amountBaht,
        name,
        display,
        category,
        source,
        consent,
        collector,
        bank,
        ref,
        note,
        evidenceFiles: files,
        allExistingDonations: donations,
      });
      await onRefresh();
      resetForm();
      onToast(
        'success',
        editingId
          ? `แก้ไขรายการ ${saved.id} เรียบร้อยแล้ว`
          : `บันทึกรายการ ${saved.id} ส่งคิวรอตรวจสอบเรียบร้อยแล้ว`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถบันทึกรายการได้');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleCashSelect = (id: string) => {
    setSelectedCashIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleCreateHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    setHandoverBusy(true);
    try {
      const ho = await createCashHandoverBatch({
        actor,
        donationIds: selectedCashIds,
        date: handoverDate,
        note: handoverNote,
      });
      setSelectedCashIds([]);
      setHandoverNote('');
      setHandoverModalOpen(false);
      await onRefresh();
      onToast(
        'success',
        `จัดชุดนำส่งเงินสด ${ho.id} (${ho.donationIds.length} รายการ · ${formatSatang(
          ho.expectedSatang
        )} บาท) เรียบร้อยแล้ว`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถจัดชุดนำส่งเงินสดได้');
    } finally {
      setHandoverBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Form Card */}
      <section className="bg-white rounded-xl border border-[#dce5de] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b border-[#edf2ee]">
          <div>
            <h2 className="text-base font-bold text-[#14533c] flex items-center gap-2">
              <PlusCircle className="w-4 h-4" />
              {editingId ? `แก้ไขรายการแจ้งบริจาค (${editingId})` : 'บันทึกข้อมูลบริจาคใหม่'}
            </h2>
            <p className="text-xs text-[#5a6c60]">
              รายการที่บันทึกจะเข้าสู่สถานะ "รอตรวจสอบ" ยังไม่นับรวมในยอดสาธารณะจนกว่าจะผ่านการตรวจและยืนยัน
            </p>
          </div>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="px-3 py-1.5 rounded-lg border border-[#cfdcd3] text-xs font-semibold text-[#1e2d24] hover:bg-[#f6f8f5]"
            >
              ยกเลิกการแก้ไข
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Kind Toggle */}
          <div className="grid grid-cols-2 gap-2 max-w-md">
            <button
              type="button"
              onClick={() => setKind('transfer')}
              className={`flex items-center justify-center gap-2 py-2.5 rounded-lg border text-sm font-bold transition-colors ${
                kind === 'transfer'
                  ? 'bg-[#14533c] text-white border-[#14533c]'
                  : 'bg-white text-[#1e2d24] border-[#cfdcd3] hover:bg-[#f6f8f5]'
              }`}
            >
              <Building2 className="w-4 h-4" />
              เงินโอนเข้าบัญชี
            </button>
            <button
              type="button"
              onClick={() => setKind('cash')}
              className={`flex items-center justify-center gap-2 py-2.5 rounded-lg border text-sm font-bold transition-colors ${
                kind === 'cash'
                  ? 'bg-[#14533c] text-white border-[#14533c]'
                  : 'bg-white text-[#1e2d24] border-[#cfdcd3] hover:bg-[#f6f8f5]'
              }`}
            >
              <Banknote className="w-4 h-4" />
              เงินสด
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                วันที่บริจาค *
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                จำนวนเงิน (บาท, รองรับทศนิยม 2 ตำแหน่ง) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={amountBaht}
                onChange={(e) => setAmountBaht(e.target.value)}
                required
                placeholder="เช่น 1000 หรือ 360.40"
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm tabular-nums bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                ชื่อผู้บริจาค (ว่างไว้ได้หากยังไม่ทราบ)
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="ชื่อ-สกุล / หน่วยงาน / พระสมณศักดิ์"
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                ชื่อที่แสดงในทำเนียบ / การ์ด
              </label>
              <input
                type="text"
                value={display}
                onChange={(e) => setDisplay(e.target.value)}
                placeholder="ปล่อยว่างเพื่อใช้ชื่อผู้บริจาค"
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                หมวดผู้บริจาค
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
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
              <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                แหล่งรับบริจาค
              </label>
              <select
                value={source}
                onChange={(e) => setSource(e.target.value)}
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
              >
                {SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                ระดับความยินยอมการเผยแพร่ *
              </label>
              <select
                value={consent}
                onChange={(e) => setConsent(e.target.value as ConsentLevel)}
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
              >
                {(Object.keys(CONSENT_LABELS) as ConsentLevel[]).map((key) => (
                  <option key={key} value={key}>
                    {CONSENT_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>

            {kind === 'cash' ? (
              <div>
                <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                  ผู้รับเงินสด *
                </label>
                <input
                  type="text"
                  value={collector}
                  onChange={(e) => setCollector(e.target.value)}
                  required
                  className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
                />
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                  ธนาคารที่รับโอน *
                </label>
                <select
                  value={bank}
                  onChange={(e) => setBank(e.target.value)}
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
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            {kind === 'transfer' && (
              <div>
                <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                  เลขอ้างอิงสลิป (Ref)
                </label>
                <input
                  type="text"
                  value={ref}
                  onChange={(e) => setRef(e.target.value)}
                  placeholder="เลขที่อ้างอิงจากสลิปโอนเงิน"
                  className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm font-mono bg-white"
                />
              </div>
            )}

            <div className={kind === 'transfer' ? 'sm:col-span-2' : 'sm:col-span-3'}>
              <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                หมายเหตุภายใน
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="รายละเอียดเพิ่มเติมสำหรับผู้ตรวจสอบ"
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#edf2ee]">
            <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-dashed border-[#9fb3a5] bg-[#f6f8f5] text-xs font-semibold text-[#1e2d24] cursor-pointer hover:bg-[#edf2ee]">
              <Paperclip className="w-4 h-4 text-[#14533c]" />
              <span>
                {files.length > 0
                  ? `แนบหลักฐานแล้ว ${files.length} ไฟล์ (ภาพ/PDF)`
                  : 'แนบสลิปหรือหลักฐาน (สูงสุด 5 ไฟล์)'}
              </span>
              <input
                type="file"
                multiple
                accept="image/*,application/pdf"
                onChange={(e) => setFiles(Array.from(e.target.files || []).slice(0, 5))}
                className="hidden"
              />
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 rounded-lg bg-[#14533c] text-white text-sm font-bold hover:bg-[#0e3d2b] disabled:opacity-60"
            >
              {submitting
                ? 'กำลังบันทึก...'
                : editingId
                ? 'บันทึกการแก้ไข'
                : 'บันทึกและส่งตรวจสอบ'}
            </button>
          </div>
        </form>
      </section>

      {/* Cash Handover Batching Section */}
      {batchableCash.length > 0 && (
        <section className="bg-[#fffaf0] rounded-xl border border-[#e4cc92] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#7c490c] flex items-center gap-1.5">
                <PackageCheck className="w-4 h-4" />
                เงินสดรอนำส่ง ({batchableCash.length} รายการ)
              </h3>
              <p className="text-xs text-[#8c520d]">
                เลือกรายการเงินสดของผู้รับเงินคนเดียวกันเพื่อจัดชุดนำส่งให้ผู้ตรวจสอบตรวจนับพร้อมกัน
              </p>
            </div>
            <button
              type="button"
              disabled={selectedCashIds.length === 0}
              onClick={() => setHandoverModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#8c520d] text-white text-xs font-bold hover:brightness-110 disabled:opacity-50"
            >
              <CheckSquare className="w-4 h-4" />
              จัดชุดนำส่งที่เลือก ({selectedCashIds.length} รายการ · {formatSatang(selectedCashSumSatang)} บาท)
            </button>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {batchableCash.map((d) => {
              const checked = selectedCashIds.includes(d.id);
              return (
                <label
                  key={d.id}
                  className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors ${
                    checked
                      ? 'bg-white border-[#8c520d] ring-1 ring-[#8c520d]'
                      : 'bg-white/75 border-[#e4cc92] hover:bg-white'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleCashSelect(d.id)}
                    className="mt-0.5"
                  />
                  <div className="min-w-0 flex-1 text-xs">
                    <p className="font-bold text-[#1e2d24] truncate">{d.name}</p>
                    <p className="text-[#5a6c60]">
                      {formatThaiDate(d.date)} · ผู้รับ: {d.collector || d.createdByName}
                    </p>
                    <p className="font-extrabold text-[#8c520d] tabular-nums mt-0.5">
                      {formatSatang(d.amountSatang)} บาท
                    </p>
                  </div>
                </label>
              );
            })}
          </div>
        </section>
      )}

      {/* Active Intake Queue Table */}
      <section className="bg-white rounded-xl border border-[#dce5de] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#dce5de] bg-[#fbfcfb] flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#1e2d24]">
            รายการแจ้งบริจาคที่รอดำเนินการ ({pendingDonations.length} รายการ)
          </h3>
          <span className="text-xs text-[#5a6c60]">
            ชุดนำส่งเงินสดทั้งหมด: {handovers.length} ชุด
          </span>
        </div>
        <div className="overflow-x-auto mw-scroll">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-[#f6f8f5] text-[#5a6c60] border-b border-[#dce5de] text-xs">
              <tr>
                <th className="px-3.5 py-2.5">รหัส / วันที่</th>
                <th className="px-3.5 py-2.5">ผู้บริจาค / การเผยแพร่</th>
                <th className="px-3.5 py-2.5">ช่องทาง</th>
                <th className="px-3.5 py-2.5 text-right">จำนวนเงิน</th>
                <th className="px-3.5 py-2.5">สถานะ</th>
                <th className="px-3.5 py-2.5 text-right">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf2ee]">
              {pendingDonations.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-[#5a6c60]">
                    ไม่มีรายการรอดำเนินการในขณะนี้
                  </td>
                </tr>
              ) : (
                pendingDonations.map((d) => (
                  <tr key={d.id} className="hover:bg-[#fbfcfb]">
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <p className="font-mono text-xs font-bold text-[#14533c]">{d.id}</p>
                      <p className="text-[11px] text-[#5a6c60]">{formatThaiDate(d.date)}</p>
                    </td>
                    <td className="px-3.5 py-2.5">
                      <p className="font-semibold text-[#1e2d24]">{d.name}</p>
                      <p className="text-[11px] text-[#5a6c60]">
                        {d.category} • {CONSENT_LABELS[d.consent]}
                      </p>
                      {d.issue && (
                        <p className="text-[11px] text-[#b42318] flex items-center gap-1 mt-0.5 font-medium">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          {d.issue}
                        </p>
                      )}
                    </td>
                    <td className="px-3.5 py-2.5 text-xs">
                      <p className="font-medium text-[#1e2d24]">
                        {d.kind === 'cash' ? 'เงินสด' : `โอน ${d.bank}`}
                      </p>
                      <p className="text-[11px] text-[#5a6c60]">
                        {d.handoverId ? `ชุด ${d.handoverId}` : d.ref || d.collector || '-'}
                      </p>
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-bold tabular-nums whitespace-nowrap">
                      {formatSatang(d.amountSatang)}
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap text-xs">
                      {d.status === 'reviewed' ? (
                        <span className="font-semibold text-[#14533c]">รอผู้มีอำนาจยืนยัน</span>
                      ) : d.financeStatus === 'handover_mismatch' ? (
                        <span className="font-semibold text-[#b42318]">เงินสดไม่ตรงยอด (ระงับ)</span>
                      ) : (
                        <span className="font-semibold text-[#8c520d]">รอตรวจสอบ</span>
                      )}
                    </td>
                    <td className="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1.5">
                      {d.evidenceIds?.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setEvModal({ title: d.id, items: d.evidenceIds })}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#cfdcd3] text-xs hover:bg-[#f6f8f5]"
                        >
                          <Paperclip className="w-3 h-3" />
                          {d.evidenceIds.length}
                        </button>
                      )}
                      {d.status === 'pending_review' && d.kind !== 'bank' && (
                        <button
                          type="button"
                          onClick={() => startEdit(d)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#14533c] text-[#14533c] text-xs font-semibold hover:bg-[#e9f3ee]"
                        >
                          <Edit3 className="w-3 h-3" />
                          แก้ไข
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Handover Batch Modal */}
      <Modal
        open={handoverModalOpen}
        onClose={() => setHandoverModalOpen(false)}
        title="จัดชุดนำส่งเงินสดให้ฝ่ายการเงินตรวจสอบ"
        subtitle={`เลือกไว้ ${selectedCashIds.length} รายการ ยอดรวม ${formatSatang(selectedCashSumSatang)} บาท`}
        size="sm"
      >
        <form onSubmit={handleCreateHandover} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
              วันที่นำส่งเงินสด *
            </label>
            <input
              type="date"
              value={handoverDate}
              onChange={(e) => setHandoverDate(e.target.value)}
              required
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
              หมายเหตุการนำส่ง
            </label>
            <input
              type="text"
              value={handoverNote}
              onChange={(e) => setHandoverNote(e.target.value)}
              placeholder="เช่น ส่งมอบเงินสดประจำวัน"
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setHandoverModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={handoverBusy}
              className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-semibold hover:bg-[#0e3d2b]"
            >
              {handoverBusy ? 'กำลังจัดชุด...' : 'ยืนยันจัดชุดนำส่ง'}
            </button>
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
