import { formatSatang, isMonkHonorific } from './domain';

export interface ThankYouCardInput {
  displayName: string;
  amountSatang?: number; // undefined when consent === 'name' (hide amount)
  showAmount: boolean;
  dateIso: string;
  environment: 'staging' | 'production';
  donorPhotos?: HTMLImageElement[]; // 0–3 images, already consent-checked
  logoImg?: HTMLImageElement | null;
  skylineImg?: HTMLImageElement | null;
  donationQrImg?: HTMLImageElement | null;
}

export const FOOTER_LINES_TH = [
  'โรงพยาบาลแม่วาง ขอขอบคุณในความอนุเคราะห์และการสนับสนุนช่วยเหลือ',
  'การสนับสนุนของท่านคือกำลังใจและส่วนสำคัญในการยกระดับการรักษาพยาบาลเพื่อส่วนรวม',
  'ขอผลแห่งความดีงามนี้ จงย้อนกลับมาส่งเสริมให้ท่านและครอบครัวเปี่ยมด้วยความสุขสวัสดี มีสุขภาพแข็งแรง และเจริญรุ่งเรืองยิ่งๆ ขึ้นไป',
] as const;

export function buildPostCaption(params: {
  displayName: string;
  amountSatang?: number;
  showAmount: boolean;
  environment: 'staging' | 'production';
}): string {
  const greeting = isMonkHonorific(params.displayName) ? 'ขอกราบขอบพระคุณ' : 'ขอขอบพระคุณ';
  const amtPart =
    params.showAmount && typeof params.amountSatang === 'number'
      ? ` ร่วมสมทบทุนจำนวน ${formatSatang(params.amountSatang)} บาท`
      : ' ร่วมส่งต่อน้ำใจสมทบทุน';
  const lines = [
    `โรงพยาบาลแม่วาง ${greeting} ${params.displayName}${amtPart}`,
    'สมทบทุนเสริมโครงสร้างอาคารโรงพยาบาลแม่วาง',
    'ครบ 3 รอบ 36 ปี โรงพยาบาลแม่วาง • เคียงอยู่ คู่คนแม่วาง',
    '#36ปีโรงพยาบาลแม่วาง #เคียงอยู่คู่คนแม่วาง #MW36SmartGiving',
  ];
  if (params.environment === 'staging') {
    lines.push('(ข้อมูลสังเคราะห์สำหรับทดสอบระบบ Staging)');
  }
  return lines.join('\n');
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('ไม่สามารถโหลดภาพได้'));
    img.src = src;
  });
}

function segmentsTh(text: string, granularity: 'word' | 'grapheme'): string[] {
  const IntlAny = Intl as unknown as {
    Segmenter?: new (
      locale: string,
      opts: { granularity: 'word' | 'grapheme' }
    ) => { segment: (s: string) => Iterable<{ segment: string }> };
  };
  if (typeof IntlAny.Segmenter === 'function') {
    return Array.from(new IntlAny.Segmenter('th', { granularity }).segment(text)).map(
      (s) => s.segment
    );
  }
  return granularity === 'grapheme' ? Array.from(text) : text.split(/(\s+)/);
}

function wrapThaiText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = segmentsTh(String(text || '').trim(), 'word');
  const rows: string[] = [];
  let line = '';
  for (const word of words) {
    if (ctx.measureText(word).width > maxWidth) {
      if (line.trim()) rows.push(line.trim());
      line = '';
      for (const g of segmentsTh(word, 'grapheme')) {
        if (line && ctx.measureText(line + g).width > maxWidth) {
          rows.push(line);
          line = '';
        }
        line += g;
      }
      continue;
    }
    if (line && ctx.measureText(line + word).width > maxWidth) {
      rows.push(line.trim());
      line = word.trimStart();
    } else {
      line += word;
    }
  }
  if (line.trim()) rows.push(line.trim());
  return rows.length ? rows : [''];
}

function drawFittedSingleLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  y: number,
  startSize: number,
  maxWidth: number,
  color: string,
  weight = 700,
  minSize = 16
): number {
  let fs = startSize;
  ctx.font = `${weight} ${fs}px "Noto Sans Thai", sans-serif`;
  while (ctx.measureText(text).width > maxWidth && fs > minSize) {
    fs -= 1;
    ctx.font = `${weight} ${fs}px "Noto Sans Thai", sans-serif`;
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, cx, y);
  return fs;
}

