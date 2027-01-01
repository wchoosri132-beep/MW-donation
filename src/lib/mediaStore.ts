import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type { MediaSlot, PublicMedia } from '../types';

const CHUNK_CHAR_SIZE = 480_000; // ~360KB binary per chunk, safely below Firestore 1MB doc limit
const mediaUrlCache = new Map<string, string>();

export function evictMediaCache(mediaId: string): void {
  const existing = mediaUrlCache.get(mediaId);
  if (existing && existing.startsWith('blob:')) {
    URL.revokeObjectURL(existing);
  }
  mediaUrlCache.delete(mediaId);
}

export function clearAllMediaCache(): void {
  for (const [, url] of mediaUrlCache) {
    if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  }
  mediaUrlCache.clear();
}

function fileToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('ไม่สามารถอ่านไฟล์ได้'));
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const byteChars = atob(base64);
  const byteArrays: BlobPart[] = [];
  for (let offset = 0; offset < byteChars.length; offset += 8192) {
    const slice = byteChars.slice(offset, offset + 8192);
    const nums = new Uint8Array(slice.length);
    for (let i = 0; i < slice.length; i++) nums[i] = slice.charCodeAt(i);
    byteArrays.push(nums);
  }
  return new Blob(byteArrays, { type: mimeType });
}

async function sha256Hex(blob: Blob): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return '';
  const buf = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function resizeImageIfNeeded(
  file: File,
  maxDimension = 1600,
  preservePng = false
): Promise<{ blob: Blob; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' }> {
  const imgUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('ไฟล์ภาพเสียหายหรือไม่รองรับ'));
      el.src = imgUrl;
    });

    const scale = Math.min(1, maxDimension / Math.max(img.width, img.height, 1));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('ไม่สามารถประมวลผลภาพได้');
    ctx.drawImage(img, 0, 0, w, h);

    const outMime: 'image/jpeg' | 'image/png' | 'image/webp' =
      preservePng || file.type === 'image/png'
        ? 'image/png'
        : file.type === 'image/webp'
        ? 'image/webp'
        : 'image/jpeg';

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('ไม่สามารถแปลงไฟล์ภาพได้'))),
        outMime,
        outMime === 'image/png' ? undefined : 0.88
      );
    });
    return { blob, mimeType: outMime };
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}

export async function uploadPrivateAttachment(params: {
  id: string;
  ownerId: string;
  type: 'evidence' | 'donor_photo';
  file: File;
  uploadedByUid: string;
}): Promise<{ id: string; fileName: string; mimeType: string; sizeBytes: number; checksum: string }> {
  const { id, ownerId, type, file, uploadedByUid } = params;
  const maxBytes = type === 'evidence' ? 8 * 1024 * 1024 : 15 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error(`ไฟล์มีขนาดเกิน ${Math.round(maxBytes / (1024 * 1024))} MB`);
  }

  let blob: Blob = file;
  let mimeType = file.type || 'application/octet-stream';

  if (type === 'donor_photo') {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      throw new Error('รองรับเฉพาะภาพ JPG, PNG หรือ WebP');
    }
    const resized = await resizeImageIfNeeded(file, 1600, file.type === 'image/png');
    blob = resized.blob;
    mimeType = resized.mimeType;
  } else if (file.type.startsWith('image/')) {
    const resized = await resizeImageIfNeeded(file, 1800, false);
    blob = resized.blob;
    mimeType = resized.mimeType;
  } else if (file.type !== 'application/pdf') {
    throw new Error('หลักฐานรองรับเฉพาะไฟล์ภาพและ PDF เท่านั้น');
  }

  const base64 = await fileToBase64(blob);
  const chunks: string[] = [];
  for (let i = 0; i < base64.length; i += CHUNK_CHAR_SIZE) {
    chunks.push(base64.slice(i, i + CHUNK_CHAR_SIZE));
  }
  if (chunks.length > 60) {
    throw new Error('ไฟล์มีขนาดใหญ่เกินกว่าที่ระบบรองรับ');
  }

  const checksum = await sha256Hex(blob);
  const now = new Date().toISOString();

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'private_attachments', id), {
      id,
      ownerId,
      type,
      fileName: file.name.slice(0, 180),
      mimeType,
      sizeBytes: blob.size,
      chunkCount: chunks.length,
      checksum,
      uploadedByUid,
      createdAt: now,
    });
    chunks.forEach((data, index) => {
      batch.set(doc(db, 'private_attachments', id, 'chunks', String(index)), { index, data });
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `private_attachments/${id}`);
  }

  return { id, fileName: file.name, mimeType, sizeBytes: blob.size, checksum };
}

