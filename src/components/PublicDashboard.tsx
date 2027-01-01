import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Pause,
  Play,
  Info,
  HeartHandshake,
  Image as ImageIcon,
  Shield,
  Calendar,
  MapPin,
} from 'lucide-react';
import {
  ALL_PUBLIC_CATEGORIES,
  CATEGORIES,
  filterAndSortPublicDonors,
  formatInt,
  formatSatang,
  formatThaiDate,
  pct,
  type PublicSortOrder,
} from '../lib/domain';
import { loadPublicMediaObjectUrl } from '../lib/mediaStore';
import { Modal } from './Modal';
import { ThankYouCardModal } from './ThankYouCardModal';
import type { PublicDonor, PublicMedia, PublicSummary } from '../types';

interface PublicDashboardProps {
  summary: PublicSummary | null;
  donors: PublicDonor[];
  publicMedia: PublicMedia[];
  showTeamBar: boolean;
  onToggleTeamBar: () => void;
}

export function PublicDashboard({
  summary,
  donors,
  publicMedia,
  showTeamBar,
  onToggleTeamBar,
}: PublicDashboardProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [sortOrder, setSortOrder] = useState<PublicSortOrder>('latest');

  // Auto-scroll state (matches public14.js UX + accessibility auto-pause)
  const [userPaused, setUserPaused] = useState(false);
  const [interactionPaused, setInteractionPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const wallRef = useRef<HTMLDivElement | null>(null);

  // Modals
  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [giveModalOpen, setGiveModalOpen] = useState(false);
  const [cardDonor, setCardDonor] = useState<PublicDonor | null>(null);

  // Loaded public slot image object URLs
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [eventPosterUrl, setEventPosterUrl] = useState<string | null>(null);
  const [givePosterUrl, setGivePosterUrl] = useState<string | null>(null);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (mq) {
      setReducedMotion(mq.matches);
      const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
      mq.addEventListener?.('change', handler);
      return () => mq.removeEventListener?.('change', handler);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const loadSlots = async () => {
      const findId = (slot: PublicMedia['slot']) =>
        publicMedia.find((m) => m.slot === slot && m.active)?.id;

      const [lId, eId, gId] = [findId('logo'), findId('event'), findId('give')];
      const [lUrl, eUrl, gUrl] = await Promise.all([
        lId ? loadPublicMediaObjectUrl(lId) : Promise.resolve(null),
        eId ? loadPublicMediaObjectUrl(eId) : Promise.resolve(null),
        gId ? loadPublicMediaObjectUrl(gId) : Promise.resolve(null),
      ]);
      if (!active) return;
      setLogoUrl(lUrl);
      setEventPosterUrl(eUrl);
      setGivePosterUrl(gUrl);
    };
    loadSlots();
    return () => {
      active = false;
    };
  }, [publicMedia]);

  const visibleDonors = useMemo(
    () => filterAndSortPublicDonors(donors, searchQuery, categoryFilter, sortOrder),
    [donors, searchQuery, categoryFilter, sortOrder]
  );

  const anyModalOpen = eventModalOpen || giveModalOpen || Boolean(cardDonor);
  const isPaused =
    userPaused ||
    interactionPaused ||
    reducedMotion ||
    anyModalOpen ||
    searchQuery.trim().length > 0 ||
    categoryFilter.length > 0;

  // Smooth auto-scroll on desktop/wall when unpaused
  useEffect(() => {
    if (isPaused) return;
    const el = wallRef.current;
    if (!el) return;

    let rafId = 0;
    let lastTs = performance.now();
    let carry = 0;

    const tick = (now: number) => {
      const dt = Math.min(80, now - lastTs);
      lastTs = now;
      if (el.scrollHeight > el.clientHeight + 8) {
        carry += (dt / 1000) * 26; // ~26px/s smooth vertical scroll
        if (carry >= 1) {
          const step = Math.floor(carry);
          carry -= step;
          if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) {
            el.scrollTop = 0;
          } else {
            el.scrollTop += step;
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPaused, visibleDonors.length]);

  const totalSatang = summary?.totalSatang ?? 0;
  const targetSatang = summary?.targetSatang ?? 1_000_000_000;
  const showTarget = summary?.showTarget ?? true;
  const verifiedCount = summary?.verifiedCount ?? 0;
  const wallCount = summary?.wallCount ?? 0;
  const hiddenCount = summary?.hiddenCount ?? 0;
  const environment = summary?.environment ?? 'staging';
  const progressPct = pct(totalSatang, targetSatang);

  const categoryRows = useMemo(() => {
    const counts = summary?.categoryCounts || {};
    const total = Math.max(1, verifiedCount);
    const ordered = ALL_PUBLIC_CATEGORIES.map((cat) => ({
      name: cat,
      count: counts[cat] || 0,
      percent: ((counts[cat] || 0) / total) * 100,
    })).filter((r) => r.count > 0 || (CATEGORIES as readonly string[]).includes(r.name));
    return ordered.sort((a, b) => b.count - a.count);
  }, [summary?.categoryCounts, verifiedCount]);

  return (
    <div
      id="p14"
      className={`mw-public-screen flex flex-col bg-[#f6f8f5] ${
        showTeamBar ? 'has-teamnav' : ''
      }`}
    >
      {/* Top Public Header (Exact public14.js structure) */}
      <header className="bg-white border-b border-[#dce5de] shrink-0">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {logoUrl ? (
              <img
                src={logoUrl}
                alt="ตราสัญลักษณ์ 36 ปี โรงพยาบาลแม่วาง"
                className="w-11 h-11 sm:w-12 sm:h-12 object-contain shrink-0"
              />
            ) : (
              <div
                aria-hidden="true"
                className="w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-[#fffaf0] border-2 border-[#d9a63c] flex flex-col items-center justify-center shrink-0 shadow-xs"
              >
                <span className="text-base font-extrabold text-[#8c520d] leading-none">
                  36
                </span>
                <span className="text-[9px] font-bold text-[#643910] leading-tight">
                  รพ.แม่วาง
                </span>
              </div>
            )}
            <div className="min-w-0">
              <h1 className="text-base sm:text-xl font-extrabold text-[#14533c] leading-tight truncate">
                ทุกน้ำใจ ร่วมสร้างโรงพยาบาลของเรา
              </h1>
              <p className="text-xs sm:text-sm text-[#5a6c60] truncate">
                สมทบทุนเสริมโครงสร้างอาคารโรงพยาบาลแม่วาง • ครบ 3 รอบ 36 ปี โรงพยาบาลแม่วาง
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setEventModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#cfdcd3] bg-white text-[#1e2d24] text-xs sm:text-sm font-semibold hover:bg-[#f6f8f5] transition-colors"
            >
              <Info className="w-4 h-4 text-[#14533c]" />
              รายละเอียดงาน
            </button>
            <button
              type="button"
              onClick={() => setGiveModalOpen(true)}
              className="mw-gold-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs sm:text-sm font-extrabold transition-all"
            >
              <HeartHandshake className="w-4 h-4" />
              ร่วมบริจาค
            </button>
          </div>
        </div>
      </header>

      {/* Main 2-Column Single-Screen Dashboard */}
      <main className="flex-1 min-h-0 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-4 grid grid-cols-1 lg:grid-cols-12 gap-4 overflow-y-auto lg:overflow-hidden">
        {/* Left Column: Gold Confirmed Total + 3 Stats + Category Count Proportions */}
        <section className="lg:col-span-5 xl:col-span-4 flex flex-col gap-3.5 min-h-0 lg:overflow-y-auto mw-scroll pr-0.5">
          {/* Gold Gradient Confirmed Total Card */}
          <div className="mw-gold-total rounded-xl p-5 text-center border border-[#d69b22]/60 shrink-0">
            <p className="text-xs sm:text-sm font-bold tracking-wide text-[#573005]">
              ยอดบริจาคยืนยันแล้วทั้งหมด
            </p>
            <div className="mt-1.5 flex items-baseline justify-center gap-2">
              <span className="text-4xl sm:text-[42px] font-extrabold tracking-tight tabular-nums leading-none text-[#2c1502]">
                {formatSatang(totalSatang)}
              </span>
              <span className="text-base sm:text-lg font-bold text-[#4a2604]">บาท</span>
            </div>

            {showTarget && (
              <div className="mt-4 text-left bg-white/40 rounded-lg p-3 border border-white/45">
                <div className="flex items-center justify-between text-xs font-bold text-[#452403] mb-1.5">
                  <span>เป้าหมาย {formatSatang(targetSatang)} บาท</span>
                  <span className="tabular-nums">{progressPct.toFixed(1)}%</span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-[#3a1f04]/15 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#14533c] transition-all duration-500"
                    style={{ width: `${Math.max(progressPct, totalSatang > 0 ? 1.5 : 0)}%` }}
                  />
                </div>
              </div>
            )}

            <p className="mt-2.5 text-[11px] font-medium text-[#573005]/85">
              {summary?.latestDate
                ? `อัปเดตข้อมูลล่าสุด ${formatThaiDate(summary.latestDate)}`
                : 'แสดงเฉพาะยอดที่ผ่านการตรวจสอบและยืนยันแล้ว'}
            </p>
          </div>

          {/* 3 Stat Boxes (ทั้งหมด / ในทำเนียบ / ไม่เผยแพร่) */}
          <div className="grid grid-cols-3 gap-2.5 shrink-0">
            <div className="bg-white rounded-xl border border-[#dce5de] p-3 text-center">
              <p className="text-[11px] font-semibold text-[#5a6c60]">ทั้งหมด</p>
              <p className="text-xl font-extrabold text-[#14533c] tabular-nums mt-0.5">
                {formatInt(verifiedCount)}
              </p>
              <p className="text-[10px] text-[#5a6c60]">รายการยืนยัน</p>
            </div>
            <div className="bg-white rounded-xl border border-[#dce5de] p-3 text-center">
              <p className="text-[11px] font-semibold text-[#5a6c60]">ในทำเนียบ</p>
              <p className="text-xl font-extrabold text-[#1e2d24] tabular-nums mt-0.5">
                {formatInt(wallCount)}
              </p>
              <p className="text-[10px] text-[#5a6c60]">เผยแพร่รายชื่อ</p>
            </div>
            <div className="bg-white rounded-xl border border-[#dce5de] p-3 text-center">
              <p className="text-[11px] font-semibold text-[#5a6c60]">ไม่เผยแพร่</p>
              <p className="text-xl font-extrabold text-[#5a6c60] tabular-nums mt-0.5">
                {formatInt(hiddenCount)}
              </p>
              <p className="text-[10px] text-[#5a6c60]">นับในยอดรวม</p>
            </div>
          </div>

          {/* Category Count Proportion Bars (สัดส่วนตามจำนวนรายการ) */}
          <div className="bg-white rounded-xl border border-[#dce5de] p-4 flex-1 min-h-0 flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-bold text-[#1e2d24]">
                สัดส่วนตามจำนวนรายการ
              </h2>
              <span className="text-[11px] text-[#5a6c60] tabular-nums">
                รวม {formatInt(verifiedCount)} รายการ
              </span>
            </div>
            <div className="space-y-2.5 overflow-y-auto mw-scroll pr-1">
              {categoryRows.map((cat) => (
                <div key={cat.name}>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="font-medium text-[#1e2d24] truncate pr-2">
                      {cat.name}
                    </span>
                    <span className="text-[#5a6c60] tabular-nums shrink-0">
                      {formatInt(cat.count)} ({cat.percent.toFixed(0)}%)
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-[#edf2ee] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#14533c]/85 transition-all duration-300"
                      style={{ width: `${cat.percent}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Right Column: Public Donor Wall with Privacy-Safe Search/Filter/Sort & Auto-Scroll */}
        <section className="lg:col-span-7 xl:col-span-8 bg-white rounded-xl border border-[#dce5de] flex flex-col min-h-[420px] lg:min-h-0 overflow-hidden">
          {/* Wall Header & Controls */}
          <div className="px-4 py-3 border-b border-[#dce5de] bg-[#fbfcfb] shrink-0 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-[#14533c]">
                  ทำเนียบผู้มีจิตศรัทธา
                </h2>
                <p className="text-[11px] text-[#5a6c60]">
                  แสดงเฉพาะรายการที่ยืนยันแล้วและได้รับความยินยอมให้เผยแพร่ ({formatInt(visibleDonors.length)} รายการ)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUserPaused((p) => !p)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#cfdcd3] bg-white text-xs font-semibold text-[#1e2d24] hover:bg-[#f6f8f5]"
              >
                {userPaused ? (
                  <>
                    <Play className="w-3.5 h-3.5 text-[#14533c]" />
                    เลื่อนอัตโนมัติ
                  </>
                ) : (
                  <>
                    <Pause className="w-3.5 h-3.5 text-[#8c520d]" />
                    หยุดเลื่อนชั่วคราว
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <div className="sm:col-span-5 relative">
                <Search className="w-4 h-4 text-[#5a6c60] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onFocus={() => setInteractionPaused(true)}
                  onBlur={() => setInteractionPaused(false)}
                  placeholder="ค้นหาชื่อในทำเนียบ..."
                  aria-label="ค้นหาชื่อในทำเนียบ"
                  className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#cfdcd3] text-xs sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#14533c]/25 focus:border-[#14533c]"
                />
              </div>
              <div className="sm:col-span-4">
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  aria-label="กรองตามหมวดผู้บริจาค"
                  className="w-full px-3 py-2 rounded-lg border border-[#cfdcd3] text-xs sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#14533c]/25"
                >
                  <option value="">ทุกหมวด (ที่เปิดเผยหมวด)</option>
                  {CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-3">
                <select
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value as PublicSortOrder)}
                  aria-label="เรียงลำดับรายชื่อ"
                  className="w-full px-3 py-2 rounded-lg border border-[#cfdcd3] text-xs sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#14533c]/25"
                >
                  <option value="latest">ล่าสุด</option>
                  <option value="high">ยอดมากไปน้อย</option>
                  <option value="low">ยอดน้อยไปมาก</option>
                  <option value="name">ชื่อ ก–ฮ</option>
                </select>
              </div>
            </div>
          </div>

          {/* Scrollable Donor List */}
          <div
            ref={wallRef}
            onMouseEnter={() => setInteractionPaused(true)}
            onMouseLeave={() => setInteractionPaused(false)}
            onTouchStart={() => setInteractionPaused(true)}
            onWheel={() => setInteractionPaused(true)}
            className="flex-1 overflow-y-auto mw-scroll divide-y divide-[#edf2ee]"
          >
            {visibleDonors.length === 0 ? (
              <div className="h-full min-h-[240px] flex flex-col items-center justify-center p-8 text-center text-[#5a6c60]">
                <HeartHandshake className="w-10 h-10 text-[#c98a1d]/70 mb-2" />
                <p className="text-sm font-semibold text-[#1e2d24]">
                  {donors.length === 0
                    ? 'ยังไม่มีรายชื่อในทำเนียบที่ยืนยันแล้ว'
                    : 'ไม่พบรายชื่อที่ตรงกับเงื่อนไขการค้นหา'}
                </p>
                <p className="text-xs mt-1 max-w-sm">
                  {donors.length === 0
                    ? 'เมื่อทีมการเงินตรวจสอบและยืนยันยอดบริจาคแล้ว รายชื่อที่ยินยอมเผยแพร่จะปรากฏที่นี่โดยอัตโนมัติ'
                    : 'ลองล้างคำค้นหาหรือเลือกทุกหมวดเพื่อดูรายชื่อทั้งหมด'}
                </p>
              </div>
            ) : (
              visibleDonors.map((d) => (
                <div
                  key={d.donationId}
                  className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#fffaf0]/60 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm sm:text-[15px] font-bold text-[#1e2d24] truncate">
                        {d.displayName}
                      </p>
                      {d.consent === 'all' && d.category && (
                        <span className="text-[11px] font-medium text-[#5a6c60]">
                          • {d.category}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#5a6c60] mt-0.5 tabular-nums">
                      {formatThaiDate(d.date)}
                      {d.consent === 'name' && ' • ไม่เปิดเผยยอดเงิน'}
                      {d.consent === 'anon' && ' • ไม่ประสงค์ออกนาม'}
                    </p>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    {d.consent === 'all' && typeof d.amountSatang === 'number' ? (
                      <div className="text-right">
                        <span className="text-sm sm:text-base font-extrabold text-[#8c520d] tabular-nums">
                          {formatSatang(d.amountSatang)}
                        </span>
                        <span className="text-xs font-semibold text-[#5a6c60] ml-1">
                          บาท
                        </span>
                      </div>
                    ) : (
                      <span className="text-xs font-semibold text-[#5a6c60]">
                        ร่วมส่งต่อน้ำใจ
                      </span>
                    )}

                    {d.canOpenCard && (
                      <button
                        type="button"
                        onClick={() => setCardDonor(d)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#e4cc92] bg-[#fffaf0] text-[#7c490c] text-xs font-bold hover:bg-[#fceec9] transition-colors"
                      >
                        <ImageIcon className="w-3.5 h-3.5" />
                        การ์ด
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </main>

      {/* Subtle Footer Bar */}
      <footer className="bg-white border-t border-[#dce5de] shrink-0">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5a6c60]">
          <span>
            ครบ 3 รอบ 36 ปี โรงพยาบาลแม่วาง • เคียงอยู่ คู่คนแม่วาง
            {environment === 'staging' && ' • โหมดทดสอบ (Staging)'}
          </span>
          <button
            type="button"
            onClick={onToggleTeamBar}
            className="inline-flex items-center gap-1 font-semibold text-[#14533c] hover:underline"
          >
            <Shield className="w-3.5 h-3.5" />
            {showTeamBar ? 'ซ่อนโหมดทีมงาน' : 'เข้าสู่โหมดทีมงาน'}
          </button>
        </div>
      </footer>

      {/* Event Details Modal (PR-managed poster OR clean text fallback) */}
      <Modal
        open={eventModalOpen}
        onClose={() => setEventModalOpen(false)}
        title="รายละเอียดงานทอดผ้าป่าสามัคคี 36 ปี โรงพยาบาลแม่วาง"
        subtitle="ครบ 3 รอบ 36 ปี โรงพยาบาลแม่วาง • เคียงอยู่ คู่คนแม่วาง"
        size="md"
      >
        <div className="space-y-4">
          {eventPosterUrl ? (
            <img
              src={eventPosterUrl}
              alt="โปสเตอร์รายละเอียดงานทอดผ้าป่า 36 ปี โรงพยาบาลแม่วาง"
              className="w-full rounded-lg border border-[#dce5de] object-contain max-h-[65dvh] bg-[#f6f8f5]"
            />
          ) : (
            <div className="p-5 rounded-xl bg-[#fffaf0] border border-[#e4cc92] space-y-3 text-sm text-[#1e2d24]">
              <h3 className="text-base font-extrabold text-[#14533c]">
                ขอเชิญร่วมทำบุญทอดผ้าป่าสามัคคี สมทบทุนเสริมโครงสร้างอาคารโรงพยาบาลแม่วาง
              </h3>
              <p className="text-[#5a6c60] leading-relaxed">
                สมทบทุนเสริมโครงสร้างอาคารโรงพยาบาลแม่วาง (เดิม อาคารฉุกเฉิน พระครูบาบุญหลวง)
                เพื่อยกระดับความปลอดภัยและบริการทางการแพทย์ให้แก่ประชาชนอำเภอแม่วางและพื้นที่ใกล้เคียง
              </p>
              <div className="grid sm:grid-cols-2 gap-2.5 pt-1 text-xs">
                <div className="flex items-center gap-2 p-2.5 rounded-lg bg-white border border-[#e4cc92]/60">
                  <Calendar className="w-4 h-4 text-[#8c520d] shrink-0" />
                  <div>
                    <p className="font-bold text-[#1e2d24]">วันงานทอดผ้าป่า</p>
                    <p className="text-[#5a6c60]">7 มีนาคม 2570</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 p-2.5 rounded-lg bg-white border border-[#e4cc92]/60">
                  <MapPin className="w-4 h-4 text-[#8c520d] shrink-0" />
                  <div>
                    <p className="font-bold text-[#1e2d24]">สถานที่</p>
                    <p className="text-[#5a6c60]">โรงพยาบาลแม่วาง จังหวัดเชียงใหม่</p>
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-[#8c520d]">
                หมายเหตุ: ฝ่ายประชาสัมพันธ์สามารถอัปโหลดภาพโปสเตอร์งานจริงได้ที่เมนู "จัดการสื่อและภาพหน้าประชาชน"
              </p>
            </div>
          )}
        </div>
      </Modal>

      {/* Donate / Give Modal (PR-managed poster OR safe fallback — NEVER fabricates bank accounts or QR!) */}
      <Modal
        open={giveModalOpen}
        onClose={() => setGiveModalOpen(false)}
        title="ช่องทางร่วมบริจาค โรงพยาบาลแม่วาง"
        subtitle="สมทบทุนเสริมโครงสร้างอาคารโรงพยาบาลแม่วาง"
        size="md"
      >
        <div className="space-y-4">
          {givePosterUrl ? (
            <img
              src={givePosterUrl}
              alt="ภาพช่องทางร่วมบริจาค โรงพยาบาลแม่วาง"
              className="w-full rounded-lg border border-[#dce5de] object-contain max-h-[65dvh] bg-[#f6f8f5]"
            />
          ) : (
            <div className="p-5 rounded-xl bg-[#fffaf0] border border-[#e4cc92] space-y-3 text-sm text-[#1e2d24]">
              <h3 className="text-base font-extrabold text-[#14533c]">
                ร่วมสมทบทุนโดยตรงกับโรงพยาบาลแม่วาง
              </h3>
              <p className="text-[#5a6c60] leading-relaxed">
                เพื่อความปลอดภัยและป้องกันการแอบอ้างเลขที่บัญชี ระบบจะแสดงเฉพาะภาพช่องทางบริจาคและ QR
                ที่ผ่านการตรวจสอบจากฝ่ายการเงินและอัปโหลดโดยฝ่ายประชาสัมพันธ์ของโรงพยาบาลแม่วางเท่านั้น
              </p>
              <div className="p-3.5 rounded-lg bg-white border border-[#dce5de] text-xs text-[#5a6c60] space-y-1">
                <p className="font-bold text-[#1e2d24]">ช่องทางติดต่อสอบถามโดยตรง:</p>
                <p>• ติดต่อฝ่ายบริหารทั่วไป / งานการเงิน โรงพยาบาลแม่วาง จังหวัดเชียงใหม่</p>
                <p>• ระบบยังไม่แสดงเลขที่บัญชีหรือ QR จนกว่าฝ่ายประชาสัมพันธ์จะอัปโหลดภาพที่รับรองแล้ว</p>
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* Public 1080x1080 Thank-You Card Modal */}
      <ThankYouCardModal
        donor={cardDonor}
        publicMedia={publicMedia}
        environment={environment}
        onClose={() => setCardDonor(null)}
      />
    </div>
  );
}