function drawNameBlock(
  ctx: CanvasRenderingContext2D,
  name: string,
  box: { x: number; y: number; w: number; h: number },
  maxSize: number,
  minSize: number,
  maxLines: number,
  color: string
): void {
  let fs = maxSize;
  let rows: string[] = [];
  let lh = fs * 1.3;

  for (; fs >= minSize; fs -= 1) {
    ctx.font = `700 ${fs}px "Noto Sans Thai", sans-serif`;
    rows = wrapThaiText(ctx, name, box.w);
    lh = fs * 1.28;
    if (rows.length <= maxLines && rows.length * lh <= box.h) break;
  }

  if (fs < minSize) {
    fs = minSize;
    ctx.font = `700 ${fs}px "Noto Sans Thai", sans-serif`;
    rows = wrapThaiText(ctx, name, box.w);
    lh = fs * 1.24;
    while (rows.length * lh > box.h && fs > 12) {
      fs -= 1;
      ctx.font = `700 ${fs}px "Noto Sans Thai", sans-serif`;
      rows = wrapThaiText(ctx, name, box.w);
      lh = fs * 1.24;
    }
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  const top = box.y + (box.h - rows.length * lh) / 2 + lh / 2;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineWidth = fs * 0.025;
  ctx.strokeStyle = color;
  rows.forEach((row, i) => {
    const ry = top + i * lh;
    ctx.strokeText(row, box.x + box.w / 2, ry);
    ctx.fillText(row, box.x + box.w / 2, ry);
  });
  ctx.restore();
}

function drawGoldDivider(ctx: CanvasRenderingContext2D, cx: number, y: number, width: number): void {
  ctx.save();
  ctx.strokeStyle = '#c5963e99';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx - width / 2, y);
  ctx.lineTo(cx - 16, y);
  ctx.moveTo(cx + 16, y);
  ctx.lineTo(cx + width / 2, y);
  ctx.stroke();

  ctx.fillStyle = '#b48228';
  ctx.beginPath();
  ctx.moveTo(cx, y - 7);
  ctx.lineTo(cx + 8, y);
  ctx.lineTo(cx, y + 7);
  ctx.lineTo(cx - 8, y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawLannaCornerOrnament(ctx: CanvasRenderingContext2D, mirrorX: boolean): void {
  ctx.save();
  if (mirrorX) {
    ctx.translate(1080, 0);
    ctx.scale(-1, 1);
  }
  // Subtle Lanna tung & lotus floral motifs in warm gold-ochre
  ctx.globalAlpha = 0.24;
  ctx.strokeStyle = '#b6832c';
  ctx.fillStyle = '#d9ae5a';
  ctx.lineWidth = 2.4;

  // Vertical ceremonial tung banner
  ctx.beginPath();
  ctx.moveTo(34, 18);
  ctx.lineTo(82, 18);
  ctx.lineTo(74, 210);
  ctx.lineTo(58, 245);
  ctx.lineTo(42, 210);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Horizontal golden stripes on tung
  ctx.strokeStyle = '#fff8e8';
  ctx.lineWidth = 2;
  for (let y = 52; y <= 190; y += 28) {
    ctx.beginPath();
    ctx.moveTo(41, y);
    ctx.lineTo(75, y);
    ctx.stroke();
  }

  // Stylized Lanna floral petal cluster at upper corner
  ctx.fillStyle = '#c49033';
  const petals = [
    [118, 42, 18, 8, -0.3],
    [136, 58, 16, 7, 0.25],
    [108, 66, 15, 7, -0.8],
    [154, 40, 12, 6, 0.1],
  ];
  for (const [px, py, rx, ry, rot] of petals) {
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rot);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function drawFallbackSkyline(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.save();
  ctx.translate(x, y);
  // Subtle two-tone warm architectural silhouette of Mae Wang Hospital & Northern hills
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#c89b4938');
  grad.addColorStop(0.75, '#9d6d2428');
  grad.addColorStop(1, '#fff7ed00');
  ctx.fillStyle = grad;

  // Soft mountain ridge behind hospital
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.quadraticCurveTo(w * 0.18, h * 0.18, w * 0.36, h * 0.52);
  ctx.quadraticCurveTo(w * 0.58, h * 0.08, w * 0.82, h * 0.48);
  ctx.quadraticCurveTo(w * 0.92, h * 0.32, w, h * 0.65);
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();

  // Two-tone hospital building facade silhouette
  ctx.fillStyle = '#8b5e2426';
  const bx = w * 0.24;
  const bw = w * 0.52;
  const by = h * 0.26;
  const bh = h * 0.66;
  ctx.fillRect(bx, by + 22, bw, bh - 22);
  // Lanna pitched roofline
  ctx.beginPath();
  ctx.moveTo(bx - 18, by + 26);
  ctx.lineTo(bx + bw / 2, by - 14);
  ctx.lineTo(bx + bw + 18, by + 26);
  ctx.closePath();
  ctx.fill();

  // Clean hospital cross emblem & window grid
  ctx.fillStyle = '#fff9ee99';
  const cols = 7;
  const winW = (bw - 56) / cols;
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillRect(bx + 28 + c * winW + 4, by + 40 + r * 28, winW - 8, 16);
    }
  }
  ctx.restore();
}

function drawFallbackLogoEmblem(ctx: CanvasRenderingContext2D, cx: number, y: number, size: number): void {
  ctx.save();
  const r = size * 0.44;
  const cy = y + size / 2;

  const ringGrad = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  ringGrad.addColorStop(0, '#c89128');
  ringGrad.addColorStop(0.5, '#f0cc74');
  ringGrad.addColorStop(1, '#976216');

  ctx.fillStyle = '#fffbf2';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.lineWidth = 4;
  ctx.strokeStyle = ringGrad;
  ctx.stroke();

  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#d8b262';
  ctx.beginPath();
  ctx.arc(cx, cy, r - 7, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#8b5412';
  ctx.font = `800 ${Math.round(size * 0.34)}px "Noto Sans Thai", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('36', cx, cy - size * 0.06);

  ctx.fillStyle = '#643910';
  ctx.font = `700 ${Math.round(size * 0.095)}px "Noto Sans Thai", sans-serif`;
  ctx.fillText('ปี รพ.แม่วาง', cx, cy + size * 0.19);
  ctx.restore();
}

function drawDonorPhotoFeathered(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  box: { x: number; y: number; w: number; h: number }
): void {
  const w = Math.max(2, Math.round(box.w));
  const h = Math.max(2, Math.round(box.h));
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const p = off.getContext('2d');
  if (!p) return;

  const cover = Math.max(w / img.width, h / img.height);
  const fit = Math.min(w / img.width, h / img.height);

  const place = (scale: number, yBias: number) => {
    const dw = img.width * scale;
    const dh = img.height * scale;
    p.drawImage(img, (w - dw) / 2, (h - dh) * yBias, dw, dh);
  };

  // Preserve faces & aspect ratio: use blurred backdrop fill if cropping risks cutting key content
  if (fit / cover < 0.83) {
    p.save();
    p.filter = 'blur(20px)';
    p.globalAlpha = 0.55;
    place(cover * 1.2, 0.5);
    p.restore();
    place(fit, 0.5);
  } else {
    place(cover, 0.25);
  }

  // Feather outer edges gently into cream-gold canvas
  const ex = 0.048;
  const ey = 0.05;
  p.globalCompositeOperation = 'destination-in';
  const gx = p.createLinearGradient(0, 0, w, 0);
  gx.addColorStop(0, '#0000');
  gx.addColorStop(ex, '#000');
  gx.addColorStop(1 - ex, '#000');
  gx.addColorStop(1, '#0000');
  p.fillStyle = gx;
  p.fillRect(0, 0, w, h);

  const gy = p.createLinearGradient(0, 0, 0, h);
  gy.addColorStop(0, '#0000');
  gy.addColorStop(ey, '#000');
  gy.addColorStop(1 - ey, '#000');
  gy.addColorStop(1, '#0000');
  p.fillStyle = gy;
  p.fillRect(0, 0, w, h);

  ctx.drawImage(off, box.x, box.y);
}

function drawBronzeAmountInline(
  ctx: CanvasRenderingContext2D,
  amountSatang: number | undefined,
  showAmount: boolean,
  cx: number,
  y: number,
  maxWidth: number
): void {
  if (!showAmount || typeof amountSatang !== 'number') {
    drawFittedSingleLine(ctx, 'ร่วมส่งต่อน้ำใจ', cx, y, 52, maxWidth, '#9b4a07', 700, 24);
    return;
  }

  const numStr = formatSatang(amountSatang);
  const unit = 'บาท';
  let fs = 148;
  let us = 38;
  let nw = 0;
  let uw = 0;
  const gap = 16;

  while (fs > 28) {
    us = Math.min(40, Math.round(fs * 0.36));
    ctx.font = `800 ${fs}px "Noto Sans Thai", Arial, sans-serif`;
    nw = ctx.measureText(numStr).width;
    ctx.font = `600 ${us}px "Noto Sans Thai", sans-serif`;
    uw = ctx.measureText(unit).width;
    if (nw + gap + uw <= maxWidth) break;
    fs -= 2;
  }

  const startX = cx - (nw + gap + uw) / 2;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `800 ${fs}px "Noto Sans Thai", Arial, sans-serif`;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineWidth = fs * 0.04;
  const bronze = ctx.createLinearGradient(0, y - fs * 0.45, 0, y + fs * 0.35);
  bronze.addColorStop(0, '#c87718');
  bronze.addColorStop(0.5, '#a44d03');
  bronze.addColorStop(1, '#7a3406');
  ctx.strokeStyle = bronze;
  ctx.fillStyle = bronze;
  ctx.strokeText(numStr, startX, y + fs * 0.28);
  ctx.fillText(numStr, startX, y + fs * 0.28);
  ctx.restore();

  ctx.font = `600 ${us}px "Noto Sans Thai", sans-serif`;
  ctx.fillStyle = '#5c2a08';
  ctx.fillText(unit, startX + nw + gap, y + fs * 0.28);
}

/**
 * Renders the single canonical 1080x1080 PNG thank-you card per graphics-v4.js
 * and Section 6 specifications (no approved-layout.webp crop, no fabricated QR).
 */
export async function renderThankYouCard1080(
  canvas: HTMLCanvasElement,
  input: ThankYouCardInput
): Promise<void> {
  canvas.width = 1080;
  canvas.height = 1080;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  try {
    await Promise.all([
      document.fonts.load('400 28px "Noto Sans Thai"'),
      document.fonts.load('600 32px "Noto Sans Thai"'),
      document.fonts.load('700 54px "Noto Sans Thai"'),
      document.fonts.load('800 96px "Noto Sans Thai"'),
    ]);
  } catch {
    // Continue even if font load API is unavailable in test environment
  }

  // 1. Warm cream-gold Lanna paper backdrop (no red boxes!)
  const bgGrad = ctx.createLinearGradient(0, 0, 820, 1080);
  bgGrad.addColorStop(0, '#fffaf0');
  bgGrad.addColorStop(0.45, '#fffdf7');
  bgGrad.addColorStop(0.84, '#fbf0d8');
  bgGrad.addColorStop(1, '#f3dfb8');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, 1080, 1080);

  // Subtle double hairline Lanna gold frame
  ctx.strokeStyle = '#d3aa5980';
  ctx.lineWidth = 3;
  ctx.strokeRect(18, 18, 1044, 1044);
  ctx.strokeStyle = '#e5c68388';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(28, 28, 1024, 1024);

  // 2. Corner tung & floral ornaments
  drawLannaCornerOrnament(ctx, false);
  drawLannaCornerOrnament(ctx, true);

  const photos = (input.donorPhotos || []).slice(0, 3);
  const hasPhotos = photos.length > 0;
  const cx = hasPhotos ? 764 : 540;

  // 3. Top two-tone hospital skyline
  if (input.skylineImg) {
    ctx.save();
    ctx.globalAlpha = hasPhotos ? 0.88 : 0.72;
    ctx.globalCompositeOperation = 'multiply';
    const skyW = hasPhotos ? 840 : 660;
    const skyH = Math.round((skyW * input.skylineImg.height) / Math.max(1, input.skylineImg.width));
    const clampedH = Math.min(skyH, 195);
    const sx = (1080 - skyW) / 2;
    const sy = hasPhotos ? 16 : 152;
    ctx.drawImage(input.skylineImg, sx, sy, skyW, clampedH);
    ctx.restore();
  } else {
    if (hasPhotos) {
      drawFallbackSkyline(ctx, 130, 14, 820, 170);
    } else {
      drawFallbackSkyline(ctx, 210, 162, 660, 160);
    }
  }

  // 4. Logo (compact when no photo so it never collides with skyline)
  const logoSize = hasPhotos ? 148 : 138;
  const logoY = hasPhotos ? 166 : 26;
  if (input.logoImg) {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    const r = Math.min(logoSize / input.logoImg.width, logoSize / input.logoImg.height);
    const lw = input.logoImg.width * r;
    const lh = input.logoImg.height * r;
    ctx.drawImage(input.logoImg, cx - lw / 2, logoY + (logoSize - lh) / 2, lw, lh);
    ctx.restore();
  } else {
    drawFallbackLogoEmblem(ctx, cx, logoY, logoSize);
  }

  drawGoldDivider(ctx, cx, hasPhotos ? 330 : 334, 300);

  // 5. Donor Photos (left band, 1–3 photos preserving faces and aspect ratios)
  if (photos.length === 1) {
    drawDonorPhotoFeathered(ctx, photos[0], { x: 26, y: 192, w: 454, h: 576 });
  } else if (photos.length > 1) {
    const totalH = 576;
    const gap = 6;
    const eachH = (totalH - gap * (photos.length - 1)) / photos.length;
    photos.forEach((im, idx) => {
      drawDonorPhotoFeathered(ctx, im, {
        x: 26,
        y: 192 + idx * (eachH + gap),
        w: 454,
        h: eachH,
      });
    });
  }

  // 6. Greeting, Donor Name, Amount & Building Purpose
  const greeting = isMonkHonorific(input.displayName) ? 'ขอกราบขอบพระคุณ' : 'ขอขอบพระคุณ';
  drawFittedSingleLine(ctx, greeting, cx, 368, 38, hasPhotos ? 560 : 880, '#854113', 700, 22);

  drawNameBlock(
    ctx,
    input.displayName,
    hasPhotos ? { x: 492, y: 396, w: 548, h: 108 } : { x: 96, y: 396, w: 888, h: 112 },
    72,
    22,
    3,
    '#301309'
  );

  drawFittedSingleLine(ctx, 'ร่วมทำบุญ', cx, 534, 38, hasPhotos ? 520 : 800, '#613012', 700, 22);

  drawBronzeAmountInline(
    ctx,
    input.amountSatang,
    input.showAmount,
    cx,
    632,
    hasPhotos ? 536 : 820
  );

  drawFittedSingleLine(
    ctx,
    'สมทบทุนเสริมโครงสร้างอาคารโรงพยาบาลแม่วาง',
    cx,
    732,
    hasPhotos ? 28 : 34,
    hasPhotos ? 560 : 880,
    '#6d310d',
    700,
    14
  );

  // 7. Freshly Typeset 3-Part Footer Message + Donation QR Slot (Never from approved-layout.webp!)
  drawGoldDivider(ctx, 540, 782, 860);

  // Subtle cream band for bottom blessing + QR
  const footGrad = ctx.createLinearGradient(0, 796, 0, 1052);
  footGrad.addColorStop(0, '#fff9ecaa');
  footGrad.addColorStop(1, '#f4e0b6cc');
  ctx.fillStyle = footGrad;
  ctx.fillRect(36, 796, 1008, 250);

  // Left text zone (x: 56..810) for 3 blessing segments with golden symbols & bold emphasis
  const textAreaX = 56;
  const textAreaW = 744;

  // Segment 1 (Bold header)
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#5c2c0e';
  ctx.font = '700 23px "Noto Sans Thai", sans-serif';
  ctx.fillText('✦', textAreaX, 834);
  ctx.fillStyle = '#4e240b';
  const seg1Rows = wrapThaiText(ctx, FOOTER_LINES_TH[0], textAreaW - 30);
  seg1Rows.forEach((line, idx) => {
    ctx.fillText(line, textAreaX + 26, 834 + idx * 30);
  });

  // Segment 2
  const seg2Y = 834 + seg1Rows.length * 30 + 14;
  ctx.fillStyle = '#b47d1e';
  ctx.font = '700 20px "Noto Sans Thai", sans-serif';
  ctx.fillText('•', textAreaX + 4, seg2Y);
  ctx.fillStyle = '#5b3419';
  ctx.font = '600 20px "Noto Sans Thai", sans-serif';
  const seg2Rows = wrapThaiText(ctx, FOOTER_LINES_TH[1], textAreaW - 30);
  seg2Rows.forEach((line, idx) => {
    ctx.fillText(line, textAreaX + 26, seg2Y + idx * 27);
  });

  // Segment 3
  const seg3Y = seg2Y + seg2Rows.length * 27 + 14;
  ctx.fillStyle = '#b47d1e';
  ctx.font = '700 20px "Noto Sans Thai", sans-serif';
  ctx.fillText('✦', textAreaX, seg3Y);
  ctx.fillStyle = '#4e240b';
  ctx.font = '700 20px "Noto Sans Thai", sans-serif';
  const seg3Rows = wrapThaiText(ctx, FOOTER_LINES_TH[2], textAreaW - 30);
  seg3Rows.forEach((line, idx) => {
    ctx.fillText(line, textAreaX + 26, seg3Y + idx * 27);
  });

  // Bottom-right Donation QR zone with preserved quiet zone (x: 822..1028)
  const qrZoneX = 824;
  const qrZoneW = 198;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#6c3810';
  ctx.font = '700 17px "Noto Sans Thai", sans-serif';
  ctx.fillText('สแกนเพื่อร่วมบริจาค', qrZoneX + qrZoneW / 2, 818);

  const qrBoxSize = 180;
  const qrBoxX = qrZoneX + (qrZoneW - qrBoxSize) / 2;
  const qrBoxY = 834;

  // Preserved white quiet zone around QR code
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(qrBoxX, qrBoxY, qrBoxSize, qrBoxSize);
  ctx.strokeStyle = '#d4ad5d';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(qrBoxX, qrBoxY, qrBoxSize, qrBoxSize);

  if (input.donationQrImg) {
    const pad = 10; // quiet zone padding
    const avail = qrBoxSize - pad * 2;
    const r = Math.min(avail / input.donationQrImg.width, avail / input.donationQrImg.height);
    const qw = input.donationQrImg.width * r;
    const qh = input.donationQrImg.height * r;
    ctx.drawImage(
      input.donationQrImg,
      qrBoxX + pad + (avail - qw) / 2,
      qrBoxY + pad + (avail - qh) / 2,
      qw,
      qh
    );
  } else {
    // Never fabricate a fake QR code! Show clear neutral notice for PR team
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = '#c5a468';
    ctx.strokeRect(qrBoxX + 10, qrBoxY + 10, qrBoxSize - 20, qrBoxSize - 20);
    ctx.restore();
    ctx.fillStyle = '#8b6b3a';
    ctx.font = '600 15px "Noto Sans Thai", sans-serif';
    ctx.fillText('รออัปโหลด', qrBoxX + qrBoxSize / 2, qrBoxY + 76);
    ctx.fillText('QR บริจาคจริง', qrBoxX + qrBoxSize / 2, qrBoxY + 98);
    ctx.font = '400 12px "Noto Sans Thai", sans-serif';
    ctx.fillText('(รับรองโดยฝ่ายการเงิน)', qrBoxX + qrBoxSize / 2, qrBoxY + 122);
  }

  // Bottom notice
  ctx.textAlign = 'center';
  ctx.fillStyle = '#7e6240';
  ctx.font = '500 14px "Noto Sans Thai", sans-serif';
  const bottomNotice =
    input.environment === 'staging'
      ? 'ครบ 3 รอบ 36 ปี โรงพยาบาลแม่วาง • เคียงอยู่ คู่คนแม่วาง • โหมดทดสอบ Staging (ไม่ใช่หลักฐานการบริจาค)'
      : 'ครบ 3 รอบ 36 ปี โรงพยาบาลแม่วาง • เคียงอยู่ คู่คนแม่วาง • ภาพขอบคุณ ไม่ใช่ใบเสร็จรับเงิน';
  ctx.fillText(bottomNotice, 540, 1060);
}
