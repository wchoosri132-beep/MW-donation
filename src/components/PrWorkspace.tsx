import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Image as ImageIcon,
  Upload,
  Trash2,
  Download,
  Copy,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Camera,
  ShieldCheck,
} from 'lucide-react';
import {
  CARD_STATUS_LABELS,
  CONSENT_LABELS,
  formatSatang,
  formatThaiDate,
  isVerifiedCounted,
} from '../lib/domain';
import {
  buildPostCaption,
  loadImageElement,
  renderThankYouCard1080,
} from '../lib/cardRenderer';
import {
  clearPrDonorPhotos,
  deletePrPublicSlotImage,
  transitionPrCardStatus,
  updateDonorPhotoConsent,
  uploadPrDonorPhotos,
  uploadPrPublicSlotImage,
  type StaffActor,
} from '../lib/firestoreRepo';
import {
  downloadPrivateAttachmentBlob,
  loadPublicMediaObjectUrl,
} from '../lib/mediaStore';
import type { CardStatus, Donation, MediaSlot, PublicMedia } from '../types';

interface PrWorkspaceProps {
  actor: StaffActor;
  donations: Donation[];
  publicMedia: PublicMedia[];
  environment: 'staging' | 'production';
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

const PUBLIC_SLOTS: Array<{
  slot: Exclude<MediaSlot, 'donor_photo'>;
  label: string;
  desc: string;
  requiresFinanceCheck?: boolean;
}> = [
  { slot: 'event', label: 'โปสเตอร์รายละเอียดงาน', desc: 'แสดงเมื่อกดปุ่ม "รายละเอียดงาน" หน้าประชาชน' },
  { slot: 'give', label: 'ภาพช่องทางร่วมบริจาค', desc: 'แสดงเมื่อกดปุ่ม "ร่วมบริจาค" หน้าประชาชน' },
  { slot: 'logo', label: 'ตราสัญลักษณ์ 36 ปี', desc: 'แสดงบนหัวหน้าประชาชนและการ์ดขอบคุณ 1080×1080' },
  { slot: 'skyline', label: 'ภาพโครงอาคารโรงพยาบาล', desc: 'ภาพพื้นหลังส่วนบนของการ์ดขอบคุณ' },
  {
    slot: 'donation_qr',
    label: 'QR บริจาคจริง (รับรองโดยฝ่ายการเงิน)',
    desc: 'แสดงมุมขวาล่างของการ์ดขอบคุณ พร้อมกรอบขาว Quiet Zone',
    requiresFinanceCheck: true,
  },
  {
    slot: 'public_qr',
    label: 'QR ลิงก์หน้าทำเนียบสาธารณะ',
    desc: 'แยกจาก QR บริจาคอย่างชัดเจน เพื่อใช้ประชาสัมพันธ์ลิงก์เว็บ',
  },
];

export function PrWorkspace({
  actor,
  donations,
  publicMedia,
  environment,
  onRefresh,
  onToast,
}: PrWorkspaceProps) {
  const [mediaManagerOpen, setMediaManagerOpen] = useState(true);
  const [financeQrVerified, setFinanceQrVerified] = useState(false);
  const [slotPreviews, setSlotPreviews] = useState<Record<string, string>>({});

  // Eligible verified donations (consent all or name ONLY — zero hidden amounts or slips!)
  const eligibleDonors = useMemo(
    () =>
      donations
        .filter((d) => isVerifiedCounted(d) && (d.consent === 'all' || d.consent === 'name'))
        .sort((a, b) => b.date.localeCompare(a.date)),
    [donations]
  );

  const [selectedId, setSelectedId] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const selectedDonation = useMemo(
    () => eligibleDonors.find((d) => d.id === selectedId) || eligibleDonors[0] || null,
    [eligibleDonors, selectedId]
  );

  // Load previews of uploaded public media slots
  useEffect(() => {
    let active = true;
    const loadAll = async () => {
      const next: Record<string, string> = {};
      for (const s of PUBLIC_SLOTS) {
        const m = publicMedia.find((x) => x.slot === s.slot && x.active);
        if (m) {
          const url = await loadPublicMediaObjectUrl(m.id);
          if (url) next[s.slot] = url;
        }
      }
      if (active) setSlotPreviews(next);
    };
    loadAll();
    return () => {
      active = false;
    };
  }, [publicMedia]);

  // Render live 1080x1080 Canvas preview whenever selectedDonation or media changes
  useEffect(() => {
    if (!selectedDonation || !canvasRef.current) return;
    let cancelled = false;
    const createdUrls: string[] = [];

    const render = async () => {
      const loadOptImg = async (url?: string) => {
        if (!url) return null;
        return loadImageElement(url).catch(() => null);
      };
      const [logoImg, skylineImg, donationQrImg] = await Promise.all([
        loadOptImg(slotPreviews.logo),
        loadOptImg(slotPreviews.skyline),
        loadOptImg(slotPreviews.donation_qr),
      ]);

      const donorPhotos: HTMLImageElement[] = [];
      if (selectedDonation.photoConsent) {
        for (const p of (selectedDonation.photos || []).filter((x) => x.use).slice(0, 3)) {
          try {
            const { blob } = await downloadPrivateAttachmentBlob(p.privateAttachmentId);
            const url = URL.createObjectURL(blob);
            createdUrls.push(url);
            const img = await loadImageElement(url);
            donorPhotos.push(img);
          } catch {
            // Skip missing photo safely
          }
        }
      }

      if (cancelled || !canvasRef.current) return;
      await renderThankYouCard1080(canvasRef.current, {
        displayName: selectedDonation.display || selectedDonation.name,
        amountSatang: selectedDonation.consent === 'all' ? selectedDonation.amountSatang : undefined,
        showAmount: selectedDonation.consent === 'all',
        dateIso: selectedDonation.date,
        environment,
        donorPhotos,
        logoImg,
        skylineImg,
        donationQrImg,
      });
    };

    render();
    return () => {
      cancelled = true;
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [selectedDonation, slotPreviews, environment]);

  const handleUploadSlot = async (
    slot: Exclude<MediaSlot, 'donor_photo'>,
    file: File,
    requiresCheck?: boolean
  ) => {
    if (requiresCheck && !financeQrVerified) {
      onToast('error', 'กรุณายืนยันว่า QR บริจาคนี้ผ่านการตรวจสอบจากฝ่ายการเงินแล้วก่อนอัปโหลด');
      return;
    }
    setBusy(true);
    try {
      await uploadPrPublicSlotImage({
        actor,
        slot,
        file,
        verifiedFinance: requiresCheck ? true : undefined,
      });
      await onRefresh();
      onToast('success', 'อัปโหลดภาพและอัปเดตหน้าสาธารณะเรียบร้อยแล้ว');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถอัปโหลดภาพได้');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSlot = async (slot: Exclude<MediaSlot, 'donor_photo'>) => {
    setBusy(true);
    try {
      await deletePrPublicSlotImage({ actor, slot });
      await onRefresh();
      onToast('info', 'ลบภาพออกจากระบบแล้ว (ใช้ข้อความ/กราฟิกสำรองแทน)');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถลบภาพได้');
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePhotoConsent = async (checked: boolean) => {
    if (!selectedDonation) return;
    setBusy(true);
    try {
      await updateDonorPhotoConsent({
        actor,
        donationId: selectedDonation.id,
        photoConsent: checked,
      });
      await onRefresh();
      onToast(
        'info',
        checked
          ? 'เปิดสิทธิ์ใช้ภาพผู้บริจาคแล้ว'
          : 'เพิกถอนสิทธิ์ภาพและลบภาพออกจากหน้าสาธารณะทันทีแล้ว'
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถเปลี่ยนสิทธิ์ภาพได้');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadDonorPhotos = async (fileList: FileList | null) => {
    if (!selectedDonation || !fileList?.length) return;
    setBusy(true);
    try {
      await uploadPrDonorPhotos({
        actor,
        donationId: selectedDonation.id,
        files: Array.from(fileList).slice(0, 3),
      });
      await onRefresh();
      onToast('success', 'อัปโหลดภาพผู้บริจาคเรียบร้อย (สถานะการ์ด: รอตรวจสอบ)');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถอัปโหลดภาพผู้บริจาคได้');
    } finally {
      setBusy(false);
    }
  };

  const handleClearPhotos = async () => {
    if (!selectedDonation) return;
    setBusy(true);
    try {
      await clearPrDonorPhotos({ actor, donationId: selectedDonation.id });
      await onRefresh();
      onToast('info', 'ล้างภาพผู้บริจาคออกจากรายการนี้แล้ว');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถล้างภาพได้');
    } finally {
      setBusy(false);
    }
  };

  const handleCardStatus = async (nextStatus: CardStatus) => {
    if (!selectedDonation) return;
    setBusy(true);
    try {
      await transitionPrCardStatus({
        actor,
        donationId: selectedDonation.id,
        nextStatus,
      });
      await onRefresh();
      onToast('success', `อัปเดตสถานะการ์ดเป็น "${CARD_STATUS_LABELS[nextStatus]}" เรียบร้อยแล้ว`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถอัปเดตสถานะการ์ดได้');
    } finally {
      setBusy(false);
    }
  };

  const captionText = useMemo(() => {
    if (!selectedDonation) return '';
    return buildPostCaption({
      displayName: selectedDonation.display || selectedDonation.name,
      amountSatang: selectedDonation.consent === 'all' ? selectedDonation.amountSatang : undefined,
      showAmount: selectedDonation.consent === 'all',
      environment,
    });
  }, [selectedDonation, environment]);

  const handleDownloadPng = () => {
    if (!canvasRef.current || !selectedDonation) return;
    const safeName = (selectedDonation.display || selectedDonation.name)
      .replace(/[^\u0E00-\u0E7Fa-zA-Z0-9_-]/g, '_')
      .slice(0, 40);
    const link = document.createElement('a');
    link.download = `MW36-Card-1080-${safeName || selectedDonation.id}.png`;
    link.href = canvasRef.current.toDataURL('image/png');
    link.click();
  };

  const handleCopyCaption = async () => {
    try {
      await navigator.clipboard.writeText(captionText);
      onToast('success', 'คัดลอกข้อความโพสต์เรียบร้อยแล้ว');
    } catch {
      onToast('error', 'เบราว์เซอร์ไม่อนุญาตให้คัดลอกอัตโนมัติ');
    }
  };

  return (
    <div className="space-y-5">
      {/* Collapsible Public Media Asset Manager */}
      <section className="bg-white rounded-xl border border-[#dce5de] overflow-hidden">
        <button
          type="button"
          onClick={() => setMediaManagerOpen((o) => !o)}
          className="w-full px-5 py-3.5 bg-[#fbfcfb] border-b border-[#dce5de] flex items-center justify-between text-left"
        >
          <div>
            <h2 className="text-sm sm:text-base font-bold text-[#14533c] flex items-center gap-2">
              <ImageIcon className="w-4 h-4" />
              จัดการสื่อและภาพหน้าประชาชน (โปสเตอร์งาน • ร่วมบริจาค • โลโก้ • อาคาร • QR)
            </h2>
            <p className="text-xs text-[#5a6c60]">
              อัปโหลดภาพจริงของโรงพยาบาลแม่วางได้ทันที (ระบบไม่สร้างเลขบัญชีหรือ QR ปลอม)
            </p>
          </div>
          {mediaManagerOpen ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
        </button>

        {mediaManagerOpen && (
          <div className="p-4 grid sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {PUBLIC_SLOTS.map((item) => {
              const url = slotPreviews[item.slot];
              return (
                <div
                  key={item.slot}
                  className="p-3.5 rounded-xl border border-[#dce5de] bg-[#fbfcfb] flex flex-col justify-between gap-3"
                >
                  <div>
                    <p className="text-xs font-bold text-[#1e2d24]">{item.label}</p>
                    <p className="text-[11px] text-[#5a6c60] mt-0.5">{item.desc}</p>
                  </div>

                  <div className="h-28 rounded-lg border border-[#dce5de] bg-white flex items-center justify-center overflow-hidden p-1.5">
                    {url ? (
                      <img src={url} alt={item.label} className="max-h-full max-w-full object-contain" />
                    ) : (
                      <span className="text-[11px] text-[#5a6c60]">ยังไม่ได้อัปโหลด (ใช้ข้อความสำรอง)</span>
                    )}
                  </div>

                  {item.requiresFinanceCheck && (
                    <label className="flex items-start gap-1.5 text-[11px] text-[#7c490c] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={financeQrVerified}
                        onChange={(e) => setFinanceQrVerified(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>ยืนยันว่าฝ่ายการเงินตรวจสอบ QR บริจาคนี้แล้ว</span>
                    </label>
                  )}

                  <div className="flex items-center gap-2">
                    <label className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#14533c] text-white text-xs font-bold cursor-pointer hover:bg-[#0e3d2b]">
                      <Upload className="w-3.5 h-3.5" />
                      {url ? 'เปลี่ยนภาพ' : 'อัปโหลดภาพ'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        disabled={busy}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadSlot(item.slot, f, item.requiresFinanceCheck);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                    {url && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDeleteSlot(item.slot)}
                        className="p-1.5 rounded-lg border border-[#fecdca] bg-[#fef3f2] text-[#b42318] hover:bg-[#fee4e2]"
                        aria-label={`ลบ${item.label}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 1080x1080 Thank-You Card Studio */}
      <section className="bg-white rounded-xl border border-[#dce5de] p-5">
        <div className="pb-3 mb-4 border-b border-[#edf2ee]">
          <h2 className="text-base font-bold text-[#14533c]">
            สร้างและอนุมัติการ์ดขอบคุณผู้บริจาค (รูปแบบมาตรฐานเดียว 1080 × 1080 PNG)
          </h2>
          <p className="text-xs text-[#5a6c60]">
            แสดงเฉพาะรายการที่ยืนยันแล้วและยินยอมเผยแพร่ชื่อ (ไม่เข้าถึงสลิปธนาคารหรือข้อมูลลับทางการเงิน)
          </p>
        </div>

        {eligibleDonors.length === 0 ? (
          <p className="text-sm text-[#5a6c60] py-8 text-center">
            ยังไม่มีรายการยืนยันแล้วที่ยินยอมให้สร้างการ์ดขอบคุณ
          </p>
        ) : (
          <div className="grid lg:grid-cols-12 gap-5 items-start">
            {/* Left: Eligible Queue Selector */}
            <div className="lg:col-span-4 space-y-2 max-h-[600px] overflow-y-auto mw-scroll pr-1">
              {eligibleDonors.map((d) => {
                const active = selectedDonation?.id === d.id;
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setSelectedId(d.id)}
                    className={`w-full text-left p-3 rounded-lg border transition-colors ${
                      active
                        ? 'border-[#14533c] bg-[#e9f3ee]/70'
                        : 'border-[#dce5de] hover:bg-[#fbfcfb]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-xs text-[#1e2d24] truncate">
                        {d.display || d.name}
                      </span>
                      <span className="text-[11px] font-semibold text-[#14533c] shrink-0">
                        {CARD_STATUS_LABELS[d.cardStatus || '']}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#5a6c60] mt-0.5 tabular-nums">
                      {formatThaiDate(d.date)} ·{' '}
                      {d.consent === 'all'
                        ? `${formatSatang(d.amountSatang)} บาท`
                        : CONSENT_LABELS[d.consent]}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* Right: 1080x1080 Live Canvas + Consent/Photo Controls + Caption */}
            {selectedDonation && (
              <div className="lg:col-span-8 grid md:grid-cols-12 gap-4 items-start">
                <div className="md:col-span-7 space-y-3">
                  <div className="w-full aspect-square rounded-xl border border-[#e4cc92] overflow-hidden bg-[#fffaf0] shadow-sm">
                    <canvas ref={canvasRef} className="w-full h-full block object-contain" />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadPng}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#14533c] text-white text-xs font-bold hover:bg-[#0e3d2b]"
                    >
                      <Download className="w-4 h-4" />
                      ดาวน์โหลด PNG (1080×1080)
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyCaption}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-[#cfdcd3] text-xs font-bold hover:bg-[#f6f8f5]"
                    >
                      <Copy className="w-4 h-4" />
                      คัดลอกแคปชัน
                    </button>
                  </div>
                </div>

                <div className="md:col-span-5 space-y-3.5 text-xs">
                  {/* Photo Consent & Upload */}
                  <div className="p-3.5 rounded-xl bg-[#f6f8f5] border border-[#dce5de] space-y-2.5">
                    <p className="font-bold text-[#14533c] flex items-center gap-1.5">
                      <Camera className="w-4 h-4" />
                      ภาพถ่ายผู้บริจาค (0–3 ภาพ)
                    </p>
                    <label className="flex items-start gap-2 cursor-pointer text-[#1e2d24]">
                      <input
                        type="checkbox"
                        checked={selectedDonation.photoConsent}
                        disabled={busy}
                        onChange={(e) => handleTogglePhotoConsent(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        ได้รับความยินยอมให้ใช้ภาพผู้บริจาค (หากยกเลิกจะลบภาพออกจากหน้าสาธารณะทันที)
                      </span>
                    </label>

                    {selectedDonation.photoConsent && (
                      <div className="flex items-center gap-2 pt-1">
                        <label className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#14533c] text-[#14533c] font-bold cursor-pointer hover:bg-white">
                          <Upload className="w-3.5 h-3.5" />
                          อัปโหลดภาพ (สูงสุด 3)
                          <input
                            type="file"
                            multiple
                            accept="image/jpeg,image/png,image/webp"
                            disabled={busy}
                            onChange={(e) => {
                              handleUploadDonorPhotos(e.target.files);
                              e.target.value = '';
                            }}
                            className="hidden"
                          />
                        </label>
                        {(selectedDonation.photos?.length || 0) > 0 && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={handleClearPhotos}
                            className="px-2.5 py-1.5 rounded-lg border border-[#fecdca] text-[#b42318] font-semibold bg-white"
                          >
                            ล้างภาพ
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Card Status Workflow */}
                  <div className="p-3.5 rounded-xl bg-white border border-[#dce5de] space-y-2.5">
                    <p className="font-bold text-[#1e2d24] flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-[#14533c]" />
                      สถานะคิวการ์ด: {CARD_STATUS_LABELS[selectedDonation.cardStatus || '']}
                    </p>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['draft', 'approved', 'posted'] as CardStatus[]).map((st) => (
                        <button
                          key={st}
                          type="button"
                          disabled={busy}
                          onClick={() => handleCardStatus(st)}
                          className={`py-2 rounded-lg text-[11px] font-bold border transition-colors ${
                            selectedDonation.cardStatus === st
                              ? 'bg-[#14533c] text-white border-[#14533c]'
                              : 'bg-white text-[#1e2d24] border-[#cfdcd3] hover:bg-[#f6f8f5]'
                          }`}
                        >
                          {CARD_STATUS_LABELS[st]}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-[#5a6c60]">
                      <CheckCircle2 className="w-3 h-3 inline mr-1 text-[#14533c]" />
                      ภาพผู้บริจาคจะเผยแพร่บนหน้าสาธารณะเมื่อกด "อนุมัติแล้ว" หรือ "บันทึกโพสต์แล้ว" เท่านั้น
                    </p>
                  </div>

                  {/* Generated Caption */}
                  <div className="space-y-1">
                    <label className="font-bold text-[#1e2d24]">ข้อความโพสต์สำเร็จรูป</label>
                    <textarea
                      rows={5}
                      readOnly
                      value={captionText}
                      className="w-full rounded-lg border border-[#cfdcd3] p-2.5 text-xs bg-[#fbfcfb] leading-relaxed"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
