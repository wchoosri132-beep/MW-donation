import React, { useEffect, useState } from 'react';
import { Download, FileText, Loader2 } from 'lucide-react';
import { Modal } from './Modal';
import { downloadPrivateAttachmentBlob, triggerBlobDownload } from '../lib/mediaStore';
import type { EvidenceMeta } from '../types';

interface EvidenceViewerModalProps {
  title: string;
  items: EvidenceMeta[];
  open: boolean;
  onClose: () => void;
}

export function EvidenceViewerModal({
  title,
  items,
  open,
  onClose,
}: EvidenceViewerModalProps) {
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMime, setPreviewMime] = useState('');
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [previewName, setPreviewName] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (open && items.length > 0) {
      setSelectedId(items[0].id);
    } else {
      setSelectedId('');
    }
  }, [open, items]);

  useEffect(() => {
    if (!open || !selectedId) return;
    let active = true;
    let createdUrl: string | null = null;
    setLoading(true);
    setError('');
    setPreviewUrl(null);

    downloadPrivateAttachmentBlob(selectedId)
      .then(({ blob, fileName }) => {
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setPreviewUrl(createdUrl);
        setPreviewMime(blob.type);
        setPreviewBlob(blob);
        setPreviewName(fileName);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'ไม่สามารถโหลดไฟล์หลักฐานได้');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [open, selectedId]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`หลักฐานประกอบรายการ: ${title}`}
      subtitle="เอกสารภายในสำหรับตรวจสอบทางการเงินเท่านั้น (ไม่แสดงต่อสาธารณะหรือทีมประชาสัมพันธ์)"
      size="lg"
      footer={
        <>
          {previewBlob && (
            <button
              type="button"
              onClick={() => triggerBlobDownload(previewBlob, previewName || 'evidence')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#cfdcd3] text-sm font-semibold text-[#1e2d24] hover:bg-[#f6f8f5]"
            >
              <Download className="w-4 h-4" />
              ดาวน์โหลดไฟล์
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-semibold"
          >
            ปิด
          </button>
        </>
      }
    >
      {items.length === 0 ? (
        <p className="text-sm text-[#5a6c60] py-6 text-center">ไม่มีไฟล์หลักฐานแนบ</p>
      ) : (
        <div className="space-y-3">
          {items.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              {items.map((ev, idx) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => setSelectedId(ev.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    selectedId === ev.id
                      ? 'bg-[#14533c] text-white border-[#14533c]'
                      : 'bg-white text-[#1e2d24] border-[#cfdcd3] hover:bg-[#f6f8f5]'
                  }`}
                >
                  ไฟล์ที่ {idx + 1}: {ev.name}
                </button>
              ))}
            </div>
          )}

          <div className="min-h-[300px] max-h-[60dvh] rounded-lg border border-[#dce5de] bg-[#f6f8f5] flex items-center justify-center overflow-hidden p-2">
            {loading && <Loader2 className="w-7 h-7 animate-spin text-[#14533c]" />}
            {!loading && error && (
              <p className="text-sm text-[#b42318] p-4 text-center">{error}</p>
            )}
            {!loading && !error && previewUrl && previewMime.startsWith('image/') && (
              <img
                src={previewUrl}
                alt={previewName}
                className="max-h-[56dvh] w-auto object-contain rounded"
              />
            )}
            {!loading && !error && previewUrl && previewMime === 'application/pdf' && (
              <div className="text-center p-6 space-y-3">
                <FileText className="w-12 h-12 mx-auto text-[#14533c]" />
                <p className="text-sm font-semibold text-[#1e2d24]">{previewName}</p>
                <p className="text-xs text-[#5a6c60]">
                  ไฟล์ PDF พร้อมสำหรับการดาวน์โหลดเพื่อตรวจสอบ
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
