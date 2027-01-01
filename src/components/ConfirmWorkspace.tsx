import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  RotateCcw,
  Paperclip,
  GitMerge,
  ShieldAlert,
} from 'lucide-react';
import {
  CONSENT_LABELS,
  formatSatang,
  formatThaiDate,
  formatThaiDateTime,
} from '../lib/domain';
import {
  confirmReviewedDonation,
  returnReviewedDonation,
  type StaffActor,
} from '../lib/firestoreRepo';
import { Modal } from './Modal';
import { EvidenceViewerModal } from './EvidenceViewerModal';
import type { BankTransaction, Donation, EvidenceMeta, Handover } from '../types';

interface ConfirmWorkspaceProps {
  actor: StaffActor;
  donations: Donation[];
  handovers: Handover[];
  bankTx: BankTransaction[];
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export function ConfirmWorkspace({
  actor,
  donations,
  handovers,
  bankTx,
  onRefresh,
  onToast,
}: ConfirmWorkspaceProps) {
  const [tab, setTab] = useState<'waiting' | 'history'>('waiting');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [returnTarget, setReturnTarget] = useState<Donation | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [evModal, setEvModal] = useState<{ title: string; items: EvidenceMeta[] } | null>(null);

  const waitingUnits = useMemo(() => {
    const reviewed = donations.filter((d) => d.status === 'reviewed' && !d.cancelledAt);
    const seenHo = new Set<string>();
    const units: Array<{
      primary: Donation;
      group: Donation[];
      handover: Handover | null;
      bank: BankTransaction | null;
      mergeMaster: Donation | null;
    }> = [];

    for (const d of reviewed) {
      if (d.reviewHandoverId) {
        if (seenHo.has(d.reviewHandoverId)) continue;
        seenHo.add(d.reviewHandoverId);
        const ho = handovers.find((h) => h.id === d.reviewHandoverId) || null;
        const grp = ho ? donations.filter((x) => ho.donationIds.includes(x.id)) : [d];
        units.push({ primary: d, group: grp, handover: ho, bank: null, mergeMaster: null });
      } else {
        const b = bankTx.find((x) => x.id === d.reviewBankId) || null;
        const mergeMaster =
          b && b.donationId ? donations.find((x) => x.id === b.donationId) || null : null;
        units.push({ primary: d, group: [d], handover: null, bank: b, mergeMaster });
      }
    }
    return units;
  }, [donations, handovers, bankTx]);

  const historyList = useMemo(
    () =>
      donations
        .filter((d) => d.status === 'verified' || d.status === 'merged')
        .sort((a, b) => (b.verifiedAt || b.updatedAt).localeCompare(a.verifiedAt || a.updatedAt))
        .slice(0, 80),
    [donations]
  );

  const handleConfirm = async (donationId: string) => {
    setBusyId(donationId);
    try {
      const res = await confirmReviewedDonation({ actor, donationId });
      await onRefresh();
      if (res.mergedMasterId) {
        onToast(
          'success',
          `ยืนยันและรวมสลิปเข้ายอดหลัก ${res.mergedMasterId} เรียบร้อยแล้ว (ไม่นับยอดซ้ำ)`
        );
      } else {
        onToast(
          'success',
          `ยืนยันยอดสำเร็จ (${res.affectedIds.length} รายการ) และอัปเดตหน้าสาธารณะแล้ว`
        );
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถยืนยันยอดได้');
    } finally {
      setBusyId(null);
    }
  };

  const handleReturnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnTarget) return;
    setBusyId(returnTarget.id);
    try {
      await returnReviewedDonation({
        actor,
        donationId: returnTarget.id,
        reason: returnReason,
      });
      setReturnTarget(null);
      setReturnReason('');
      await onRefresh();
      onToast('info', 'ส่งกลับรายการให้ตรวจสอบใหม่และปลดรายการที่จองไว้แล้ว');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถส่งกลับรายการได้');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 border-b border-[#dce5de] pb-2">
        <button
          type="button"
          onClick={() => setTab('waiting')}
          className={`px-4 py-2 rounded-lg text-sm font-bold ${
            tab === 'waiting'
              ? 'bg-[#14533c] text-white'
              : 'bg-white border border-[#cfdcd3] text-[#1e2d24]'
          }`}
        >
          รอยืนยันยอด ({waitingUnits.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('history')}
          className={`px-4 py-2 rounded-lg text-sm font-bold ${
            tab === 'history'
              ? 'bg-[#14533c] text-white'
              : 'bg-white border border-[#cfdcd3] text-[#1e2d24]'
          }`}
        >
          ประวัติการยืนยัน ({historyList.length})
        </button>
      </div>

      {tab === 'waiting' ? (
        <div className="space-y-3">
          {waitingUnits.length === 0 ? (
            <div className="bg-white rounded-xl border border-[#dce5de] p-8 text-center text-sm text-[#5a6c60]">
              ไม่มีรายการรอยืนยันยอดในขณะนี้
            </div>
          ) : (
            waitingUnits.map(({ primary, group, handover, bank, mergeMaster }) => {
              const totalSatang = handover
                ? handover.expectedSatang
                : group.reduce((acc, x) => acc + x.amountSatang, 0);
              const allEvidence = group.flatMap((x) => x.evidenceIds || []);
              const sodBlocked =
                group.some(
                  (x) =>
                    x.createdByUid === actor.uid ||
                    x.collectorUid === actor.uid ||
                    x.lastEditorUid === actor.uid ||
                    x.reviewerUid === actor.uid
                ) ||
                handover?.submittedByUid === actor.uid ||
                bank?.createdByUid === actor.uid;

              return (
                <article
                  key={handover ? handover.id : primary.id}
                  className="bg-white rounded-xl border border-[#dce5de] p-4 space-y-3 shadow-2xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold text-[#14533c]">
                          {handover ? handover.id : primary.id}
                        </span>
                        <span className="text-xs font-semibold text-[#5a6c60]">
                          • {handover ? `ชุดเงินสด (${group.length} รายการ)` : `เงินโอน ${primary.bank}`}
                        </span>
                        {mergeMaster && (
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-[#8c520d]">
                            <GitMerge className="w-3.5 h-3.5" />
                            รวมสลิปเข้ายอดไม่ทราบชื่อเดิม ({mergeMaster.id}) — ไม่นับยอดซ้ำ
                          </span>
                        )}
                      </div>
                      <h3 className="text-base font-bold text-[#1e2d24] mt-1">
                        {handover
                          ? group.map((g) => g.name).join(', ')
                          : primary.name}
                      </h3>
                      <p className="text-xs text-[#5a6c60] mt-0.5">
                        วันที่ {formatThaiDate(primary.date)} · การเผยแพร่:{' '}
                        {CONSENT_LABELS[primary.consent]} · บันทึกโดย: {primary.createdByName} ·
                        ตรวจโดย: {primary.reviewerName}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-xl font-extrabold text-[#14533c] tabular-nums">
                        {formatSatang(totalSatang)} บาท
                      </p>
                      {handover && (
                        <p className="text-xs text-[#5a6c60]">
                          ใบเสร็จ: <span className="font-mono font-semibold">{handover.receipt}</span>
                        </p>
                      )}
                      {bank && (
                        <p className="text-xs text-[#5a6c60]">
                          บัญชี: <span className="font-mono">{bank.id}</span> ({bank.ref || '-'})
                        </p>
                      )}
                    </div>
                  </div>

                  {primary.reviewNote && (
                    <div className="p-2.5 rounded-lg bg-[#f6f8f5] border border-[#dce5de] text-xs text-[#1e2d24]">
                      <strong>บันทึกผู้ตรวจสอบ:</strong> {primary.reviewNote}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#edf2ee]">
                    <div>
                      {allEvidence.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setEvModal({
                              title: handover ? handover.id : primary.id,
                              items: allEvidence,
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#cfdcd3] text-xs font-semibold hover:bg-[#f6f8f5]"
                        >
                          <Paperclip className="w-3.5 h-3.5" />
                          ดูหลักฐาน ({allEvidence.length} ไฟล์)
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyId === primary.id}
                        onClick={() => {
                          setReturnTarget(primary);
                          setReturnReason('');
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#fecdca] bg-[#fef3f2] text-[#b42318] text-xs font-bold hover:bg-[#fee4e2]"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        ส่งกลับแก้ไข
                      </button>

                      {sodBlocked ? (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-[#b42318] px-3 py-2 rounded-lg bg-[#fef3f2]">
                          <ShieldAlert className="w-4 h-4" />
                          ติดเงื่อนไขแยกหน้าที่ (SoD)
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === primary.id}
                          onClick={() => handleConfirm(primary.id)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#14533c] text-white text-xs font-bold hover:bg-[#0e3d2b] disabled:opacity-60"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          {busyId === primary.id
                            ? 'กำลังยืนยัน...'
                            : mergeMaster
                            ? 'ยืนยันรวมสลิป (ไม่บวกยอดซ้ำ)'
                            : 'ยืนยันยอดและนับเข้าระบบ'}
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      ) : (
        <section className="bg-white rounded-xl border border-[#dce5de] overflow-hidden">
          <div className="overflow-x-auto mw-scroll">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="bg-[#f6f8f5] text-[#5a6c60] border-b border-[#dce5de] text-xs">
                <tr>
                  <th className="px-3.5 py-2.5">รหัส</th>
                  <th className="px-3.5 py-2.5">ผู้บริจาค</th>
                  <th className="px-3.5 py-2.5 text-right">จำนวนเงิน</th>
                  <th className="px-3.5 py-2.5">สถานะ</th>
                  <th className="px-3.5 py-2.5">ผู้ยืนยัน / เวลา</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf2ee]">
                {historyList.map((d) => (
                  <tr key={d.id}>
                    <td className="px-3.5 py-2.5 font-mono text-xs font-bold text-[#14533c]">
                      {d.id}
                    </td>
                    <td className="px-3.5 py-2.5">
                      <p className="font-semibold text-[#1e2d24]">{d.name}</p>
                      <p className="text-[11px] text-[#5a6c60]">
                        ตรวจโดย {d.reviewerName || '-'}
                      </p>
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-bold tabular-nums">
                      {formatSatang(d.amountSatang)}
                    </td>
                    <td className="px-3.5 py-2.5 text-xs">
                      {d.status === 'merged' ? (
                        <span className="font-semibold text-[#8c520d]">
                          รวมเข้า {d.mergedInto}
                        </span>
                      ) : (
                        <span className="font-semibold text-[#14533c]">ยืนยันแล้ว</span>
                      )}
                    </td>
                    <td className="px-3.5 py-2.5 text-xs text-[#5a6c60]">
                      {d.confirmedByName || '-'} · {formatThaiDateTime(d.verifiedAt || d.updatedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Return Modal */}
      <Modal
        open={Boolean(returnTarget)}
        onClose={() => setReturnTarget(null)}
        title="ส่งกลับรายการให้ตรวจสอบใหม่"
        subtitle="ระบบจะปลดรายการธนาคารหรือชุดเงินสดที่จองไว้โดยอัตโนมัติ"
        size="sm"
      >
        <form onSubmit={handleReturnSubmit} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold mb-1">เหตุผลที่ส่งกลับ *</label>
            <textarea
              rows={3}
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
              required
              placeholder="ระบุข้อสังเกตหรือเอกสารที่ต้องตรวจสอบเพิ่มเติม"
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setReturnTarget(null)}
              className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={Boolean(busyId)}
              className="px-4 py-2 rounded-lg bg-[#b42318] text-white text-sm font-bold"
            >
              ยืนยันส่งกลับ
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