export async function downloadPrivateAttachmentBlob(attId: string): Promise<{ blob: Blob; fileName: string }> {
  try {
    const metaSnap = await getDoc(doc(db, 'private_attachments', attId));
    if (!metaSnap.exists()) throw new Error('ไม่พบไฟล์แนบในระบบ');
    const meta = metaSnap.data() as { fileName: string; mimeType: string; chunkCount: number };
    const chunkSnaps = await getDocs(
      query(collection(db, 'private_attachments', attId, 'chunks'), orderBy('index', 'asc'), limit(60))
    );
    const fullB64 = chunkSnaps.docs.map((d) => String(d.data().data || '')).join('');
    return {
      blob: base64ToBlob(fullB64, meta.mimeType),
      fileName: meta.fileName,
    };
  } catch (err) {
    if (err instanceof Error && err.message.includes('ไม่พบไฟล์')) throw err;
    handleFirestoreError(err, OperationType.GET, `private_attachments/${attId}`);
  }
}

export async function uploadPublicMediaAsset(params: {
  id: string;
  slot: MediaSlot;
  ownerId?: string;
  blob: Blob;
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  updatedByUid: string;
  verifiedFinance?: boolean;
}): Promise<PublicMedia> {
  const { id, slot, ownerId, blob, fileName, mimeType, updatedByUid, verifiedFinance } = params;
  const base64 = await fileToBase64(blob);
  const chunks: string[] = [];
  for (let i = 0; i < base64.length; i += CHUNK_CHAR_SIZE) {
    chunks.push(base64.slice(i, i + CHUNK_CHAR_SIZE));
  }
  if (chunks.length > 40) {
    throw new Error('ไฟล์ภาพมีขนาดใหญ่เกินกำหนด');
  }

  const now = new Date().toISOString();
  const meta: PublicMedia = {
    id,
    slot,
    ...(ownerId ? { ownerId } : {}),
    fileName: fileName.slice(0, 180),
    mimeType,
    sizeBytes: blob.size,
    chunkCount: chunks.length,
    active: true,
    ...(typeof verifiedFinance === 'boolean' ? { verifiedFinance } : {}),
    updatedByUid,
    updatedAt: now,
  };

  try {
    // Delete any stale trailing chunks first if overwriting a slot doc
    const oldChunks = await getDocs(collection(db, 'public_media', id, 'chunks')).catch(() => null);
    const batch = writeBatch(db);
    if (oldChunks) {
      oldChunks.docs.forEach((d) => batch.delete(d.ref));
    }
    batch.set(doc(db, 'public_media', id), meta);
    chunks.forEach((data, index) => {
      batch.set(doc(db, 'public_media', id, 'chunks', String(index)), { index, data });
    });
    await batch.commit();
    evictMediaCache(id);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `public_media/${id}`);
  }

  return meta;
}

export async function publishPrivatePhotoToPublic(params: {
  privateAttachmentId: string;
  publicMediaId: string;
  ownerId: string;
  updatedByUid: string;
}): Promise<PublicMedia> {
  const { blob, fileName } = await downloadPrivateAttachmentBlob(params.privateAttachmentId);
  const mime: 'image/jpeg' | 'image/png' | 'image/webp' =
    blob.type === 'image/png'
      ? 'image/png'
      : blob.type === 'image/webp'
      ? 'image/webp'
      : 'image/jpeg';
  return uploadPublicMediaAsset({
    id: params.publicMediaId,
    slot: 'donor_photo',
    ownerId: params.ownerId,
    blob,
    fileName,
    mimeType: mime,
    updatedByUid: params.updatedByUid,
  });
}

export async function deletePublicMediaAsset(mediaId: string): Promise<void> {
  try {
    const chunkSnaps = await getDocs(collection(db, 'public_media', mediaId, 'chunks')).catch(() => null);
    const batch = writeBatch(db);
    if (chunkSnaps) {
      chunkSnaps.docs.forEach((d) => batch.delete(d.ref));
    }
    batch.delete(doc(db, 'public_media', mediaId));
    await batch.commit();
    evictMediaCache(mediaId);
  } catch (err) {
    // Fallback single delete if doc already gone
    await deleteDoc(doc(db, 'public_media', mediaId)).catch(() => {});
    evictMediaCache(mediaId);
    console.warn('deletePublicMediaAsset note:', err);
  }
}

export async function loadPublicMediaObjectUrl(mediaId: string): Promise<string | null> {
  const cached = mediaUrlCache.get(mediaId);
  if (cached) return cached;

  try {
    const metaSnap = await getDoc(doc(db, 'public_media', mediaId));
    if (!metaSnap.exists()) return null;
    const meta = metaSnap.data() as PublicMedia;
    if (!meta.active) return null;
    const chunkSnaps = await getDocs(
      query(collection(db, 'public_media', mediaId, 'chunks'), orderBy('index', 'asc'))
    );
    if (chunkSnaps.empty) return null;
    const fullB64 = chunkSnaps.docs.map((d) => String(d.data().data || '')).join('');
    const blob = base64ToBlob(fullB64, meta.mimeType);
    const url = URL.createObjectURL(blob);
    mediaUrlCache.set(mediaId, url);
    return url;
  } catch {
    return null;
  }
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2500);
}
