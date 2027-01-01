import React, { useEffect, useRef, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { Modal } from './Modal';
import { loadImageElement, renderThankYouCard1080 } from '../lib/cardRenderer';
import { loadPublicMediaObjectUrl } from '../lib/mediaStore';
import { formatSatang, formatThaiDate } from '../lib/domain';
import type { PublicDonor, PublicMedia } from '../types';

interface ThankYouCardModalProps {
  donor: PublicDonor | null;
  publicMedia: PublicMedia[];
  environment: 'staging' | 'production';
  onClose: () => void;
}

export function ThankYouCardModal({
  donor,
  publicMedia,
  environment,
  onClose,
}: ThankYouCardModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rendering, setRendering] = useState(false);

  useEffect(() => {
    if (!donor) return;
    let cancelled = false;

    const render = async () => {
      setRendering(true);
      try {
        const findSlot = (slot: PublicMedia['slot']) =>
          publicMedia.find((m) => m.slot === slot && m.active);

        const loadSlotImg = async (slot: PublicMedia['slot']) => {
          const m = findSlot(slot);
          if (!m) return null;
          const url = await loadPublicMediaObjectUrl(m.id);
          if (!url) return null;
          return loadImageElement(url).catch(() => null);
        };

        const [logoImg, skylineImg, donationQrImg] = await Promise.all([
          loadSlotImg('logo'),
          loadSlotImg('skyline'),
          loadSlotImg('donation_qr'),
        ]);

        // Load approved donor photos ONLY from approvedPhotoMediaIds in public read model
        const donorPhotos: HTMLImageElement[] = [];
        for (const mediaId of (donor.approvedPhotoMediaIds || []).slice(0, 3)) {
          const url = await loadPublicMediaObjectUrl(mediaId);
          if (url) {
            const img = await loadImageElement(url).catch(() => null);
            if (img) donorPhotos.push(img);
          }
        }

        if (cancelled || !canvasRef.current) return;

        await renderThankYouCard1080(canvasRef.current, {
          displayName: donor.displayName,
          amountSatang: donor.consent === 'all' ? donor.amountSatang : undefined,
          showAmount: donor.consent === 'all' && typeof donor.amountSatang === 'number',
          dateIso: donor.date,
          environment,
          donorPhotos,
          logoImg,
          skylineImg,
          donationQrImg,
        });
      } finally {
        if (!cancelled) setRendering(false);
      }
    };

    render();
    return () => {
      cancelled = true;
    };
  }, [donor, publicMedia, environment]);

  const handleDownload = () => {
    if (!canvasRef.current || !donor) return;
    const safeName = donor.displayName.replace(/[^\u0E00-\u0E7Fa-zA-Z0-9_-]/g, '_').slice(0, 40);
    const link = document.createElement('a');
    link.download = `MW36-ThankYou-${safeName || donor.donationId}.png`;
    link.href = canvasRef.current.toDataURL('image/png');
    link.click();
  };

  return (
    <Modal
      open={Boolean(donor)}
      onClose={onClose}
      title="การ์ดขอบคุณผู้บริจาค (1080 × 1080)"
      subtitle={
        donor
          ? `${donor.displayName} · ${
              donor.consent === 'all' && typeof donor.amountSatang === 'number'
                ? `${formatSatang(donor.amountSatang)} บาท`
                : 'ไม่เปิดเผยยอดเงิน'
            } · ${formatThaiDate(donor.date)}`
          : ''
      }
      size="md"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm font-medium text-[#1e2d24] hover:bg-[#f6f8f5]"
          >
            ปิด
          </button>
          <button
            type="button"
            disabled={rendering}
            onClick={handleDownload}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-semibold hover:bg-[#0e3d2b] disabled:opacity-60"
          >
            <Download className="w-4 h-4" />
            ดาวน์โหลดภาพ PNG
          </button>
        </>
      }
    >
      <div className="flex flex-col items-center gap-3">
        <div className="relative w-full max-w-[480px] aspect-square rounded-lg overflow-hidden border border-[#e4cc92] bg-[#fffaf0] shadow-sm">
          {rendering && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/75">
              <Loader2 className="w-7 h-7 animate-spin text-[#14533c]" />
            </div>
          )}
          <canvas
            ref={canvasRef}
            className="w-full h-full block object-contain"
          />
        </div>
        <p className="text-xs text-[#5a6c60] text-center">
          ภาพขอบคุณจากโรงพยาบาลแม่วาง ใช้เพื่อแสดงความขอบคุณเท่านั้น ไม่ใช่ใบเสร็จรับเงินหรือหลักฐานลดหย่อนภาษี
        </p>
      </div>
    </Modal>
  );
}
