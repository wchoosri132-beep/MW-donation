import React, { useMemo, useState } from 'react';
import {
  TrendingUp,
  Plus,
  Edit3,
  Trash2,
  Users,
  CalendarRange,
} from 'lucide-react';
import {
  CAMPAIGN_EVENT_DATE,
  CAMPAIGN_START_DATE,
  DEFAULT_TARGET_SATANG,
  bahtToSatangAllowZero,
  computePlanSeries,
  computePlanTargetAt,
  filterDonationsForPlan,
  formatSatang,
  formatThaiDate,
  isVerifiedCounted,
  pct,
  satangToBaht,
  sumActualUpTo,
  todayBangkok,
} from '../lib/domain';
import {
  deleteDirectorPlan,
  saveDirectorPlan,
  savePlanAssignmentsBatch,
  type StaffActor,
} from '../lib/firestoreRepo';
import { Modal } from './Modal';
import type { Donation, Plan, PlanAssignment, PlanMilestone } from '../types';

interface PlanningPanelProps {
  actor: StaffActor;
  donations: Donation[];
  plans: Plan[];
  assignments: PlanAssignment[];
  targetSatang: number;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export function PlanningPanel({
  actor,
  donations,
  plans,
  assignments,
  targetSatang,
  onRefresh,
  onToast,
}: PlanningPanelProps) {
  const [selectedPlanId, setSelectedPlanId] = useState<string>('main');
  const [monthly, setMonthly] = useState<boolean>(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  // Plan editor modal
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editPlanId, setEditPlanId] = useState<string | undefined>(undefined);
  const [editDimension, setEditDimension] = useState<'main' | 'fund' | 'donor'>('main');
  const [editName, setEditName] = useState('');
  const [editStart, setEditStart] = useState(CAMPAIGN_START_DATE);
  const [editEnd, setEditEnd] = useState(CAMPAIGN_EVENT_DATE);
  const [editGoalBaht, setEditGoalBaht] = useState('10000000');
  const [editNote, setEditNote] = useState('');
  const [editMilestones, setEditMilestones] = useState<Array<{ date: string; baht: string }>>([]);
  const [busy, setBusy] = useState(false);

  // Assignment modal
  const [assignDimension, setAssignDimension] = useState<'fund' | 'donor' | null>(null);
  const [assignDraft, setAssignDraft] = useState<Record<string, string>>({});

  const today = todayBangkok();

  const mainPlan: Plan = useMemo(() => {
    const found = plans.find((p) => p.dimension === 'main' || p.id === 'main');
    if (found) return found;
    return {
      id: 'main',
      dimension: 'main',
      name: 'ภาพรวมโครงการ',
      start: CAMPAIGN_START_DATE,
      end: CAMPAIGN_EVENT_DATE,
      goalSatang: targetSatang || DEFAULT_TARGET_SATANG,
      milestones: [],
      note: 'แผนระดมทุนหลัก โรงพยาบาลแม่วาง',
      updatedByUid: '',
      updatedAt: '',
    };
  }, [plans, targetSatang]);

  const fundPlans = useMemo(() => plans.filter((p) => p.dimension === 'fund'), [plans]);
  const donorPlans = useMemo(() => plans.filter((p) => p.dimension === 'donor'), [plans]);

  const activePlan = useMemo(() => {
    if (selectedPlanId === 'main') return mainPlan;
    return plans.find((p) => p.id === selectedPlanId) || mainPlan;
  }, [selectedPlanId, plans, mainPlan]);

  const activeDonations = useMemo(
    () => filterDonationsForPlan(donations, activePlan, assignments),
    [donations, activePlan, assignments]
  );

  const series = useMemo(
    () => computePlanSeries(activePlan, activeDonations, today, monthly),
    [activePlan, activeDonations, today, monthly]
  );

  const actualToToday = useMemo(
    () => sumActualUpTo(activeDonations, today),
    [activeDonations, today]
  );
  const targetToToday = useMemo(
    () => computePlanTargetAt(activePlan, today > activePlan.end ? activePlan.end : today),
    [activePlan, today]
  );
  const gapSatang = actualToToday - targetToToday;

  const openEditor = (dimension: 'main' | 'fund' | 'donor', existing?: Plan) => {
    setEditDimension(dimension);
    setEditPlanId(existing?.id);
    setEditName(existing?.name || (dimension === 'main' ? 'ภาพรวมโครงการ' : ''));
    setEditStart(existing?.start || CAMPAIGN_START_DATE);
    setEditEnd(existing?.end || CAMPAIGN_EVENT_DATE);
    setEditGoalBaht(String(satangToBaht(existing?.goalSatang || (dimension === 'main' ? targetSatang : 100_000_000))));
    setEditNote(existing?.note || '');
    setEditMilestones(
      (existing?.milestones || []).map((m) => ({
        date: m.date,
        baht: String(satangToBaht(m.cumulativeGoalSatang)),
      }))
    );
    setEditModalOpen(true);
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const parsedMilestones: PlanMilestone[] = editMilestones
        .filter((m) => m.date.trim())
        .map((m) => ({
          date: m.date.trim(),
          cumulativeGoalSatang: bahtToSatangAllowZero(m.baht),
        }));

      const saved = await saveDirectorPlan({
        actor,
        id: editPlanId,
        dimension: editDimension,
        name: editName,
        start: editStart,
        end: editEnd,
        goalBaht: editGoalBaht,
        milestones: parsedMilestones,
        note: editNote,
        existingPlans: plans,
      });
      setEditModalOpen(false);
      setSelectedPlanId(saved.id);
      await onRefresh();
      onToast('success', `บันทึกแผน "${saved.name}" เรียบร้อยแล้ว`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถบันทึกแผนได้');
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePlan = async (plan: Plan) => {
    setBusy(true);
    try {
      await deleteDirectorPlan({ actor, planId: plan.id, assignments });
      if (selectedPlanId === plan.id) setSelectedPlanId('main');
      await onRefresh();
      onToast('info', `ลบกลุ่ม "${plan.name}" แล้ว (คงยอดบริจาคจริงครบถ้วน)`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถลบกลุ่มได้');
    } finally {
      setBusy(false);
    }
  };

  const openAssignModal = (dimension: 'fund' | 'donor') => {
    const verified = donations.filter(isVerifiedCounted);
    const map: Record<string, string> = {};
    for (const d of verified) {
      const found = assignments.find(
        (a) => a.donationId === d.id && a.dimension === dimension
      );
      map[d.id] = found?.planId || '';
    }
    setAssignDraft(map);
    setAssignDimension(dimension);
  };

  const handleSaveAssignments = async () => {
    if (!assignDimension) return;
    setBusy(true);
    try {
      await savePlanAssignmentsBatch({
        actor,
        dimension: assignDimension,
        mapping: assignDraft,
      });
      setAssignDimension(null);
      await onRefresh();
      onToast('success', 'บันทึกการจัดกลุ่มรายการยืนยันแล้วเรียบร้อย');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถบันทึกการจัดกลุ่มได้');
    } finally {
      setBusy(false);
    }
  };

  // SVG Chart Geometry (preserving planning.js dashed gold target vs solid green actual)
  const W = 760;
  const H = 260;
  const pad = { top: 20, right: 24, bottom: 38, left: 74 };
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;

  const maxY = Math.max(
    1,
    activePlan.goalSatang,
    ...series.map((p) => Math.max(p.targetSatang, p.actualSatang ?? 0))
  );

  const xAt = (idx: number) =>
    series.length <= 1 ? pad.left : pad.left + (idx / (series.length - 1)) * innerW;
  const yAt = (val: number) => pad.top + innerH - (val / maxY) * innerH;

  const targetPath = series
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(pt.targetSatang).toFixed(1)}`)
    .join(' ');

  const actualPoints = series
    .map((pt, i) => ({ pt, i }))
    .filter((x) => x.pt.actualSatang !== null);

  const actualPath = actualPoints
    .map(
      ({ pt, i }, idx) =>
        `${idx === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(pt.actualSatang || 0).toFixed(1)}`
    )
    .join(' ');

  const hovered = hoverIdx !== null ? series[hoverIdx] : null;
  const verifiedDonations = useMemo(() => donations.filter(isVerifiedCounted), [donations]);

  const renderDimensionGroup = (
    title: string,
    dimension: 'fund' | 'donor',
    items: Plan[]
  ) => (
    <div className="bg-white rounded-xl border border-[#dce5de] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-bold text-[#14533c]">{title}</h4>
          <p className="text-[11px] text-[#5a6c60]">
            แต่ละรายการยืนยันจัดเข้าได้ไม่เกิน 1 กลุ่มในมิตินี้ (แยกอิสระ ไม่บวกรวมข้ามมิติ)
          </p>
        </div>
        <div className="flex gap-1.5">
          {items.length > 0 && (
            <button
              type="button"
              onClick={() => openAssignModal(dimension)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#cfdcd3] text-xs font-semibold hover:bg-[#f6f8f5]"
            >
              <Users className="w-3.5 h-3.5" />
              จัดกลุ่มรายการ
            </button>
          )}
          <button
            type="button"
            onClick={() => openEditor(dimension)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#14533c] text-white text-xs font-bold hover:bg-[#0e3d2b]"
          >
            <Plus className="w-3.5 h-3.5" />
            เพิ่มกลุ่ม
          </button>
        </div>
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-[#5a6c60] py-2">ยังไม่มีกลุ่มในมิตินี้</p>
      ) : (
        <div className="grid sm:grid-cols-2 gap-2.5">
          {items.map((pl) => {
            const dList = filterDonationsForPlan(donations, pl, assignments);
            const sum = sumActualUpTo(dList, today);
            const ratio = pct(sum, pl.goalSatang);
            const isSelected = selectedPlanId === pl.id;
            return (
              <div
                key={pl.id}
                onClick={() => setSelectedPlanId(pl.id)}
                className={`p-3 rounded-lg border cursor-pointer transition-colors ${
                  isSelected
                    ? 'border-[#14533c] bg-[#e9f3ee]/60'
                    : 'border-[#dce5de] hover:bg-[#fbfcfb]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#1e2d24] truncate">{pl.name}</p>
                    <p className="text-[11px] text-[#5a6c60] tabular-nums">
                      จริง {formatSatang(sum)} / เป้า {formatSatang(pl.goalSatang)} บาท ({ratio.toFixed(0)}%)
                    </p>
                  </div>
                  <div
                    className="flex items-center gap-1 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => openEditor(dimension, pl)}
                      className="p-1 rounded hover:bg-white text-[#14533c]"
                      aria-label="แก้ไขกลุ่ม"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeletePlan(pl)}
                      className="p-1 rounded hover:bg-white text-[#b42318]"
                      aria-label="ลบกลุ่ม"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="h-1.5 w-full rounded-full bg-[#dce5de] mt-2 overflow-hidden">
                  <div
                    className="h-full bg-[#14533c] rounded-full"
                    style={{ width: `${ratio}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Main Plan Chart Card */}
      <section className="bg-white rounded-xl border border-[#dce5de] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-[#14533c]" />
              <h3 className="text-base font-bold text-[#14533c]">
                แผนระดมทุนเทียบยอดจริง: {activePlan.name}
              </h3>
            </div>
            <p className="text-xs text-[#5a6c60] mt-0.5">
              ช่วงแผน {formatThaiDate(activePlan.start)} – {formatThaiDate(activePlan.end)} ·
              เป้าปลายทาง {formatSatang(activePlan.goalSatang)} บาท
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedPlanId !== 'main' && (
              <button
                type="button"
                onClick={() => setSelectedPlanId('main')}
                className="px-3 py-1.5 rounded-lg border border-[#cfdcd3] text-xs font-semibold hover:bg-[#f6f8f5]"
              >
                กลับดูภาพรวมโครงการ
              </button>
            )}
            <div className="inline-flex rounded-lg border border-[#cfdcd3] overflow-hidden text-xs font-bold">
              <button
                type="button"
                onClick={() => setMonthly(true)}
                className={`px-3 py-1.5 ${
                  monthly ? 'bg-[#14533c] text-white' : 'bg-white text-[#1e2d24]'
                }`}
              >
                รายเดือน
              </button>
              <button
                type="button"
                onClick={() => setMonthly(false)}
                className={`px-3 py-1.5 ${
                  !monthly ? 'bg-[#14533c] text-white' : 'bg-white text-[#1e2d24]'
                }`}
              >
                รายวัน
              </button>
            </div>
            <button
              type="button"
              onClick={() => openEditor(activePlan.dimension, activePlan)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#14533c] text-[#14533c] text-xs font-bold hover:bg-[#e9f3ee]"
            >
              <CalendarRange className="w-3.5 h-3.5" />
              แก้ไขแผน
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-[#f6f8f5] border border-[#dce5de]">
            <p className="text-[#5a6c60]">ยอดยืนยันสะสมถึงวันนี้</p>
            <p className="text-lg font-extrabold text-[#14533c] tabular-nums mt-0.5">
              {formatSatang(actualToToday)}
            </p>
          </div>
          <div className="p-3 rounded-lg bg-[#fffaf0] border border-[#e4cc92]">
            <p className="text-[#7c490c]">เป้าสะสมตามแผนวันนี้</p>
            <p className="text-lg font-extrabold text-[#8c520d] tabular-nums mt-0.5">
              {formatSatang(targetToToday)}
            </p>
          </div>
          <div className="p-3 rounded-lg bg-white border border-[#dce5de]">
            <p className="text-[#5a6c60]">ส่วนต่างจากแผน</p>
            <p
              className={`text-lg font-extrabold tabular-nums mt-0.5 ${
                gapSatang >= 0 ? 'text-[#14533c]' : 'text-[#b42318]'
              }`}
            >
              {gapSatang >= 0 ? '+' : ''}
              {formatSatang(gapSatang)}
            </p>
          </div>
          <div className="p-3 rounded-lg bg-white border border-[#dce5de]">
            <p className="text-[#5a6c60]">ความก้าวหน้าปลายทาง</p>
            <p className="text-lg font-extrabold text-[#1e2d24] tabular-nums mt-0.5">
              {pct(actualToToday, activePlan.goalSatang).toFixed(1)}%
            </p>
          </div>
        </div>

        {/* SVG Cumulative Chart */}
        <div className="relative overflow-x-auto">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full min-w-[540px] h-auto select-none"
            role="img"
            aria-label="กราฟแผนระดมทุนสะสมเทียบยอดจริง"
          >
            {[0, 0.25, 0.5, 0.75, 1].map((f) => {
              const y = pad.top + innerH - f * innerH;
              return (
                <g key={f}>
                  <line
                    x1={pad.left}
                    y1={y}
                    x2={W - pad.right}
                    y2={y}
                    stroke="#e5ece7"
                    strokeWidth={1}
                  />
                  <text
                    x={pad.left - 8}
                    y={y + 4}
                    textAnchor="end"
                    fontSize={10}
                    fill="#5a6c60"
                  >
                    {formatSatang(Math.round(maxY * f))}
                  </text>
                </g>
              );
            })}

            {/* Dashed Gold Cumulative Target Curve */}
            {targetPath && (
              <path
                d={targetPath}
                fill="none"
                stroke="#c98a1d"
                strokeWidth={2.5}
                strokeDasharray="6 4"
              />
            )}

            {/* Solid Green Actual Verified Curve (never plots future zeros!) */}
            {actualPath && (
              <path
                d={actualPath}
                fill="none"
                stroke="#14533c"
                strokeWidth={3}
              />
            )}

            {/* Points & Interactive Hit Targets */}
            {series.map((pt, i) => {
              const cx = xAt(i);
              const showLabel =
                series.length <= 10 ||
                i === 0 ||
                i === series.length - 1 ||
                i % Math.ceil(series.length / 8) === 0;
              return (
                <g
                  key={pt.periodEnd}
                  onMouseEnter={() => setHoverIdx(i)}
                  onMouseLeave={() => setHoverIdx(null)}
                >
                  <rect
                    x={cx - 10}
                    y={pad.top}
                    width={20}
                    height={innerH}
                    fill="transparent"
                  />
                  {series.length <= 16 && (
                    <circle cx={cx} cy={yAt(pt.targetSatang)} r={3} fill="#c98a1d" />
                  )}
                  {pt.actualSatang !== null && series.length <= 16 && (
                    <circle cx={cx} cy={yAt(pt.actualSatang)} r={3.8} fill="#14533c" />
                  )}
                  {showLabel && (
                    <text
                      x={cx}
                      y={H - 12}
                      textAnchor="middle"
                      fontSize={10}
                      fill="#5a6c60"
                    >
                      {formatThaiDate(pt.periodEnd)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#5a6c60] pt-1">
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-5 h-0.5 border-t-2 border-dashed border-[#c98a1d]" />
                เส้นเป้าหมายสะสม (บาท)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-5 h-0.5 bg-[#14533c]" />
                ยอดยืนยันจริงสะสม (ไม่พล็อต 0 ในอนาคต)
              </span>
            </div>
            {hovered && (
              <span className="font-semibold text-[#1e2d24] tabular-nums">
                {formatThaiDate(hovered.periodEnd)} · เป้า {formatSatang(hovered.targetSatang)} บาท ·
                จริง{' '}
                {hovered.actualSatang === null
                  ? 'ยังไม่ถึงกำหนด'
                  : `${formatSatang(hovered.actualSatang)} บาท`}
              </span>
            )}
          </div>
        </div>

        {/* Drill-Down Period Table (Monthly or Compact Tail for Daily) */}
        <div className="overflow-x-auto mw-scroll max-h-56 border border-[#edf2ee] rounded-lg">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#f6f8f5] text-[#5a6c60] sticky top-0">
              <tr>
                <th className="px-3 py-2">สิ้นงวด</th>
                <th className="px-3 py-2 text-right">เป้าสะสม (บาท)</th>
                <th className="px-3 py-2 text-right">ยอดจริงสะสม (บาท)</th>
                <th className="px-3 py-2 text-right">ส่วนต่าง</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf2ee] tabular-nums">
              {series.slice(0, 60).map((pt) => {
                const diff =
                  pt.actualSatang === null ? null : pt.actualSatang - pt.targetSatang;
                return (
                  <tr key={pt.periodEnd}>
                    <td className="px-3 py-1.5 font-medium text-[#1e2d24]">
                      {formatThaiDate(pt.periodEnd)}
                    </td>
                    <td className="px-3 py-1.5 text-right text-[#8c520d]">
                      {formatSatang(pt.targetSatang)}
                    </td>
                    <td className="px-3 py-1.5 text-right font-bold text-[#14533c]">
                      {pt.actualSatang === null ? '–' : formatSatang(pt.actualSatang)}
                    </td>
                    <td
                      className={`px-3 py-1.5 text-right font-semibold ${
                        diff === null
                          ? 'text-[#5a6c60]'
                          : diff >= 0
                          ? 'text-[#14533c]'
                          : 'text-[#b42318]'
                      }`}
                    >
                      {diff === null ? '–' : `${diff >= 0 ? '+' : ''}${formatSatang(diff)}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Two Independent Planning Dimensions */}
      <div className="grid lg:grid-cols-2 gap-4">
        {renderDimensionGroup('มิติที่ 1: กองผ้าป่า (Fund)', 'fund', fundPlans)}
        {renderDimensionGroup('มิติที่ 2: กลุ่มผู้บริจาค (Donor)', 'donor', donorPlans)}
      </div>

      {/* Plan Editor Modal */}
      <Modal
        open={editModalOpen}
        onClose={() => setEditModalOpen(false)}
        title={editPlanId ? 'แก้ไขแผน / กลุ่มเป้าหมาย' : 'สร้างกลุ่มแผนใหม่'}
        size="md"
      >
        <form onSubmit={handleSavePlan} className="space-y-3.5">
          {editDimension !== 'main' && (
            <div>
              <label className="block text-xs font-semibold mb-1">ชื่อกลุ่ม *</label>
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                required
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
              />
            </div>
          )}
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">วันเริ่มแผน *</label>
              <input
                type="date"
                value={editStart}
                onChange={(e) => setEditStart(e.target.value)}
                required
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">วันสิ้นสุดแผน *</label>
              <input
                type="date"
                value={editEnd}
                onChange={(e) => setEditEnd(e.target.value)}
                required
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">เป้าปลายทาง (บาท) *</label>
              <input
                type="number"
                step="0.01"
                min="1"
                value={editGoalBaht}
                onChange={(e) => setEditGoalBaht(e.target.value)}
                required
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm tabular-nums"
              />
            </div>
          </div>

          {/* Milestones */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-[#1e2d24]">
                จุดเป้าสะสมระหว่างทาง (ไม่ลดลงและอยู่ก่อนวันสิ้นสุด)
              </label>
              <button
                type="button"
                onClick={() => setEditMilestones((prev) => [...prev, { date: '', baht: '' }])}
                className="text-xs font-bold text-[#14533c] hover:underline"
              >
                + เพิ่มจุดเป้า
              </button>
            </div>
            {editMilestones.map((m, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <input
                  type="date"
                  value={m.date}
                  onChange={(e) =>
                    setEditMilestones((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, date: e.target.value } : x))
                    )
                  }
                  className="col-span-5 rounded-lg border border-[#cfdcd3] px-2.5 py-1.5 text-xs"
                />
                <input
                  type="number"
                  step="0.01"
                  placeholder="เป้าสะสม (บาท)"
                  value={m.baht}
                  onChange={(e) =>
                    setEditMilestones((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, baht: e.target.value } : x))
                    )
                  }
                  className="col-span-5 rounded-lg border border-[#cfdcd3] px-2.5 py-1.5 text-xs tabular-nums"
                />
                <button
                  type="button"
                  onClick={() =>
                    setEditMilestones((prev) => prev.filter((_, i) => i !== idx))
                  }
                  className="col-span-2 text-xs text-[#b42318] font-semibold"
                >
                  ลบ
                </button>
              </div>
            ))}
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">หมายเหตุ / ผู้ประสานงาน</label>
            <input
              type="text"
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-bold"
            >
              {busy ? 'กำลังบันทึก...' : 'บันทึกแผน'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Assign Verified Donations to Dimension Modal */}
      <Modal
        open={Boolean(assignDimension)}
        onClose={() => setAssignDimension(null)}
        title={
          assignDimension === 'fund'
            ? 'จัดกลุ่มรายการยืนยันเข้า "กองผ้าป่า"'
            : 'จัดกลุ่มรายการยืนยันเข้า "กลุ่มผู้บริจาค"'
        }
        subtitle="แต่ละรายการยืนยันเลือกได้สูงสุด 1 กลุ่มในมิตินี้"
        size="lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setAssignDimension(null)}
              className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleSaveAssignments}
              className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-bold"
            >
              {busy ? 'กำลังบันทึก...' : 'บันทึกการจัดกลุ่ม'}
            </button>
          </>
        }
      >
        <div className="space-y-2 max-h-[55dvh] overflow-y-auto mw-scroll">
          {verifiedDonations.map((d) => (
            <div
              key={d.id}
              className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-[#edf2ee] text-xs"
            >
              <div className="min-w-0 flex-1">
                <p className="font-bold text-[#1e2d24] truncate">
                  {d.id} · {d.name}
                </p>
                <p className="text-[#5a6c60] tabular-nums">
                  {formatThaiDate(d.date)} · {formatSatang(d.amountSatang)} บาท
                </p>
              </div>
              <select
                value={assignDraft[d.id] || ''}
                onChange={(e) =>
                  setAssignDraft((prev) => ({ ...prev, [d.id]: e.target.value }))
                }
                className="rounded-lg border border-[#cfdcd3] px-2.5 py-1.5 text-xs bg-white min-w-[200px]"
              >
                <option value="">-- ยังไม่จัดกลุ่ม --</option>
                {(assignDimension === 'fund' ? fundPlans : donorPlans).map((pl) => (
                  <option key={pl.id} value={pl.id}>
                    {pl.name}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}
