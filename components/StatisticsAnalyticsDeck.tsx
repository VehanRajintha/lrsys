'use client';

import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  BarChart3,
  TrendingUp,
  TrendingDown,
  Calendar,
  CalendarDays,
  FileText,
  Activity,
  FileSpreadsheet,
  ArrowRight,
  Download,
  RefreshCw,
  X,
  LayoutGrid,
  Zap,
  LineChart as LineChartIcon,
  Layers,
  Sparkles,
  ArrowUpRight,
  ArrowDownRight,
  Gauge,
  PieChart as PieChartIcon,
  Package,
  Flag,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { CusDecRecord, Stats } from '@/lib/types';
import { getWeekBucketInfo, TallyWatchlistRow } from '@/lib/statisticsAnalytics';
import { cn } from '@/lib/utils';
import { CalendarPicker } from '@/components/ui/calendar-picker';
import { DonutRingGauge } from '@/components/DonutRingGauge';

interface StatisticsAnalyticsDeckProps {
  records: CusDecRecord[];
  stats?: Stats;
  onNavigateToDeclarations?: () => void;
}

type DatePreset = 'today' | '7d' | '14d' | '30d' | 'month' | 'all';
type DateBasis = 'created' | 'customs';
type TrajectoryViewMode = 'cumulative' | 'velocity';

/**
 * Standardizes dates from ISO timestamps or DD/MM/YYYY into YYYY-MM-DD
 */
function parseRecordDate(record: CusDecRecord, basis: DateBasis): string | null {
  if (basis === 'created') {
    if (record.createdAt) {
      try {
        const d = new Date(record.createdAt);
        if (!isNaN(d.getTime())) {
          return d.toISOString().slice(0, 10);
        }
      } catch {}
    }
    return null;
  }

  const raw = record.customsDate;
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;

  const parts = raw.split(/[\/\-\.]/);
  if (parts.length === 3 && parts[2].length === 4) {
    const day = parts[0].padStart(2, '0');
    const month = parts[1].padStart(2, '0');
    const year = parts[2];
    return `${year}-${month}-${day}`;
  }

  try {
    const d = new Date(raw);
    if (!isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  } catch {}

  return null;
}

function formatDateDisplay(isoDateStr: string): string {
  try {
    const [y, m, d] = isoDateStr.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    return date.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return isoDateStr;
  }
}

function formatDayLabel(isoDateStr: string): string {
  if (!isoDateStr || !/^\d{4}-\d{2}-\d{2}$/.test(isoDateStr)) {
    return isoDateStr || '—';
  }
  try {
    const [y, m, d] = isoDateStr.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    if (isNaN(date.getTime())) return isoDateStr;
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return isoDateStr.slice(5);
  }
}

/**
 * Smart axis date formatter:
 * Displays 'MMM D' on month transitions or the initial point (e.g. 'Nov 4'),
 * and a clean compact day number 'D' (e.g. '12') within the same month to prevent horizontal text collision.
 */
function formatSmartAxisDate(
  isoDateStr: string,
  index: number,
  allDates: string[]
): { monthPart?: string; dayPart: string } {
  if (!isoDateStr || !/^\d{4}-\d{2}-\d{2}$/.test(isoDateStr)) {
    return { dayPart: isoDateStr || '—' };
  }
  try {
    const [y, m, d] = isoDateStr.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    if (isNaN(date.getTime())) return { dayPart: isoDateStr };

    const dayNum = String(d);
    const monthShort = date.toLocaleDateString('en-US', { month: 'short' });

    let isMonthChange = index === 0;
    if (index > 0 && allDates[index - 1] && /^\d{4}-\d{2}-\d{2}$/.test(allDates[index - 1])) {
      const prevM = Number(allDates[index - 1].split('-')[1]);
      if (prevM !== m) {
        isMonthChange = true;
      }
    }

    if (isMonthChange) {
      return { monthPart: monthShort, dayPart: dayNum };
    }
    return { dayPart: dayNum };
  } catch {
    return { dayPart: isoDateStr.slice(8) || isoDateStr };
  }
}

function formatMonthLabel(yearMonthStr: string): string {
  try {
    const [y, m] = yearMonthStr.split('-').map(Number);
    const date = new Date(y, m - 1, 1);
    return date.toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });
  } catch {
    return yearMonthStr;
  }
}

function getCommodityCategory(desc?: string): string {
  if (!desc) return 'General Cargo';
  const u = desc.toUpperCase();
  if (u.includes('TYRE') || u.includes('VEHICLE') || u.includes('AUTOMOTIVE')) return 'Automotive & Tyres';
  if (u.includes('MACHINERY') || u.includes('SOLAR') || u.includes('CIRCUIT') || u.includes('PCBA')) return 'Machinery & Tech';
  if (u.includes('PHARMACEUTICAL') || u.includes('RESIN') || u.includes('CITRIC') || u.includes('CHEMICAL')) return 'Chemicals & Pharma';
  if (u.includes('COTTON') || u.includes('FABRIC') || u.includes('TEXTILE')) return 'Textiles & Apparel';
  if (u.includes('TILE') || u.includes('CERAMIC') || u.includes('FASTENER') || u.includes('STEEL')) return 'Construction Materials';
  return 'General Cargo';
}

function StatisticsAnalyticsSkeleton() {
  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* 1. Hero Banner Skeleton */}
      <div className="relative overflow-hidden rounded-3xl bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] border border-slate-200/90 dark:border-cyan-500/20 p-6 sm:p-8 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="space-y-2.5 max-w-2xl">
            <div className="flex items-center gap-2">
              <Skeleton className="w-8 h-8 rounded-xl" />
              <Skeleton className="h-8 w-72 rounded-lg" />
            </div>
            <Skeleton className="h-4 w-96 rounded" />
            <Skeleton className="h-3.5 w-80 rounded" />
          </div>
          <Skeleton className="h-10 w-32 rounded-xl" />
        </div>
      </div>

      {/* 2. Timeframe Filter Bar Skeleton */}
      <Card className="rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] p-4 sm:p-5 shadow-sm">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Skeleton className="h-4 w-20 rounded" />
            <div className="flex gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-slate-800/80">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-7 w-20 rounded-xl" />
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Skeleton className="h-8 w-44 rounded-xl" />
            <Skeleton className="h-9 w-36 rounded-xl" />
            <Skeleton className="h-9 w-36 rounded-xl" />
          </div>
        </div>
      </Card>

      {/* 3. Top 5 Metric Cards Skeleton */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Card key={i} className="rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] p-5 shadow-sm flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <Skeleton className="h-3 w-28 rounded" />
              <Skeleton className="w-8 h-8 rounded-xl" />
            </div>
            <div className="mt-4 space-y-2">
              <Skeleton className="h-9 w-24 rounded-lg" />
              <Skeleton className="h-4 w-20 rounded-full" />
              <Skeleton className="h-3 w-36 rounded" />
            </div>
          </Card>
        ))}
        {/* Card 5 Skeleton: Circular Progress Ring Skeleton */}
        <Card className="rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] p-5 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <Skeleton className="h-3 w-28 rounded" />
            <Skeleton className="w-8 h-8 rounded-xl" />
          </div>
          <div className="mt-3 flex items-center justify-between gap-3">
            <div className="space-y-2">
              <Skeleton className="h-5 w-20 rounded-full" />
              <Skeleton className="h-3.5 w-28 rounded" />
              <Skeleton className="h-3 w-32 rounded" />
            </div>
            <div className="w-[86px] h-[86px] rounded-full border-[7px] border-cyan-500/25 dark:border-cyan-500/30 flex items-center justify-center animate-pulse shrink-0">
              <Skeleton className="w-10 h-6 rounded" />
            </div>
          </div>
        </Card>
      </div>

      {/* 4. Chart 1 Skeleton */}
      <Card className="rounded-3xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] p-6 shadow-sm space-y-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
          <div className="space-y-1.5">
            <Skeleton className="h-6 w-80 rounded-lg" />
            <Skeleton className="h-3.5 w-96 rounded" />
          </div>
          <Skeleton className="h-8 w-48 rounded-xl" />
        </div>
        <div className="h-72 w-full flex items-end gap-3 pt-6 px-4">
          {Array.from({ length: 18 }).map((_, i) => (
            <div key={i} className="flex-1 flex flex-col items-center gap-2">
              <Skeleton
                className="w-full rounded-t-md"
                style={{ height: `${20 + Math.sin(i * 0.5) * 40 + (i % 5) * 10}%` }}
              />
              <Skeleton className="h-2 w-6 rounded" />
            </div>
          ))}
        </div>
      </Card>

      {/* 5. Two-column Analytics Grid Skeleton */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2 rounded-3xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <Skeleton className="h-5 w-52 rounded" />
            <Skeleton className="h-6 w-32 rounded-xl" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
            <div className="flex items-center justify-center py-6">
              <div className="w-44 h-44 rounded-full border-[18px] border-slate-200/80 dark:border-slate-800/80 animate-pulse flex items-center justify-center">
                <Skeleton className="w-16 h-8 rounded" />
              </div>
            </div>
            <div className="space-y-3.5 py-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="space-y-1.5">
                  <div className="flex justify-between">
                    <Skeleton className="h-3.5 w-28 rounded" />
                    <Skeleton className="h-3.5 w-16 rounded" />
                  </div>
                  <Skeleton className="h-1.5 w-full rounded-full" />
                </div>
              ))}
            </div>
          </div>
        </Card>

        {/* Velocity Telemetry Skeleton */}
        <Card className="rounded-3xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] p-6 shadow-sm space-y-4">
          <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100 dark:border-slate-800">
            <Skeleton className="w-8 h-8 rounded-xl" />
            <div className="space-y-1">
              <Skeleton className="h-4 w-32 rounded" />
              <Skeleton className="h-3 w-40 rounded" />
            </div>
          </div>
          <div className="space-y-3 pt-2">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="p-3.5 rounded-2xl border border-slate-200/70 dark:border-slate-800/70 space-y-2">
                <Skeleton className="h-3 w-28 rounded" />
                <Skeleton className="h-7 w-20 rounded" />
                <Skeleton className="h-2.5 w-48 rounded" />
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}

export function StatisticsAnalyticsDeck({
  records,
  stats,
  onNavigateToDeclarations,
}: StatisticsAnalyticsDeckProps) {
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsLoading(false);
    }, 450);
    return () => clearTimeout(timer);
  }, []);
  // Date Basis & Preset State (Default: Ingestion / System Upload Date)
  const [dateBasis, setDateBasis] = useState<DateBasis>('created');
  const [activePreset, setActivePreset] = useState<DatePreset>('all');
  const [trajectoryMode, setTrajectoryMode] = useState<TrajectoryViewMode>('velocity');
  const [showTallyOverlay, setShowTallyOverlay] = useState(true);
  const tallyOverlayVisible = Boolean(showTallyOverlay);
  const [pieMode, setPieMode] = useState<'commodity' | 'fidelity'>('commodity');
  const [hoveredPieLabel, setHoveredPieLabel] = useState<string | null>(null);
  const [isExportingExcel, setIsExportingExcel] = useState(false);

  // Dynamic Cursor-Following Tooltip Tracking
  const lineChartContainerRef = useRef<HTMLDivElement>(null);
  const barChartContainerRef = useRef<HTMLDivElement>(null);
  const weeklyChartContainerRef = useRef<HTMLDivElement>(null);
  const monthlyChartContainerRef = useRef<HTMLDivElement>(null);
  const [lineTooltipPos, setLineTooltipPos] = useState<{ x: number; y: number } | null>(null);
  const [barTooltipPos, setBarTooltipPos] = useState<{ x: number; y: number } | null>(null);
  const [weeklyTooltipPos, setWeeklyTooltipPos] = useState<{ x: number; y: number } | null>(null);
  const [monthlyTooltipPos, setMonthlyTooltipPos] = useState<{ x: number; y: number } | null>(null);

  // Compute cursor-following floating coordinates inside chart containers
  const getDynamicTooltipStyle = (
    pos: { x: number; y: number } | null,
    containerRef: React.RefObject<HTMLDivElement | null>
  ): React.CSSProperties => {
    if (!pos) return { display: 'none' };

    const containerWidth = containerRef.current?.clientWidth || 700;
    const containerHeight = containerRef.current?.clientHeight || 270;
    const tooltipWidth = 250;
    const tooltipHeight = 115;

    // Horizontal placement:
    // Place to the right of cursor by default (+18px offset so point is visible)
    let left = pos.x + 18;
    // If it would overflow right boundary, flip to the left of the cursor (-18px)
    if (left + tooltipWidth > containerWidth - 12) {
      left = pos.x - tooltipWidth - 18;
    }
    // Prevent clipping off left edge
    left = Math.max(10, Math.min(left, containerWidth - tooltipWidth - 10));

    // Vertical placement:
    // Place above cursor by default (-18px offset so point is visible)
    let top = pos.y - tooltipHeight - 18;
    // If too close to the top, flip below cursor (+20px)
    if (top < 10) {
      top = pos.y + 20;
    }
    // Prevent clipping off bottom edge
    top = Math.max(8, Math.min(top, containerHeight - tooltipHeight - 8));

    return {
      position: 'absolute',
      left: `${left}px`,
      top: `${top}px`,
      pointerEvents: 'none',
      zIndex: 50,
      transition: 'left 60ms cubic-bezier(0,0,0.2,1), top 60ms cubic-bezier(0,0,0.2,1)',
    };
  };

  // Hover states for interactive tooltips
  const [hoveredBarData, setHoveredBarData] = useState<{
    date: string;
    total: number;
    cumulative: number;
    dayDelta: number;
    avgConfidence: number;
  } | null>(null);

  const [hoveredLinePoint, setHoveredLinePoint] = useState<{
    date: string;
    total: number;
    cumulative: number;
    flagged: number;
    flaggedCumulative: number;
    bothMatched: number;
    consigneeOnly: number;
    rate: number;
  } | null>(null);

  const [hoveredWeekData, setHoveredWeekData] = useState<{
    weekKey: string;
    weekLabel: string;
    shortLabel: string;
    startDate: string;
    endDate: string;
    total: number;
    flagged: number;
    activeDays: number;
    avgPerActiveDay: number;
    weekDelta: number;
    weekDeltaPct: number;
    avgConfidence: number;
  } | null>(null);

  const [hoveredMonthData, setHoveredMonthData] = useState<{
    monthKey: string;
    label: string;
    count: number;
    flagged: number;
    flaggedRatePct: number;
    sharePct: number;
    deltaDocs: number;
    deltaPct: number;
    isPositive: boolean;
    avgConfidence: number;
    isBaseline: boolean;
  } | null>(null);

  // Compute absolute min & max dates across all records to seed controls
  const recordDates = useMemo(() => {
    const set = new Set<string>();
    records.forEach((r) => {
      const d = parseRecordDate(r, dateBasis);
      if (d) set.add(d);
    });
    const arr = Array.from(set).sort();
    return arr;
  }, [records, dateBasis]);

  const minRecordDate = recordDates[0] || '2026-09-01';
  const maxRecordDate = recordDates[recordDates.length - 1] || '2026-11-30';

  // Custom start and end dates
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [customEndDate, setCustomEndDate] = useState<string>('');

  // Smooth sliding pill indicator for Timeframe presets
  const [timeframePillStyle, setTimeframePillStyle] = useState<{ left: number; width: number } | null>(null);
  const presetRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    const el = presetRefs.current[activePreset];
    if (el) {
      setTimeframePillStyle({
        left: el.offsetLeft,
        width: el.offsetWidth,
      });
    }
  }, [activePreset]);

  useEffect(() => {
    const handleResize = () => {
      const el = presetRefs.current[activePreset];
      if (el) {
        setTimeframePillStyle({
          left: el.offsetLeft,
          width: el.offsetWidth,
        });
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [activePreset]);

  // Effective Date Range based on presets or custom input
  const { startDate, endDate } = useMemo(() => {
    const today = new Date();
    const todayStr = today.toISOString().slice(0, 10);

    if (activePreset === 'all') {
      return {
        startDate: customStartDate || minRecordDate,
        endDate: customEndDate || maxRecordDate,
      };
    }

    if (activePreset === 'today') {
      return { startDate: todayStr, endDate: todayStr };
    }

    const calcPastDays = (days: number) => {
      const d = new Date(today);
      d.setDate(d.getDate() - days);
      return d.toISOString().slice(0, 10);
    };

    if (activePreset === '7d') {
      return { startDate: calcPastDays(7), endDate: todayStr };
    }
    if (activePreset === '14d') {
      return { startDate: calcPastDays(14), endDate: todayStr };
    }
    if (activePreset === '30d') {
      return { startDate: calcPastDays(30), endDate: todayStr };
    }
    if (activePreset === 'month') {
      const firstOfMonth = new Date(today.getFullYear(), today.getMonth(), 1)
        .toISOString()
        .slice(0, 10);
      return { startDate: firstOfMonth, endDate: todayStr };
    }

    return {
      startDate: customStartDate || minRecordDate,
      endDate: customEndDate || maxRecordDate,
    };
  }, [activePreset, customStartDate, customEndDate, minRecordDate, maxRecordDate]);

  // Handle Preset Clicks
  const handleSelectPreset = (preset: DatePreset) => {
    setActivePreset(preset);
    setCustomStartDate('');
    setCustomEndDate('');
  };

  // Filter records by selected date range
  const filteredRecords = useMemo(() => {
    return records.filter((r) => {
      const d = parseRecordDate(r, dateBasis);
      if (!d) return true;
      if (startDate && d < startDate) return false;
      if (endDate && d > endDate) return false;
      return true;
    });
  }, [records, dateBasis, startDate, endDate]);

  // Compute Comparison Window (Previous Period of equal duration) for Delta Analytics
  const previousPeriodRecords = useMemo(() => {
    if (!startDate || !endDate) return [];
    try {
      const start = new Date(startDate);
      const end = new Date(endDate);
      const diffMs = end.getTime() - start.getTime();
      const diffDays = Math.max(1, Math.round(diffMs / (1000 * 60 * 60 * 24)));

      const prevEnd = new Date(start);
      prevEnd.setDate(prevEnd.getDate() - 1);
      const prevStart = new Date(prevEnd);
      prevStart.setDate(prevStart.getDate() - diffDays);

      const prevStartStr = prevStart.toISOString().slice(0, 10);
      const prevEndStr = prevEnd.toISOString().slice(0, 10);

      return records.filter((r) => {
        const d = parseRecordDate(r, dateBasis);
        if (!d) return false;
        return d >= prevStartStr && d <= prevEndStr;
      });
    } catch {
      return [];
    }
  }, [records, dateBasis, startDate, endDate]);

  // Daily Breakdown with Running Cumulative Count, Tally Flagged Series & Day-over-Day Deltas
  const dailyData = useMemo(() => {
    const dayMap = new Map<
      string,
      {
        date: string;
        total: number;
        flagged: number;
        bothMatched: number;
        consigneeOnly: number;
        confidenceSum: number;
      }
    >();

    filteredRecords.forEach((r) => {
      const d = parseRecordDate(r, dateBasis);
      if (!d || d === 'Unassigned' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      if (!dayMap.has(d)) {
        dayMap.set(d, {
          date: d,
          total: 0,
          flagged: 0,
          bothMatched: 0,
          consigneeOnly: 0,
          confidenceSum: 0,
        });
      }

      const item = dayMap.get(d)!;
      item.total++;
      if (r.tallyFlag?.isFlagged) {
        item.flagged++;
        if (r.tallyFlag.matchType === 'CONSIGNEE_AND_DECLARANT') {
          item.bothMatched++;
        } else {
          item.consigneeOnly++;
        }
      }
      item.confidenceSum += Number(r.confidence || 0);
    });

    const list = Array.from(dayMap.values()).map((item) => ({
      ...item,
      avgConfidence: item.total > 0 ? Math.round(item.confidenceSum / item.total) : 0,
    }));

    // Sort chronologically
    list.sort((a, b) => a.date.localeCompare(b.date));

    // Compute cumulative run-up & day-over-day deltas
    let runningTotal = 0;
    let runningFlaggedTotal = 0;
    return list.map((item, idx) => {
      runningTotal += item.total;
      runningFlaggedTotal += item.flagged;
      const prevDayTotal = idx > 0 ? list[idx - 1].total : item.total;
      const dayDelta = item.total - prevDayTotal;
      const dayDeltaPct = prevDayTotal > 0 ? Math.round((dayDelta / prevDayTotal) * 100) : 0;
      return {
        ...item,
        cumulative: runningTotal,
        flaggedCumulative: runningFlaggedTotal,
        dayDelta,
        dayDeltaPct,
      };
    });
  }, [filteredRecords, dateBasis]);

  // Weekly Breakdown inside active window (Monday - Sunday ISO Weeks)
  const weeklyData = useMemo(() => {
    const weekMap = new Map<
      string,
      {
        weekKey: string;
        weekLabel: string;
        shortLabel: string;
        startDate: string;
        endDate: string;
        total: number;
        flagged: number;
        bothMatched: number;
        consigneeOnly: number;
        daysSet: Set<string>;
        confidenceSum: number;
      }
    >();

    filteredRecords.forEach((r) => {
      const d = parseRecordDate(r, dateBasis);
      if (!d || d === 'Unassigned' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      const info = getWeekBucketInfo(d);
      if (!weekMap.has(info.weekKey)) {
        weekMap.set(info.weekKey, {
          ...info,
          total: 0,
          flagged: 0,
          bothMatched: 0,
          consigneeOnly: 0,
          daysSet: new Set<string>(),
          confidenceSum: 0,
        });
      }
      const wItem = weekMap.get(info.weekKey)!;
      wItem.total++;
      wItem.daysSet.add(d);
      if (r.tallyFlag?.isFlagged) {
        wItem.flagged++;
        if (r.tallyFlag.matchType === 'CONSIGNEE_AND_DECLARANT') {
          wItem.bothMatched++;
        } else {
          wItem.consigneeOnly++;
        }
      }
      wItem.confidenceSum += Number(r.confidence || 0);
    });

    const sortedWeeks = Array.from(weekMap.values()).sort((a, b) =>
      a.startDate.localeCompare(b.startDate)
    );

    let weekCum = 0;
    return sortedWeeks.map((w, idx) => {
      weekCum += w.total;
      const prevTotal = idx > 0 ? sortedWeeks[idx - 1].total : w.total;
      const weekDelta = w.total - prevTotal;
      const weekDeltaPct =
        prevTotal > 0 ? Math.round(((w.total - prevTotal) / prevTotal) * 1000) / 10 : 0;
      const activeDays = w.daysSet.size || 1;
      const avgPerActiveDay = Math.round((w.total / activeDays) * 10) / 10;
      const avgConfidence = w.total > 0 ? Math.round(w.confidenceSum / w.total) : 0;
      return {
        weekKey: w.weekKey,
        weekLabel: w.weekLabel,
        shortLabel: w.shortLabel,
        startDate: w.startDate,
        endDate: w.endDate,
        total: w.total,
        flagged: w.flagged,
        bothMatched: w.bothMatched,
        consigneeOnly: w.consigneeOnly,
        activeDays,
        avgPerActiveDay,
        cumulative: weekCum,
        weekDelta,
        weekDeltaPct,
        avgConfidence,
      };
    });
  }, [filteredRecords, dateBasis]);

  // Monthly Telemetry & Month-over-Month Increase / Decrease Analysis
  const monthlyTelemetry = useMemo(() => {
    const monthMap = new Map<
      string,
      { monthKey: string; count: number; flagged: number; confidenceSum: number }
    >();

    // Scan across all records to build monthly trajectory
    records.forEach((r) => {
      const d = parseRecordDate(r, dateBasis);
      if (!d) return;
      const monthKey = d.slice(0, 7); // YYYY-MM
      if (!monthMap.has(monthKey)) {
        monthMap.set(monthKey, { monthKey, count: 0, flagged: 0, confidenceSum: 0 });
      }
      const mItem = monthMap.get(monthKey)!;
      mItem.count++;
      if (r.tallyFlag?.isFlagged) {
        mItem.flagged++;
      }
      mItem.confidenceSum += Number(r.confidence || 0);
    });

    const months = Array.from(monthMap.values()).sort((a, b) => a.monthKey.localeCompare(b.monthKey));
    const totalAll = Math.max(records.length, 1);

    // Calculate month-over-month increment / decrement
    return months.map((m, idx) => {
      const prevCount = idx > 0 ? months[idx - 1].count : m.count;
      const deltaDocs = m.count - prevCount;
      const deltaPct =
        prevCount > 0 ? Math.round(((m.count - prevCount) / prevCount) * 1000) / 10 : 0;
      const avgConfidence = m.count > 0 ? Math.round(m.confidenceSum / m.count) : 0;
      const flaggedRatePct = m.count > 0 ? Math.round((m.flagged / m.count) * 1000) / 10 : 0;
      const sharePct = Math.round((m.count / totalAll) * 1000) / 10;

      return {
        monthKey: m.monthKey,
        label: formatMonthLabel(m.monthKey),
        count: m.count,
        flagged: m.flagged,
        flaggedRatePct,
        sharePct,
        deltaDocs,
        deltaPct,
        isPositive: deltaDocs >= 0,
        avgConfidence,
      };
    });
  }, [records, dateBasis]);

  // Aggregate Metrics for Current vs Previous Period
  const metrics = useMemo(() => {
    const total = filteredRecords.length;
    let totalConfidence = 0;

    filteredRecords.forEach((r) => {
      totalConfidence += Number(r.confidence || 0);
    });

    const avgConfidence = total > 0 ? Math.round(totalConfidence / total) : 0;
    const prevTotal = previousPeriodRecords.length;

    // Period over period deltas
    const totalDelta =
      prevTotal === 0
        ? total > 0
          ? 100
          : 0
        : ((total - prevTotal) / prevTotal) * 100;

    const activeDaysCount = dailyData.length || 1;
    const avgDailyVolume = (total / activeDaysCount).toFixed(1);

    // Peak volume day
    let peakDay = { date: '', total: 0 };
    dailyData.forEach((d) => {
      if (d.total > peakDay.total) {
        peakDay = { date: d.date, total: d.total };
      }
    });

    // Net month-over-month delta from latest monthly telemetry
    const latestMonth = monthlyTelemetry[monthlyTelemetry.length - 1];
    const prevMonth = monthlyTelemetry.length > 1 ? monthlyTelemetry[monthlyTelemetry.length - 2] : null;

    return {
      total,
      avgConfidence,
      prevTotal,
      totalDelta: Math.round(totalDelta * 10) / 10,
      avgDailyVolume,
      activeDaysCount,
      peakDay,
      latestMonth,
      prevMonth,
    };
  }, [filteredRecords, previousPeriodRecords, dailyData, monthlyTelemetry]);

  // Scaling helpers
  const maxDayTotal = useMemo(() => {
    const max = Math.max(...dailyData.map((d) => d.total), 1);
    return Math.ceil(max * 1.25);
  }, [dailyData]);

  const maxCumulativeTotal = useMemo(() => {
    const max = Math.max(...dailyData.map((d) => d.cumulative), 1);
    return Math.ceil(max * 1.15);
  }, [dailyData]);

  const tallySummary = useMemo(() => {
    let totalFlagged = 0;
    let bothCount = 0;
    let consigneeOnlyCount = 0;
    for (const d of dailyData) {
      totalFlagged += d.flagged;
      bothCount += d.bothMatched;
      consigneeOnlyCount += d.consigneeOnly;
    }
    const flaggedRatePct =
      metrics.total > 0 ? ((totalFlagged / metrics.total) * 100).toFixed(1) : '0.0';
    const avgDailyFlagged = (totalFlagged / (dailyData.length || 1)).toFixed(1);
    const latestCumulativeFlagged =
      dailyData.length > 0 ? dailyData[dailyData.length - 1].flaggedCumulative : 0;
    return {
      totalFlagged,
      bothCount,
      consigneeOnlyCount,
      flaggedRatePct,
      avgDailyFlagged,
      latestCumulativeFlagged,
    };
  }, [dailyData, metrics.total]);

  const maxMonthCount = useMemo(() => {
    const max = Math.max(...monthlyTelemetry.map((m) => m.count), 1);
    return Math.ceil(max * 1.2);
  }, [monthlyTelemetry]);

  const weeklyMetrics = useMemo(() => {
    const maxWeekRaw = Math.max(...weeklyData.map((w) => w.total), 1);
    const maxWeekTotal = Math.ceil(maxWeekRaw * 1.25);
    const activeWeeks = weeklyData.length;
    const avgWeeklyVolume =
      activeWeeks > 0
        ? (weeklyData.reduce((sum, w) => sum + w.total, 0) / activeWeeks).toFixed(1)
        : '0.0';
    let peakWeek = { weekLabel: 'N/A', total: 0 };
    weeklyData.forEach((w) => {
      if (w.total >= peakWeek.total) {
        peakWeek = { weekLabel: w.weekLabel, total: w.total };
      }
    });
    const latestWeek = weeklyData[weeklyData.length - 1] || null;
    return {
      maxWeekTotal,
      activeWeeks,
      avgWeeklyVolume,
      peakWeek,
      latestWeek,
    };
  }, [weeklyData]);

  // Top Consignees & Declarants leaderboards
  const topEntities = useMemo(() => {
    const consigneeMap = new Map<string, number>();
    const declarantMap = new Map<string, number>();

    filteredRecords.forEach((r) => {
      const c = (r.consigneeName || 'Unknown Consignee').trim();
      const d = (r.declarantName || 'Unknown Declarant').trim();
      if (c && c !== 'Unknown Consignee') consigneeMap.set(c, (consigneeMap.get(c) || 0) + 1);
      if (d && d !== 'Unknown Declarant') declarantMap.set(d, (declarantMap.get(d) || 0) + 1);
    });

    const topConsignees = Array.from(consigneeMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count]) => ({
        name,
        count,
        percent: metrics.total > 0 ? Math.round((count / metrics.total) * 100) : 0,
      }));

    const topDeclarants = Array.from(declarantMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count]) => ({
        name,
        count,
        percent: metrics.total > 0 ? Math.round((count / metrics.total) * 100) : 0,
      }));

    return { topConsignees, topDeclarants };
  }, [filteredRecords, metrics.total]);

  // High-Volume Tally Watchlist (>7 distinct flagged days; multiple entries on the same day count as 1 day)
  const highVolumeTallyWatchlist = useMemo(() => {
    const consigneeMap = new Map<string, { days: Set<string>; totalFlaggedDocs: number; confSum: number }>();
    const declarantMap = new Map<string, { days: Set<string>; totalFlaggedDocs: number; confSum: number }>();

    filteredRecords.forEach((r) => {
      if (!r.tallyFlag?.isFlagged) return;
      const d = parseRecordDate(r, dateBasis);
      if (!d || d === 'Unassigned' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      const conf = Number(r.confidence || 0);

      const cName = (r.tallyFlag.matchedConsigneeOrg || r.consigneeName || '').trim();
      if (cName && cName.toUpperCase() !== 'UNKNOWN') {
        const entry = consigneeMap.get(cName) || { days: new Set<string>(), totalFlaggedDocs: 0, confSum: 0 };
        entry.days.add(d);
        entry.totalFlaggedDocs++;
        entry.confSum += conf;
        consigneeMap.set(cName, entry);
      }

      if (r.tallyFlag.matchType === 'CONSIGNEE_AND_DECLARANT') {
        const dName = (r.tallyFlag.matchedDeclarantOrg || r.declarantName || '').trim();
        if (dName && dName.toUpperCase() !== 'NOT SPECIFIED' && dName.toUpperCase() !== 'UNKNOWN') {
          const entry = declarantMap.get(dName) || { days: new Set<string>(), totalFlaggedDocs: 0, confSum: 0 };
          entry.days.add(d);
          entry.totalFlaggedDocs++;
          entry.confSum += conf;
          declarantMap.set(dName, entry);
        }
      }
    });

    const toRows = (map: Map<string, { days: Set<string>; totalFlaggedDocs: number; confSum: number }>): TallyWatchlistRow[] =>
      Array.from(map.entries())
        .filter(([, info]) => info.days.size > 7)
        .map(([name, info]) => {
          const sortedDays = Array.from(info.days).sort();
          return {
            name,
            distinctDays: info.days.size,
            totalFlaggedDocs: info.totalFlaggedDocs,
            firstDate: sortedDays[0] || '',
            lastDate: sortedDays[sortedDays.length - 1] || '',
            avgConfidence: info.totalFlaggedDocs > 0 ? Math.round(info.confSum / info.totalFlaggedDocs) : 0,
          };
        })
        .sort((a, b) =>
          b.distinctDays !== a.distinctDays
            ? b.distinctDays - a.distinctDays
            : b.totalFlaggedDocs - a.totalFlaggedDocs
        )
        .slice(0, 10);

    return {
      consignees: toRows(consigneeMap),
      declarants: toRows(declarantMap),
    };
  }, [filteredRecords, dateBasis]);

  // Cargo Category Distribution / Fidelity Tiers Donut Pie Segments
  const pieSegments = useMemo(() => {
    const total = filteredRecords.length;
    if (total === 0) return [];

    if (pieMode === 'commodity') {
      const map = new Map<string, number>();
      filteredRecords.forEach((r) => {
        const cat = getCommodityCategory(r.goodsDescription);
        map.set(cat, (map.get(cat) || 0) + 1);
      });

      const colorPalette: Record<string, { stroke: string; bg: string }> = {
        'Machinery & Tech': { stroke: '#06b6d4', bg: 'bg-cyan-500' },
        'Chemicals & Pharma': { stroke: '#0284c7', bg: 'bg-sky-600' },
        'Automotive & Tyres': { stroke: '#6366f1', bg: 'bg-indigo-500' },
        'Construction Materials': { stroke: '#a855f7', bg: 'bg-purple-500' },
        'Textiles & Apparel': { stroke: '#f59e0b', bg: 'bg-amber-500' },
        'General Cargo': { stroke: '#64748b', bg: 'bg-slate-500' },
      };

      const sorted = Array.from(map.entries())
        .map(([label, count]) => ({
          label,
          count,
          percent: Math.round((count / total) * 1000) / 10,
          color: colorPalette[label]?.stroke || '#06b6d4',
          bgClass: colorPalette[label]?.bg || 'bg-cyan-500',
        }))
        .sort((a, b) => b.count - a.count);

      const radius = 62;
      const circumference = 2 * Math.PI * radius;
      let accOffset = 0;

      return sorted.map((s) => {
        const dash = (s.percent / 100) * circumference;
        const gap = circumference - dash;
        const offset = accOffset;
        accOffset += dash;
        return {
          ...s,
          radius,
          circumference,
          dash,
          gap,
          offset,
        };
      });
    } else {
      let ultra = 0;
      let high = 0;
      let audit = 0;

      filteredRecords.forEach((r) => {
        const c = Number(r.confidence || 0);
        if (c >= 96) ultra++;
        else if (c >= 90) high++;
        else audit++;
      });

      const tiers = [
        { label: 'Ultra High (≥96%)', count: ultra, color: '#10b981', bgClass: 'bg-emerald-500' },
        { label: 'High Precision (90-95%)', count: high, color: '#06b6d4', bgClass: 'bg-cyan-500' },
        { label: 'Audit Queue (<90%)', count: audit, color: '#f59e0b', bgClass: 'bg-amber-500' },
      ].filter((t) => t.count > 0);

      const radius = 62;
      const circumference = 2 * Math.PI * radius;
      let accOffset = 0;

      return tiers.map((t) => {
        const percent = Math.round((t.count / total) * 1000) / 10;
        const dash = (percent / 100) * circumference;
        const gap = circumference - dash;
        const offset = accOffset;
        accOffset += dash;
        return {
          ...t,
          percent,
          radius,
          circumference,
          dash,
          gap,
          offset,
        };
      });
    }
  }, [filteredRecords, pieMode]);

  // Export Formatted Multi-Chart Analytics Workbook (.xlsx)
  const handleExportExcel = async () => {
    if (dailyData.length === 0 || isExportingExcel) return;
    setIsExportingExcel(true);
    try {
      const params = new URLSearchParams({
        basis: dateBasis,
        preset: activePreset,
        startDate,
        endDate,
        trajectoryMode,
        pieMode,
      });
      const response = await fetch(`/api/statistics/export/excel?${params.toString()}`, {
        method: 'GET',
      });
      if (!response.ok) {
        const errText = await response.text();
        throw new Error(errText || 'Failed to generate Excel analytics report');
      }
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `CusDec_Statistics_Report_${startDate}_to_${endDate}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Statistics Excel download error:', err);
    } finally {
      setIsExportingExcel(false);
    }
  };

  // SVG Line Chart Coordinate Generator (Total CusDec Trajectory + Tally Flagged Overlay Curve)
  const svgLinePoints = useMemo(() => {
    if (dailyData.length === 0) {
      return { pathD: '', areaD: '', points: [], tallyPathD: '', tallyAreaD: '', tallyPoints: [] };
    }

    const totalSvgWidth = Math.max(1050, 90 + dailyData.length * 42);
    const chartLeft = 55;
    const chartRight = totalSvgWidth - 30;
    const chartTop = 35;
    const chartBottom = 225;
    const availableWidth = chartRight - chartLeft;
    const availableHeight = chartBottom - chartTop;
    const maxVal = trajectoryMode === 'cumulative' ? maxCumulativeTotal : maxDayTotal;

    const buildSeries = (getYVal: (d: (typeof dailyData)[number]) => number) => {
      const pts = dailyData.map((d, index) => {
        const x =
          dailyData.length === 1
            ? chartLeft + availableWidth / 2
            : chartLeft + (index / (dailyData.length - 1)) * availableWidth;

        const yVal = getYVal(d);
        const y = chartBottom - (yVal / maxVal) * availableHeight;
        return { x, y, yVal, data: d };
      });

      if (pts.length === 1) {
        const p = pts[0];
        return {
          pathD: `M ${p.x - 20} ${p.y} L ${p.x + 20} ${p.y}`,
          areaD: `M ${p.x - 20} ${chartBottom} L ${p.x - 20} ${p.y} L ${p.x + 20} ${p.y} L ${p.x + 20} ${chartBottom} Z`,
          pts,
        };
      }

      let pathD = `M ${pts[0].x} ${pts[0].y}`;
      for (let i = 0; i < pts.length - 1; i++) {
        const curr = pts[i];
        const next = pts[i + 1];
        const midX = (curr.x + next.x) / 2;
        pathD += ` C ${midX} ${curr.y}, ${midX} ${next.y}, ${next.x} ${next.y}`;
      }

      const first = pts[0];
      const last = pts[pts.length - 1];
      const areaD = `${pathD} L ${last.x} ${chartBottom} L ${first.x} ${chartBottom} Z`;
      return { pathD, areaD, pts };
    };

    const primary = buildSeries((d) =>
      trajectoryMode === 'cumulative' ? d.cumulative : d.total
    );
    const tally = buildSeries((d) =>
      trajectoryMode === 'cumulative' ? d.flaggedCumulative : d.flagged
    );

    return {
      pathD: primary.pathD,
      areaD: primary.areaD,
      points: primary.pts,
      tallyPathD: tally.pathD,
      tallyAreaD: tally.areaD,
      tallyPoints: tally.pts,
    };
  }, [dailyData, trajectoryMode, maxCumulativeTotal, maxDayTotal]);

  if (isLoading) {
    return <StatisticsAnalyticsSkeleton />;
  }

  return (
    <div className="space-y-6">
      {/* ========================================================
           HERO BANNER: STATISTICS & DAILY VOLUME TERMINAL
           ======================================================== */}
      <div className="relative overflow-hidden rounded-3xl bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] border border-slate-200/90 dark:border-cyan-500/20 p-6 sm:p-8 shadow-[0_12px_40px_-15px_rgba(14,165,233,0.12)] dark:shadow-[0_20px_50px_-15px_rgba(0,0,0,0.85),0_0_35px_-10px_rgba(14,165,233,0.15)]">
        {/* Ambient Cyber Mesh Glow */}
        <div className="absolute -top-24 -right-24 w-96 h-96 bg-cyan-500/10 dark:bg-cyan-500/15 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -left-24 w-80 h-80 bg-blue-600/10 dark:bg-blue-600/10 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              CusDec Entry Velocity &amp;{' '}
              <span className="bg-gradient-to-r from-cyan-500 via-sky-500 to-blue-600 bg-clip-text text-transparent">
                Growth Telemetry
              </span>
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Real-time customs declarations entry volume, cumulative intake trajectory curves, month-over-month growth analytics, and period-over-period comparative telemetry.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              onClick={handleExportExcel}
              disabled={isExportingExcel || dailyData.length === 0}
              className="h-10 px-4 gap-2 rounded-xl border-emerald-500/30 dark:border-emerald-500/30 bg-emerald-500/5 hover:bg-emerald-500/15 dark:hover:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-bold cursor-pointer shadow-xs transition-all"
              title="Export Executive Multi-Chart Analytics Report (.xlsx)"
            >
              {isExportingExcel ? (
                <RefreshCw className="w-4 h-4 text-emerald-500 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-4 h-4 text-emerald-500" />
              )}
              <span>{isExportingExcel ? 'Building Excel Report...' : 'Export Excel'}</span>
            </Button>
          </div>
        </div>
      </div>

      {/* ========================================================
           DATE FILTER & TIMEFRAME SELECTION BAR
           ======================================================== */}
      <Card className="rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] shadow-sm">
        <CardContent className="p-4 sm:p-5">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
            {/* Left: Preset Buttons with Kinetic Sliding Pill */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 mr-1 text-xs font-bold text-slate-500 dark:text-slate-400">
                <CalendarDays className="w-4 h-4 text-cyan-500" />
                <span>Timeframe:</span>
              </div>
              <div className="relative flex items-center p-1 rounded-2xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/60 shadow-inner">
                {/* Smooth Gliding Active Pill Indicator */}
                {timeframePillStyle && (
                  <div
                    style={{
                      left: `${timeframePillStyle.left}px`,
                      width: `${timeframePillStyle.width}px`,
                    }}
                    className="absolute top-1 bottom-1 rounded-xl bg-gradient-to-r from-cyan-500 via-sky-500 to-blue-600 shadow-md shadow-cyan-500/30 transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] pointer-events-none"
                  />
                )}
                {(
                  [
                    { id: 'all', label: 'All Time' },
                    { id: 'today', label: 'Today' },
                    { id: '7d', label: 'Last 7 Days' },
                    { id: '14d', label: 'Last 14 Days' },
                    { id: '30d', label: 'Last 30 Days' },
                    { id: 'month', label: 'This Month' },
                  ] as const
                ).map((preset) => {
                  const isActive = activePreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      ref={(el) => {
                        presetRefs.current[preset.id] = el;
                      }}
                      type="button"
                      onClick={() => handleSelectPreset(preset.id)}
                      className={cn(
                        'relative z-10 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all duration-200 cursor-pointer select-none',
                        isActive
                          ? 'text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      )}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right: Custom Date Range Pickers & Date Basis Toggle */}
            <div className="flex flex-wrap items-center gap-3">
              {/* Date Basis Toggle with Smooth Sliding Indicator */}
              <div className="relative flex items-center rounded-xl bg-slate-100 dark:bg-slate-800/80 p-1 border border-slate-200 dark:border-slate-700/60 text-xs shadow-inner">
                <div
                  className={cn(
                    "absolute top-1 bottom-1 rounded-lg bg-white dark:bg-slate-700 shadow-xs transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] pointer-events-none",
                    dateBasis === 'customs' ? "left-1 w-[98px]" : "left-[102px] w-[100px]"
                  )}
                />
                <button
                  type="button"
                  onClick={() => setDateBasis('customs')}
                  className={cn(
                    'relative z-10 px-2.5 py-1 rounded-lg font-bold transition-colors duration-200 cursor-pointer',
                    dateBasis === 'customs'
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  )}
                  title="Filter using Box 54 Customs Declaration Stamp Date"
                >
                  Customs Date
                </button>
                <button
                  type="button"
                  onClick={() => setDateBasis('created')}
                  className={cn(
                    'relative z-10 px-2.5 py-1 rounded-lg font-bold transition-colors duration-200 cursor-pointer',
                    dateBasis === 'created'
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  )}
                  title="Filter using System Ingestion Timestamp"
                >
                  Ingestion Date
                </button>
              </div>

              {/* Start Date Picker (Custom Styled Popover) */}
              <CalendarPicker
                label="From:"
                value={startDate}
                maxDate={endDate || undefined}
                onChange={(val) => {
                  setCustomStartDate(val);
                  setActivePreset('all');
                }}
              />

              {/* End Date Picker (Custom Styled Popover) */}
              <CalendarPicker
                label="To:"
                value={endDate}
                minDate={startDate || undefined}
                onChange={(val) => {
                  setCustomEndDate(val);
                  setActivePreset('all');
                }}
              />

              <Badge
                variant="outline"
                className="font-mono text-[10px] text-cyan-600 dark:text-cyan-400 border-cyan-500/30 bg-cyan-500/5 px-2.5 py-1 rounded-full whitespace-nowrap"
              >
                {filteredRecords.length} / {records.length} Declarations
              </Badge>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ========================================================
           5 KEY TELEMETRY PERFORMANCE CARDS
           ======================================================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {/* Metric 1: Total Declarations Ingested */}
        <Card className="rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] p-5 shadow-sm hover:border-cyan-500/40 transition-all">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400 tracking-wide uppercase">
              Total CusDec Volume
            </span>
            <div className="w-8 h-8 rounded-xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center text-cyan-500">
              <FileText className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-slate-900 dark:text-white">
              {metrics.total}
            </span>
            <span className="text-xs text-slate-400 dark:text-slate-500">declarations</span>
          </div>
          <div className="mt-3 flex items-center gap-1.5 text-xs">
            {metrics.totalDelta >= 0 ? (
              <Badge className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 text-[10px] font-bold px-1.5 py-0.5">
                <TrendingUp className="w-3 h-3 mr-1 inline" />
                +{metrics.totalDelta}%
              </Badge>
            ) : (
              <Badge className="bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 text-[10px] font-bold px-1.5 py-0.5">
                <TrendingDown className="w-3 h-3 mr-1 inline" />
                {metrics.totalDelta}%
              </Badge>
            )}
            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              vs prior period
            </span>
          </div>
        </Card>

        {/* Metric 2: Monthly Increment / Decrement Status */}
        <Card className="rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] p-5 shadow-sm hover:border-emerald-500/40 transition-all">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400 tracking-wide uppercase">
              Monthly Increment
            </span>
            <div className="w-8 h-8 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-500">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-emerald-600 dark:text-emerald-400">
              {metrics.latestMonth ? `+${metrics.latestMonth.deltaPct}%` : '+0.0%'}
            </span>
            <span className="text-xs font-bold text-emerald-500/80">MoM growth</span>
          </div>
          <div className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
            {metrics.latestMonth ? `+${metrics.latestMonth.deltaDocs} docs over previous month` : 'Baseline month'}
          </div>
        </Card>

        {/* Metric 3: Daily Ingestion Rate */}
        <Card className="rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] p-5 shadow-sm hover:border-sky-500/40 transition-all">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400 tracking-wide uppercase">
              Daily Ingestion Rate
            </span>
            <div className="w-8 h-8 rounded-xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center text-sky-500">
              <Activity className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-sky-600 dark:text-sky-400">
              ~{metrics.avgDailyVolume}
            </span>
            <span className="text-xs text-slate-400 dark:text-slate-500">docs/day</span>
          </div>
          <div className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
            Across {metrics.activeDaysCount} active intake days
          </div>
        </Card>

        {/* Metric 4: Peak Ingestion Velocity */}
        <Card className="rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] p-5 shadow-sm hover:border-indigo-500/40 transition-all">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400 tracking-wide uppercase">
              Peak Day Intake
            </span>
            <div className="w-8 h-8 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-500">
              <Zap className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-indigo-600 dark:text-indigo-400">
              {metrics.peakDay.total}
            </span>
            <span className="text-xs text-slate-400 dark:text-slate-500">docs</span>
          </div>
          <div className="mt-3 text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {metrics.peakDay.date ? formatDateDisplay(metrics.peakDay.date) : 'N/A'}
          </div>
        </Card>

        {/* Metric 5: Mean OCR Accuracy */}
        <Card className="rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] p-5 shadow-sm hover:border-cyan-500/40 transition-all flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400 tracking-wide uppercase">
              Mean OCR Accuracy
            </span>
            <div className="w-8 h-8 rounded-xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center text-cyan-500">
              <Gauge className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between gap-3">
            <div className="space-y-1">
              <Badge className="bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 border border-cyan-500/20 text-[10px] font-bold px-2 py-0.5">
                High Precision
              </Badge>
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Extraction Accuracy
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Multi-pass OCR fidelity
              </div>
            </div>
            <DonutRingGauge
              value={`${metrics.avgConfidence}%`}
              percent={metrics.avgConfidence}
              label="ACCURACY"
              color="cyan"
              size={86}
              strokeWidth={7}
              valueClassName="text-2xl font-black text-cyan-600 dark:text-cyan-400 tracking-tight"
              labelClassName="text-[9px] font-extrabold tracking-wider mt-0.5"
            />
          </div>
        </Card>
      </div>

      {/* ========================================================
           TELEMETRY CHART 1: CUMULATIVE INTAKE TRAJECTORY (LINE UP CHART)
           ======================================================== */}
      <Card className="rounded-3xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] shadow-sm overflow-hidden">
        <CardHeader className="p-6 border-b border-slate-100 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <LineChartIcon className="w-5 h-5 text-amber-500" />
              <CardTitle className="text-lg font-extrabold text-slate-900 dark:text-white">
                {trajectoryMode === 'velocity'
                  ? 'Daily CusDec Intake Trendline (Volume Velocity Trajectory)'
                  : 'Cumulative CusDec Intake Trajectory (Ascending Volume Curve)'}
              </CardTitle>
            </div>
            <CardDescription className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {trajectoryMode === 'velocity'
                ? 'Visualizes daily customs declarations entry progression and volume velocity over the selected time window.'
                : 'Visualizes the progressive cumulative intake curve climbing over time, tracking overall customs ingestion velocity.'}
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* View Mode Toggle */}
            <div className="flex items-center rounded-xl bg-slate-100 dark:bg-slate-800/80 p-1 border border-slate-200 dark:border-slate-700/60 text-xs">
              <button
                type="button"
                onClick={() => setTrajectoryMode('velocity')}
                className={cn(
                  'px-3 py-1 rounded-lg font-semibold transition-all cursor-pointer',
                  trajectoryMode === 'velocity'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                )}
              >
                Daily Trendline
              </button>
              <button
                type="button"
                onClick={() => setTrajectoryMode('cumulative')}
                className={cn(
                  'px-3 py-1 rounded-lg font-semibold transition-all cursor-pointer',
                  trajectoryMode === 'cumulative'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                )}
              >
                Cumulative Line Up
              </button>
            </div>

            {/* Tally Flagged Indicator Overlay Toggle */}
            <button
              type="button"
              aria-pressed={showTallyOverlay}
              onClick={() => setShowTallyOverlay((prev) => !prev)}
              className={cn(
                'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer shadow-xs active:scale-95',
                showTallyOverlay
                  ? 'bg-gradient-to-r from-rose-600 to-fuchsia-600 text-white border-rose-500/80 shadow-sm shadow-rose-500/25'
                  : 'bg-slate-100 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700/60 text-slate-600 dark:text-slate-300 hover:border-rose-500/40'
              )}
              title="Toggle Tally Flagged indicator curve on this chart (Consignee & Consignee+Declarant matches)"
            >
              <Flag className={cn('w-3.5 h-3.5', showTallyOverlay ? 'text-white fill-white/25' : 'text-rose-500')} />
              <span>Tally Graph</span>
              <span
                className={cn(
                  'px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold',
                  showTallyOverlay
                    ? 'bg-white/20 text-white'
                    : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                )}
              >
                {tallySummary.totalFlagged}
              </span>
            </button>

            <Badge variant="outline" className="text-xs font-mono border-amber-500/30 text-amber-600 dark:text-amber-400 bg-amber-500/10">
              {trajectoryMode === 'velocity'
                ? `Avg Daily Volume: ${metrics.avgDailyVolume} docs/day`
                : `Total Run-Up: ${dailyData.length > 0 ? dailyData[dailyData.length - 1].cumulative : 0} docs`}
            </Badge>

            {tallyOverlayVisible && (
              <Badge variant="outline" className="text-xs font-mono border-rose-500/35 text-rose-600 dark:text-rose-400 bg-rose-500/10">
                {trajectoryMode === 'velocity'
                  ? `Tally Flagged: ${tallySummary.totalFlagged} (${tallySummary.flaggedRatePct}%)`
                  : `Tally Run-Up: ${tallySummary.latestCumulativeFlagged} flagged`}
              </Badge>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-6">
          {dailyData.length === 0 ? (
            <div className="py-16 text-center space-y-3">
              <Calendar className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto" />
              <p className="text-sm font-semibold text-slate-600 dark:text-slate-400">
                No declarations recorded within the selected date window ({startDate} to {endDate}).
              </p>
            </div>
          ) : (
            <div
              ref={lineChartContainerRef}
              className="relative overflow-visible"
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setLineTooltipPos({
                  x: e.clientX - rect.left,
                  y: e.clientY - rect.top,
                });
              }}
              onMouseLeave={() => {
                setHoveredLinePoint(null);
                setLineTooltipPos(null);
              }}
            >
              {/* Dual Indicator Series Legend */}
              <div className="flex flex-wrap items-center justify-between gap-3 mb-2 text-xs">
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-full bg-gradient-to-r from-amber-400 to-orange-500 shadow-[0_0_8px_rgba(245,158,11,0.7)] inline-block" />
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      {trajectoryMode === 'velocity' ? 'All CusDec Declarations' : 'Cumulative Total Declarations'}
                    </span>
                  </div>
                  {tallyOverlayVisible && (
                    <div className="flex items-center gap-2">
                      <span className="w-3 h-3 rounded-full bg-gradient-to-r from-rose-500 to-fuchsia-500 shadow-[0_0_8px_rgba(244,63,94,0.7)] inline-block" />
                      <span className="font-semibold text-rose-700 dark:text-rose-300">
                        Tally Flagged Graph
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                        ({tallySummary.bothCount} Both · {tallySummary.consigneeOnlyCount} Consignee)
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Near-Cursor Floating Tooltip Card */}
              {hoveredLinePoint && (
                <div
                  style={getDynamicTooltipStyle(lineTooltipPos, lineChartContainerRef)}
                  className="p-3.5 rounded-2xl bg-white/95 dark:bg-[#070b14]/95 text-slate-900 dark:text-white border border-amber-500/30 dark:border-amber-500/40 shadow-xl shadow-slate-900/10 dark:shadow-2xl dark:shadow-amber-500/10 backdrop-blur-md text-xs space-y-1.5 w-[265px] select-none pointer-events-none transition-all"
                >
                  <div className="font-extrabold text-slate-900 dark:text-amber-400 text-sm flex items-center justify-between gap-2">
                    <span className="font-bold tracking-tight">{formatDateDisplay(hoveredLinePoint.date)}</span>
                    <Badge className="bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-300/60 dark:border-amber-500/30 text-[10px] font-mono shrink-0">
                      {trajectoryMode === 'velocity'
                        ? `${hoveredLinePoint.total} Ingested`
                        : `${hoveredLinePoint.cumulative} Total`}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-700 dark:text-slate-300 pt-1 border-t border-slate-200/80 dark:border-slate-800/80">
                    <span className="text-slate-500 dark:text-slate-400">Day Ingestion Volume:</span>
                    <strong className="text-amber-600 dark:text-amber-300 font-mono font-bold">+{hoveredLinePoint.total} declarations</strong>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-700 dark:text-slate-300">
                    <span className="text-slate-500 dark:text-slate-400">Cumulative to date:</span>
                    <strong className="text-amber-700 dark:text-amber-400 font-mono font-bold">{hoveredLinePoint.cumulative} docs</strong>
                  </div>

                  {tallyOverlayVisible && (
                    <div className="pt-1.5 mt-1 border-t border-rose-500/25 space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-semibold">
                          <Flag className="w-3 h-3 fill-current" />
                          <span>Tally Flagged (Day):</span>
                        </span>
                        <strong className="text-rose-600 dark:text-rose-300 font-mono font-bold">
                          +{hoveredLinePoint.flagged} ({hoveredLinePoint.total > 0 ? Math.round((hoveredLinePoint.flagged / hoveredLinePoint.total) * 100) : 0}%)
                        </strong>
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                        <span>Both: {hoveredLinePoint.bothMatched} | Consignee: {hoveredLinePoint.consigneeOnly}</span>
                        <span className="text-fuchsia-600 dark:text-fuchsia-400 font-bold">
                          Cum: {hoveredLinePoint.flaggedCumulative}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Responsive SVG Smooth Curve Chart */}
              <div className="w-full overflow-x-auto pb-1">
                {(() => {
                  const lineSvgWidth = Math.max(1050, 90 + dailyData.length * 42);
                  const lineSvgHeight = 275;
                  const baselineY = 225;
                  const topGuideY = 35;
                  const availableHeight = baselineY - topGuideY;

                  return (
                    <div style={{ minWidth: dailyData.length > 20 ? `${lineSvgWidth}px` : '100%' }}>
                      <svg
                        viewBox={`0 0 ${lineSvgWidth} ${lineSvgHeight}`}
                        className="w-full h-72 sm:h-80 select-none"
                      >
                        <defs>
                          <linearGradient id="warmAmberAreaGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.32" />
                            <stop offset="60%" stopColor="#f97316" stopOpacity="0.08" />
                            <stop offset="100%" stopColor="#ea580c" stopOpacity="0.0" />
                          </linearGradient>
                          <linearGradient id="warmAmberLineGrad" x1="0" y1="0" x2="1" y2="0">
                            <stop offset="0%" stopColor="#fbbf24" />
                            <stop offset="50%" stopColor="#f59e0b" />
                            <stop offset="100%" stopColor="#f97316" />
                          </linearGradient>
                          <radialGradient id="amberNodeAura" cx="50%" cy="50%" r="50%">
                            <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.35" />
                            <stop offset="60%" stopColor="#f59e0b" stopOpacity="0.12" />
                            <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
                          </radialGradient>
                          <filter id="amberPointGlow" x="-50%" y="-50%" width="200%" height="200%">
                            <feDropShadow dx="0" dy="2" stdDeviation="5" floodColor="#f59e0b" floodOpacity="0.8" />
                          </filter>

                          {/* Tally Flagged Indicator Gradients & Glow */}
                          <linearGradient id="tallyRoseAreaGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.28" />
                            <stop offset="65%" stopColor="#d946ef" stopOpacity="0.09" />
                            <stop offset="100%" stopColor="#be123c" stopOpacity="0.0" />
                          </linearGradient>
                          <linearGradient id="tallyRoseLineGrad" x1="0" y1="0" x2="1" y2="0">
                            <stop offset="0%" stopColor="#fb7185" />
                            <stop offset="50%" stopColor="#f43f5e" />
                            <stop offset="100%" stopColor="#d946ef" />
                          </linearGradient>
                          <radialGradient id="tallyNodeAura" cx="50%" cy="50%" r="50%">
                            <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.38" />
                            <stop offset="60%" stopColor="#d946ef" stopOpacity="0.14" />
                            <stop offset="100%" stopColor="#f43f5e" stopOpacity="0" />
                          </radialGradient>
                          <filter id="tallyPointGlow" x="-50%" y="-50%" width="200%" height="200%">
                            <feDropShadow dx="0" dy="2" stdDeviation="5" floodColor="#f43f5e" floodOpacity="0.85" />
                          </filter>
                        </defs>

                        {/* Horizontal Guide Lines */}
                        {[0, 0.25, 0.5, 0.75, 1].map((pct, idx) => {
                          const y = baselineY - pct * availableHeight;
                          const maxVal = trajectoryMode === 'cumulative' ? maxCumulativeTotal : maxDayTotal;
                          const val = Math.round(maxVal * pct);
                          return (
                            <g key={idx}>
                              <line
                                x1="50"
                                y1={y}
                                x2={lineSvgWidth - 20}
                                y2={y}
                                stroke="currentColor"
                                strokeDasharray="4 4"
                                className="text-slate-200 dark:text-slate-800/80"
                                strokeWidth="1"
                              />
                              <text
                                x="42"
                                y={y + 3}
                                textAnchor="end"
                                className="fill-slate-400 dark:fill-slate-500 font-mono text-xs font-bold"
                              >
                                {val}
                              </text>
                            </g>
                          );
                        })}

                        {/* Baseline Rule */}
                        <line
                          x1="50"
                          y1={baselineY}
                          x2={lineSvgWidth - 20}
                          y2={baselineY}
                          stroke="currentColor"
                          strokeWidth="1.5"
                          className="text-slate-200 dark:text-slate-700/80"
                        />

                        {/* Filled Area below the Total curve */}
                        {svgLinePoints.areaD && (
                          <path d={svgLinePoints.areaD} fill="url(#warmAmberAreaGrad)" />
                        )}

                        {/* Filled Area below the Tally Flagged curve */}
                        {tallyOverlayVisible && svgLinePoints.tallyAreaD && (
                          <path d={svgLinePoints.tallyAreaD} fill="url(#tallyRoseAreaGrad)" />
                        )}

                        {/* Main Total Trajectory Curve Line */}
                        {svgLinePoints.pathD && (
                          <path
                            d={svgLinePoints.pathD}
                            fill="none"
                            stroke="url(#warmAmberLineGrad)"
                            strokeWidth="3.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="transition-all duration-300"
                          />
                        )}

                        {/* Tally Flagged Indicator Curve Line */}
                        {tallyOverlayVisible && svgLinePoints.tallyPathD && (
                          <path
                            d={svgLinePoints.tallyPathD}
                            fill="none"
                            stroke="url(#tallyRoseLineGrad)"
                            strokeWidth="3"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="transition-all duration-300"
                          />
                        )}

                    {/* Interactive Data Point Nodes */}
                    {svgLinePoints.points.map((p, idx) => {
                      const tp = svgLinePoints.tallyPoints[idx];
                      const isHovered = hoveredLinePoint?.date === p.data.date;
                      const availableWidth = lineSvgWidth - 85;
                      const colWidth = availableWidth / dailyData.length;
                      const tallyLabelBelow = tp && Math.abs(tp.y - p.y) < 30 && tp.y + 20 < baselineY;

                      return (
                        <g
                          key={p.data.date}
                          onMouseEnter={(e) => {
                            const rect = lineChartContainerRef.current?.getBoundingClientRect();
                            if (rect) {
                              setLineTooltipPos({
                                x: e.clientX - rect.left,
                                y: e.clientY - rect.top,
                              });
                            }
                            setHoveredLinePoint({
                              date: p.data.date,
                              total: p.data.total,
                              cumulative: p.data.cumulative,
                              flagged: p.data.flagged,
                              flaggedCumulative: p.data.flaggedCumulative,
                              bothMatched: p.data.bothMatched,
                              consigneeOnly: p.data.consigneeOnly,
                              rate: p.data.avgConfidence,
                            });
                          }}
                          onMouseMove={(e) => {
                            const rect = lineChartContainerRef.current?.getBoundingClientRect();
                            if (rect) {
                              setLineTooltipPos({
                                x: e.clientX - rect.left,
                                y: e.clientY - rect.top,
                              });
                            }
                          }}
                          onMouseLeave={() => setHoveredLinePoint(null)}
                          className="cursor-pointer"
                        >
                          {/* Invisible full-height hit area for effortless hover detection */}
                          <rect
                            x={p.x - colWidth / 2}
                            y="20"
                            width={colWidth}
                            height={baselineY + 40}
                            fill="transparent"
                          />

                          {/* Vertical crosshair connector on hover */}
                          {isHovered && (
                            <line
                              x1={p.x}
                              y1={p.y}
                              x2={p.x}
                              y2={baselineY}
                              stroke="currentColor"
                              strokeDasharray="3 3"
                              strokeWidth="1.25"
                              className="text-slate-400/70 dark:text-slate-500/70 pointer-events-none"
                            />
                          )}

                          {/* Professional Motion Graphic Interactive Beacon on Hover (Total) */}
                          {isHovered && (
                            <g className="pointer-events-none">
                              <circle
                                cx={p.x}
                                cy={p.y}
                                r="15"
                                fill="url(#amberNodeAura)"
                                className="animate-pulse"
                              />
                              <circle
                                cx={p.x}
                                cy={p.y}
                                r="9.5"
                                fill="none"
                                stroke="#f59e0b"
                                strokeWidth="1.25"
                                strokeOpacity="0.5"
                              />
                              <g className="animate-in fade-in zoom-in-95 duration-150">
                                <rect
                                  x={p.x - 20}
                                  y={p.y - 32}
                                  width="40"
                                  height="20"
                                  rx="6"
                                  className="fill-white dark:fill-[#070c18] stroke stroke-amber-500/50 dark:stroke-amber-500/60 shadow-md"
                                />
                                <polygon
                                  points={`${p.x - 4},${p.y - 12} ${p.x + 4},${p.y - 12} ${p.x},${p.y - 8}`}
                                  className="fill-white dark:fill-[#070c18]"
                                />
                                <text
                                  x={p.x}
                                  y={p.y - 18}
                                  textAnchor="middle"
                                  className="font-mono text-[11px] font-black fill-amber-600 dark:fill-amber-400 select-none tracking-tight"
                                >
                                  {trajectoryMode === 'cumulative' ? p.data.cumulative : p.data.total}
                                </text>
                              </g>
                            </g>
                          )}

                          {/* Hover Beacon for Tally Flagged Node */}
                          {isHovered && tallyOverlayVisible && tp && (
                            <g className="pointer-events-none">
                              <circle
                                cx={tp.x}
                                cy={tp.y}
                                r="13"
                                fill="url(#tallyNodeAura)"
                                className="animate-pulse"
                              />
                              <circle
                                cx={tp.x}
                                cy={tp.y}
                                r="8.5"
                                fill="none"
                                stroke="#f43f5e"
                                strokeWidth="1.25"
                                strokeOpacity="0.55"
                              />
                              <g className="animate-in fade-in zoom-in-95 duration-150">
                                <rect
                                  x={tp.x - 22}
                                  y={Math.abs(tp.y - p.y) < 38 ? tp.y + 12 : tp.y - 31}
                                  width="44"
                                  height="19"
                                  rx="6"
                                  className="fill-white dark:fill-[#070c18] stroke stroke-rose-500/60 shadow-md"
                                />
                                <text
                                  x={tp.x}
                                  y={Math.abs(tp.y - p.y) < 38 ? tp.y + 25 : tp.y - 18}
                                  textAnchor="middle"
                                  className="font-mono text-[11px] font-black fill-rose-600 dark:fill-rose-400 select-none tracking-tight"
                                >
                                  {trajectoryMode === 'cumulative' ? p.data.flaggedCumulative : p.data.flagged}
                                </text>
                              </g>
                            </g>
                          )}

                          {/* Clean Node Point (Amber Total) */}
                          <circle
                            cx={p.x}
                            cy={p.y}
                            r={isHovered ? 6 : 4}
                            fill={isHovered ? '#f59e0b' : '#ffffff'}
                            stroke="#f59e0b"
                            strokeWidth={isHovered ? 2.5 : 2}
                            filter={isHovered ? 'url(#amberPointGlow)' : undefined}
                            className="transition-all duration-200 ease-out"
                          />

                          {isHovered && (
                            <circle
                              cx={p.x}
                              cy={p.y}
                              r="2"
                              fill="#ffffff"
                              className="pointer-events-none"
                            />
                          )}

                          {/* Tally Flagged Node Dot */}
                          {tallyOverlayVisible && tp && (
                            <>
                              <circle
                                cx={tp.x}
                                cy={tp.y}
                                r={isHovered ? 5.5 : 3.8}
                                fill={isHovered ? '#f43f5e' : '#ffffff'}
                                stroke="#f43f5e"
                                strokeWidth={isHovered ? 2.5 : 2}
                                filter={isHovered ? 'url(#tallyPointGlow)' : undefined}
                                className="transition-all duration-200 ease-out"
                              />
                              {isHovered && (
                                <circle
                                  cx={tp.x}
                                  cy={tp.y}
                                  r="1.8"
                                  fill="#ffffff"
                                  className="pointer-events-none"
                                />
                              )}
                            </>
                          )}

                          {/* Top value badge on point (resting non-hovered state) */}
                          {!isHovered && idx % Math.ceil(dailyData.length / 8) === 0 && (
                            <>
                              <text
                                x={p.x}
                                y={p.y - 10}
                                textAnchor="middle"
                                className="font-mono text-xs font-bold transition-all select-none fill-amber-600/80 dark:fill-amber-400/80"
                              >
                                {trajectoryMode === 'cumulative' ? p.data.cumulative : p.data.total}
                              </text>
                              {tallyOverlayVisible && tp && (
                                <text
                                  x={tp.x}
                                  y={tallyLabelBelow ? tp.y + 17 : tp.y - 9}
                                  textAnchor="middle"
                                  className="font-mono text-[11px] font-bold transition-all select-none fill-rose-600 dark:fill-rose-400"
                                >
                                  {trajectoryMode === 'cumulative' ? p.data.flaggedCumulative : p.data.flagged}
                                </text>
                              )}
                            </>
                          )}

                          {/* X-axis date text */}
                          {(() => {
                            const smartDate = formatSmartAxisDate(
                              p.data.date,
                              idx,
                              svgLinePoints.points.map((pt) => pt.data.date)
                            );
                            return (
                              <text
                                x={p.x}
                                y={baselineY + 24}
                                textAnchor="middle"
                                className={cn(
                                  'text-xs font-bold transition-all select-none',
                                  isHovered
                                    ? 'fill-amber-500 font-extrabold text-[13px]'
                                    : smartDate.monthPart
                                    ? 'fill-amber-600 dark:fill-amber-400 font-extrabold'
                                    : 'fill-slate-600 dark:fill-slate-300'
                                )}
                              >
                                {smartDate.monthPart ? `${smartDate.monthPart} ${smartDate.dayPart}` : smartDate.dayPart}
                              </text>
                            );
                          })()}
                        </g>
                      );
                    })}
                  </svg>
                </div>
              );
            })()}
          </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ========================================================
           TELEMETRY ROW 2: DAILY CUSDEC ENTRY BAR GRAPH (REDUCED WIDTH) + PIE CHART (TO THE RIGHT)
           ======================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
        {/* Left: Daily CusDec Entry Volume Chart (Reduced Width: lg:col-span-2) */}
        <Card className="lg:col-span-2 rounded-3xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] shadow-sm overflow-hidden flex flex-col">
          <CardHeader className="p-6 border-b border-slate-100 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-cyan-500" />
                <CardTitle className="text-lg font-extrabold text-slate-900 dark:text-white">
                  Daily CusDec Entry Volume Chart
                </CardTitle>
              </div>
              <CardDescription className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Visualizes daily customs declarations entry counts and cargo intake velocity over time.
              </CardDescription>
            </div>

            <div className="flex items-center gap-4 text-xs font-medium">
              <div className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm bg-gradient-to-t from-cyan-600 to-sky-400 inline-block shadow-xs" />
                <span className="text-slate-700 dark:text-slate-300 font-semibold">
                  Daily CusDec Declarations
                </span>
              </div>
              {metrics.peakDay.total > 0 && (
                <Badge variant="outline" className="text-xs font-mono border-cyan-500/30 text-cyan-600 dark:text-cyan-400">
                  Peak Day: {metrics.peakDay.total} docs ({formatDayLabel(metrics.peakDay.date)})
                </Badge>
              )}
            </div>
          </CardHeader>

          {/* Mini Summary Telemetry KPIs Row - Fills vertical void with high-value operational stats */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 px-6 pt-5 pb-1">
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800/80">
              <div className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Filtered Volume</div>
              <div className="text-lg font-extrabold text-slate-900 dark:text-white mt-0.5">
                {metrics.total} <span className="text-[10px] font-normal text-slate-400">docs</span>
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800/80">
              <div className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Avg Daily Rate</div>
              <div className="text-lg font-extrabold text-cyan-600 dark:text-cyan-400 mt-0.5">
                {metrics.avgDailyVolume} <span className="text-[10px] font-normal text-slate-400">/day</span>
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800/80">
              <div className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Active Intake Days</div>
              <div className="text-lg font-extrabold text-slate-900 dark:text-white mt-0.5">
                {metrics.activeDaysCount} <span className="text-[10px] font-normal text-slate-400">days</span>
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800/80">
              <div className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Peak Intake Day</div>
              <div className="text-lg font-extrabold text-emerald-600 dark:text-emerald-400 mt-0.5">
                {metrics.peakDay.total} <span className="text-[10px] font-normal text-slate-400">docs</span>
              </div>
            </div>
          </div>

          <CardContent className="p-6 pt-3 flex-1 flex flex-col justify-center">
            {dailyData.length === 0 ? (
              <div className="py-16 text-center space-y-3">
                <Calendar className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto" />
                <p className="text-sm font-semibold text-slate-600 dark:text-slate-400">
                  No declarations recorded within the selected date window ({startDate} to {endDate}).
                </p>
              </div>
            ) : (
              <div
                ref={barChartContainerRef}
                className="relative overflow-visible"
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setBarTooltipPos({
                    x: e.clientX - rect.left,
                    y: e.clientY - rect.top,
                  });
                }}
                onMouseLeave={() => {
                  setHoveredBarData(null);
                  setBarTooltipPos(null);
                }}
              >
                {/* Dynamic Near-Cursor Floating Tooltip Card */}
                {hoveredBarData && (
                  <div
                    style={getDynamicTooltipStyle(barTooltipPos, barChartContainerRef)}
                    className="p-3.5 rounded-2xl bg-white/95 dark:bg-[#070b14]/95 text-slate-900 dark:text-white border border-cyan-500/30 dark:border-cyan-500/40 shadow-xl shadow-slate-900/10 dark:shadow-2xl dark:shadow-cyan-500/10 backdrop-blur-md text-xs space-y-1.5 w-[230px] select-none pointer-events-none transition-all"
                  >
                    <div className="font-extrabold text-slate-900 dark:text-cyan-400 text-sm flex items-center justify-between gap-2">
                      <span className="truncate">{formatDateDisplay(hoveredBarData.date)}</span>
                      <Badge className="bg-cyan-100 dark:bg-cyan-500/20 text-cyan-800 dark:text-cyan-300 border border-cyan-300/60 dark:border-cyan-500/30 text-[10px] font-mono shrink-0">
                        {hoveredBarData.total} Ingested
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-700 dark:text-slate-300 pt-1 border-t border-slate-200/80 dark:border-slate-800/80">
                      <span className="text-slate-500 dark:text-slate-400">Cumulative to Date:</span>
                      <strong className="text-cyan-600 dark:text-cyan-300 font-mono font-bold">{hoveredBarData.cumulative} docs</strong>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-700 dark:text-slate-300">
                      <span className="text-slate-500 dark:text-slate-400">Day Delta:</span>
                      <span className={cn('font-bold font-mono', hoveredBarData.dayDelta >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400')}>
                        {hoveredBarData.dayDelta >= 0 ? `+${hoveredBarData.dayDelta}` : hoveredBarData.dayDelta} vs prev day
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-700 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800/40">
                      <span>Mean Accuracy:</span>
                      <strong className="text-emerald-600 dark:text-emerald-400 font-mono font-bold">{hoveredBarData.avgConfidence}%</strong>
                    </div>
                  </div>
                )}

                {/* Responsive SVG Chart with Bold Proportional Height and Large Bars */}
                <div className="w-full overflow-x-auto pb-1">
                  {(() => {
                    const chartSvgWidth = Math.max(1050, 90 + dailyData.length * 42);
                    const chartSvgHeight = 360;
                    const baselineY = 290;
                    const topGuideY = 40;
                    const maxBarHeight = 240;

                    return (
                      <div style={{ minWidth: dailyData.length > 20 ? `${chartSvgWidth}px` : '100%' }}>
                        <svg
                          viewBox={`0 0 ${chartSvgWidth} ${chartSvgHeight}`}
                          className="w-full h-[360px] sm:h-[400px] select-none"
                        >
                          <defs>
                            <linearGradient id="solidCyanBarGrad" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#38bdf8" />
                              <stop offset="100%" stopColor="#0284c7" />
                            </linearGradient>
                            <linearGradient id="solidCyanBarGradHover" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#67e8f9" />
                              <stop offset="100%" stopColor="#06b6d4" />
                            </linearGradient>
                            <filter id="cyanGlow" x="-30%" y="-30%" width="160%" height="160%">
                              <feDropShadow dx="0" dy="4" stdDeviation="6" floodColor="#0284c7" floodOpacity="0.45" />
                            </filter>
                          </defs>

                          {/* Horizontal Guide Lines */}
                          {[0, 0.25, 0.5, 0.75, 1].map((pct, idx) => {
                            const y = baselineY - pct * (baselineY - topGuideY);
                            const val = Math.round(maxDayTotal * pct);
                            return (
                              <g key={idx}>
                                <line
                                  x1="52"
                                  y1={y}
                                  x2={chartSvgWidth - 20}
                                  y2={y}
                                  stroke="currentColor"
                                  strokeDasharray="4 4"
                                  className="text-slate-200 dark:text-slate-800/80"
                                  strokeWidth="1"
                                />
                                <text
                                  x="44"
                                  y={y + 4}
                                  textAnchor="end"
                                  className="fill-slate-400 dark:fill-slate-500 font-mono text-xs font-bold"
                                >
                                  {val}
                                </text>
                              </g>
                            );
                          })}

                          {/* Baseline Rule */}
                          <line
                            x1="52"
                            y1={baselineY}
                            x2={chartSvgWidth - 20}
                            y2={baselineY}
                            stroke="currentColor"
                            strokeWidth="1.5"
                            className="text-slate-200 dark:text-slate-700/80"
                          />

                          {/* Unified Daily Bar Columns */}
                          {dailyData.map((d, index) => {
                            const availableWidth = chartSvgWidth - 85;
                            const colWidth = availableWidth / dailyData.length;
                            const colCenterX = 60 + index * colWidth + colWidth / 2;

                            const isHovered = hoveredBarData?.date === d.date;
                            const barWidth = Math.min(36, Math.max(22, colWidth * 0.65));
                            const barHeight = Math.max(12, (d.total / maxDayTotal) * maxBarHeight);
                            const barY = baselineY - barHeight;

                            return (
                              <g
                                key={d.date}
                                onMouseEnter={(e) => {
                                  const rect = barChartContainerRef.current?.getBoundingClientRect();
                                  if (rect) {
                                    setBarTooltipPos({
                                      x: e.clientX - rect.left,
                                      y: e.clientY - rect.top,
                                    });
                                  }
                                  setHoveredBarData({
                                    date: d.date,
                                    total: d.total,
                                    cumulative: d.cumulative,
                                    dayDelta: d.dayDelta,
                                    avgConfidence: d.avgConfidence,
                                  });
                                }}
                                onMouseMove={(e) => {
                                  const rect = barChartContainerRef.current?.getBoundingClientRect();
                                  if (rect) {
                                    setBarTooltipPos({
                                      x: e.clientX - rect.left,
                                      y: e.clientY - rect.top,
                                    });
                                  }
                                }}
                                onMouseLeave={() => setHoveredBarData(null)}
                                className="cursor-pointer transition-all"
                              >
                                {/* Invisible full-height hit area for seamless hovering */}
                                <rect
                                  x={colCenterX - colWidth / 2}
                                  y="20"
                                  width={colWidth}
                                  height={baselineY + 50}
                                  fill="transparent"
                                />

                                {/* Hover highlight column */}
                                {isHovered && (
                                  <rect
                                    x={colCenterX - colWidth / 2 + 2}
                                    y={topGuideY - 10}
                                    width={colWidth - 4}
                                    height={baselineY - topGuideY + 15}
                                    rx="8"
                                    className="fill-cyan-500/10 dark:fill-cyan-500/15"
                                  />
                                )}

                                {/* Solid Bar */}
                                <rect
                                  x={colCenterX - barWidth / 2}
                                  y={barY}
                                  width={barWidth}
                                  height={barHeight}
                                  rx="7"
                                  fill={isHovered ? 'url(#solidCyanBarGradHover)' : 'url(#solidCyanBarGrad)'}
                                  filter={isHovered ? 'url(#cyanGlow)' : undefined}
                                  className={cn(
                                    'transition-all duration-200',
                                    isHovered ? 'opacity-100 scale-y-102' : 'opacity-90 hover:opacity-100'
                                  )}
                                />

                                {/* Count Label on Top */}
                                <text
                                  x={colCenterX}
                                  y={barY - 8}
                                  textAnchor="middle"
                                  className={cn(
                                    'font-mono text-xs font-black transition-all',
                                    isHovered
                                      ? 'fill-cyan-400 text-sm font-black'
                                      : 'fill-slate-800 dark:fill-slate-200'
                                  )}
                                >
                                  {d.total}
                                </text>

                                {/* X-Axis Date Label */}
                                {(() => {
                                  const smartDate = formatSmartAxisDate(
                                    d.date,
                                    index,
                                    dailyData.map((item) => item.date)
                                  );
                                  return (
                                    <text
                                      x={colCenterX}
                                      y={baselineY + 24}
                                      textAnchor="middle"
                                      className={cn(
                                        'text-xs font-bold transition-all select-none',
                                        isHovered
                                          ? 'fill-cyan-500 font-extrabold text-[13px]'
                                          : smartDate.monthPart
                                          ? 'fill-cyan-600 dark:fill-cyan-400 font-extrabold'
                                          : 'fill-slate-600 dark:fill-slate-300'
                                      )}
                                    >
                                      {smartDate.monthPart ? `${smartDate.monthPart} ${smartDate.dayPart}` : smartDate.dayPart}
                                    </text>
                                  );
                                })()}
                                <text
                                  x={colCenterX}
                                  y={baselineY + 42}
                                  textAnchor="middle"
                                  className={cn(
                                    'text-[10px] font-mono font-bold transition-all select-none',
                                    isHovered
                                      ? 'fill-emerald-400 font-extrabold text-[11px]'
                                      : 'fill-emerald-600 dark:fill-emerald-400'
                                  )}
                                >
                                  {d.avgConfidence}%
                                </text>
                              </g>
                            );
                          })}
                        </svg>
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Right: Cargo Commodity Category Distribution Pie Chart (lg:col-span-1) */}
        <Card className="lg:col-span-1 rounded-3xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] shadow-sm p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <PieChartIcon className="w-5 h-5 text-cyan-500" />
                <div>
                  <CardTitle className="text-base font-extrabold text-slate-900 dark:text-white">
                    Cargo Category Share
                  </CardTitle>
                  <CardDescription className="text-[11px] text-slate-500 dark:text-slate-400">
                    Commodity &amp; tariff distribution
                  </CardDescription>
                </div>
              </div>

              {/* View Mode Toggle */}
              <div className="flex items-center rounded-xl bg-slate-100 dark:bg-slate-800/80 p-0.5 border border-slate-200 dark:border-slate-700/60 text-[10px]">
                <button
                  type="button"
                  onClick={() => setPieMode('commodity')}
                  className={cn(
                    'px-2 py-0.5 rounded-lg font-semibold transition-all cursor-pointer',
                    pieMode === 'commodity'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  )}
                  title="Breakdown by Cargo Commodity Classification"
                >
                  Commodity
                </button>
                <button
                  type="button"
                  onClick={() => setPieMode('fidelity')}
                  className={cn(
                    'px-2 py-0.5 rounded-lg font-semibold transition-all cursor-pointer',
                    pieMode === 'fidelity'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  )}
                  title="Breakdown by OCR Fidelity Precision Tiers"
                >
                  Fidelity
                </button>
              </div>
            </div>

            {/* SVG Donut / Pie Chart */}
            <div className="py-2 flex flex-col items-center justify-center relative">
              <svg viewBox="0 0 200 200" className="w-44 h-44 select-none">
                {/* Background Ring Track */}
                <circle
                  cx="100"
                  cy="100"
                  r="62"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="20"
                  className="text-slate-100 dark:text-slate-800/60"
                />

                {/* Slices / Segments */}
                {pieSegments.map((seg) => {
                  const isHovered = hoveredPieLabel === seg.label;
                  return (
                    <circle
                      key={seg.label}
                      cx="100"
                      cy="100"
                      r="62"
                      fill="none"
                      stroke={seg.color}
                      strokeWidth={isHovered ? 26 : 20}
                      strokeDasharray={`${seg.dash} ${seg.gap}`}
                      strokeDashoffset={-seg.offset}
                      transform="rotate(-90 100 100)"
                      onMouseEnter={() => setHoveredPieLabel(seg.label)}
                      onMouseLeave={() => setHoveredPieLabel(null)}
                      className="cursor-pointer transition-all duration-200"
                      style={{
                        filter: isHovered ? `drop-shadow(0px 0px 6px ${seg.color})` : undefined,
                      }}
                    />
                  );
                })}

                {/* Center Content */}
                <text
                  x="100"
                  y="94"
                  textAnchor="middle"
                  className="font-extrabold font-mono text-2xl fill-slate-900 dark:fill-white"
                >
                  {hoveredPieLabel
                    ? pieSegments.find((s) => s.label === hoveredPieLabel)?.count || metrics.total
                    : metrics.total}
                </text>
                <text
                  x="100"
                  y="112"
                  textAnchor="middle"
                  className="text-[10px] font-semibold fill-slate-500 dark:fill-slate-400"
                >
                  {hoveredPieLabel
                    ? `${pieSegments.find((s) => s.label === hoveredPieLabel)?.percent}% share`
                    : 'Total Filings'}
                </text>
                <text
                  x="100"
                  y="126"
                  textAnchor="middle"
                  className="text-[9px] font-mono fill-cyan-500 font-bold"
                >
                  {hoveredPieLabel || 'All Categories'}
                </text>
              </svg>
            </div>

            {/* Category Breakdown Legend */}
            <div className="space-y-1 mt-1">
              {pieSegments.map((seg) => {
                const isHovered = hoveredPieLabel === seg.label;
                return (
                  <div
                    key={seg.label}
                    onMouseEnter={() => setHoveredPieLabel(seg.label)}
                    onMouseLeave={() => setHoveredPieLabel(null)}
                    className={cn(
                      'px-2.5 py-1.5 rounded-xl transition-all cursor-pointer space-y-1',
                      isHovered
                        ? 'bg-slate-100 dark:bg-slate-800/80 shadow-xs'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    )}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2 truncate max-w-[65%]">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: seg.color }}
                        />
                        <span className="font-semibold text-slate-800 dark:text-slate-200 truncate text-[11px]">
                          {seg.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 font-mono text-[11px] shrink-0">
                        <span className="text-slate-500 dark:text-slate-400 font-bold">
                          {seg.count} docs
                        </span>
                        <Badge
                          variant="outline"
                          className="text-[10px] px-1 py-0 border-transparent bg-slate-100 dark:bg-slate-800 font-bold"
                        >
                          {seg.percent}%
                        </Badge>
                      </div>
                    </div>
                    <Progress
                      value={seg.percent}
                      className="h-1 bg-slate-100 dark:bg-slate-800"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>Primary Share:</span>
            <strong className="text-cyan-500 font-bold">
              {pieSegments[0]?.label || 'General Cargo'} ({pieSegments[0]?.percent || 0}%)
            </strong>
          </div>
        </Card>
      </div>

      {/* ========================================================
           TELEMETRY ROW 3: WEEKLY VOLUME GRAPH & MONTHLY COMPARISON GRAPH
           ======================================================== */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-stretch">
        {/* Left: Weekly CusDec Volume Graph */}
        <Card className="rounded-3xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] shadow-sm overflow-hidden flex flex-col">
          <CardHeader className="p-6 border-b border-slate-100 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <CalendarDays className="w-5 h-5 text-indigo-500" />
                <CardTitle className="text-lg font-extrabold text-slate-900 dark:text-white">
                  Weekly CusDec Volume Graph
                </CardTitle>
              </div>
              <CardDescription className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                ISO week-by-week (Mon–Sun) volume velocity, Tally flagged entries &amp; week-over-week growth
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {weeklyMetrics.peakWeek.total > 0 && (
                <Badge variant="outline" className="text-xs font-mono border-indigo-500/35 text-indigo-600 dark:text-indigo-400 bg-indigo-500/10">
                  Peak: {weeklyMetrics.peakWeek.total} ({weeklyMetrics.peakWeek.weekLabel})
                </Badge>
              )}
            </div>
          </CardHeader>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 px-6 pt-5 pb-2">
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800/80">
              <div className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Active Weeks</div>
              <div className="text-lg font-extrabold text-slate-900 dark:text-white mt-0.5">
                {weeklyMetrics.activeWeeks} <span className="text-[10px] font-normal text-slate-400">wks</span>
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800/80">
              <div className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Avg / Week</div>
              <div className="text-lg font-extrabold text-indigo-600 dark:text-indigo-400 mt-0.5">
                ~{weeklyMetrics.avgWeeklyVolume} <span className="text-[10px] font-normal text-slate-400">/wk</span>
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800/80">
              <div className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Peak Week</div>
              <div className="text-lg font-extrabold text-cyan-600 dark:text-cyan-400 mt-0.5">
                {weeklyMetrics.peakWeek.total} <span className="text-[10px] font-normal text-slate-400">docs</span>
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800/80">
              <div className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Latest WoW</div>
              <div
                className={cn(
                  'text-lg font-extrabold mt-0.5 font-mono',
                  (weeklyMetrics.latestWeek?.weekDeltaPct ?? 0) >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                )}
              >
                {weeklyMetrics.activeWeeks > 1 && weeklyMetrics.latestWeek
                  ? `${weeklyMetrics.latestWeek.weekDeltaPct >= 0 ? '+' : ''}${weeklyMetrics.latestWeek.weekDeltaPct}%`
                  : 'Baseline'}
              </div>
            </div>
          </div>

          <CardContent className="p-6 pt-3 flex-1 flex flex-col justify-center">
            {weeklyData.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <Calendar className="w-9 h-9 text-slate-300 dark:text-slate-700 mx-auto" />
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  No weekly declaration buckets found in this date range.
                </p>
              </div>
            ) : (
              <div
                ref={weeklyChartContainerRef}
                className="relative overflow-visible"
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setWeeklyTooltipPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
                }}
                onMouseLeave={() => {
                  setHoveredWeekData(null);
                  setWeeklyTooltipPos(null);
                }}
              >
                {/* Compact Legend */}
                <div className="flex flex-wrap items-center gap-4 mb-2 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-gradient-to-t from-indigo-600 to-violet-400 inline-block" />
                    <span className="font-semibold text-slate-700 dark:text-slate-300">Weekly Volume</span>
                  </div>
                  {tallyOverlayVisible && (
                    <div className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-gradient-to-t from-rose-600 to-fuchsia-400 inline-block" />
                      <span className="font-semibold text-rose-600 dark:text-rose-400">Tally Flagged</span>
                    </div>
                  )}
                  <div className="flex items-center gap-1.5">
                    <span className="w-3.5 h-0.5 rounded-full bg-cyan-400 inline-block" />
                    <span className="font-semibold text-cyan-600 dark:text-cyan-400">Trend Trajectory</span>
                  </div>
                </div>

                {/* Cursor Tooltip */}
                {hoveredWeekData && (
                  <div
                    style={getDynamicTooltipStyle(weeklyTooltipPos, weeklyChartContainerRef)}
                    className="p-3.5 rounded-2xl bg-white/95 dark:bg-[#070b14]/95 text-slate-900 dark:text-white border border-indigo-500/35 shadow-xl backdrop-blur-md text-xs space-y-1.5 w-[250px] select-none pointer-events-none"
                  >
                    <div className="font-extrabold text-indigo-600 dark:text-indigo-400 text-sm flex items-center justify-between gap-2">
                      <span className="truncate">{hoveredWeekData.weekLabel}</span>
                      <Badge className="bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 text-[10px] font-mono">
                        {hoveredWeekData.total} docs
                      </Badge>
                    </div>
                    <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                      {hoveredWeekData.startDate} to {hoveredWeekData.endDate} ({hoveredWeekData.activeDays} active days)
                    </div>
                    <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-200/70 dark:border-slate-800/70">
                      <span className="text-slate-500 dark:text-slate-400">Daily Pace:</span>
                      <strong className="font-mono text-cyan-600 dark:text-cyan-400">{hoveredWeekData.avgPerActiveDay} docs/day</strong>
                    </div>
                    {tallyOverlayVisible && (
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-rose-600 dark:text-rose-400 font-semibold">Tally Flagged:</span>
                        <strong className="font-mono text-rose-600 dark:text-rose-300">
                          {hoveredWeekData.flagged} ({hoveredWeekData.total > 0 ? Math.round((hoveredWeekData.flagged / hoveredWeekData.total) * 100) : 0}%)
                        </strong>
                      </div>
                    )}
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-500 dark:text-slate-400">WoW Delta:</span>
                      <strong className={cn('font-mono', hoveredWeekData.weekDelta >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400')}>
                        {hoveredWeekData.weekDelta >= 0 ? `+${hoveredWeekData.weekDelta}` : hoveredWeekData.weekDelta} ({hoveredWeekData.weekDeltaPct >= 0 ? '+' : ''}{hoveredWeekData.weekDeltaPct}%)
                      </strong>
                    </div>
                  </div>
                )}

                <div className="w-full overflow-x-auto pb-1">
                  {(() => {
                    const svgW = Math.max(620, 80 + weeklyData.length * 76);
                    const svgH = 290;
                    const baseY = 225;
                    const topY = 36;
                    const maxBarH = baseY - topY;
                    const availW = svgW - 80;
                    const colW = availW / weeklyData.length;

                    const linePts = weeklyData.map((w, idx) => {
                      const cx = 56 + idx * colW + colW / 2;
                      const cy = baseY - (w.total / weeklyMetrics.maxWeekTotal) * maxBarH;
                      return { cx, cy };
                    });
                    let trendD = '';
                    if (linePts.length === 1) {
                      trendD = `M ${linePts[0].cx - 24} ${linePts[0].cy} L ${linePts[0].cx + 24} ${linePts[0].cy}`;
                    } else if (linePts.length > 1) {
                      trendD = `M ${linePts[0].cx} ${linePts[0].cy}`;
                      for (let i = 0; i < linePts.length - 1; i++) {
                        const midX = (linePts[i].cx + linePts[i + 1].cx) / 2;
                        trendD += ` C ${midX} ${linePts[i].cy}, ${midX} ${linePts[i + 1].cy}, ${linePts[i + 1].cx} ${linePts[i + 1].cy}`;
                      }
                    }

                    return (
                      <div style={{ minWidth: weeklyData.length > 7 ? `${svgW}px` : '100%' }}>
                        <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-[290px] select-none">
                          <defs>
                            <linearGradient id="weeklyIndigoBarGrad" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#a78bfa" />
                              <stop offset="100%" stopColor="#4f46e5" />
                            </linearGradient>
                            <linearGradient id="weeklyTallyRoseBarGrad" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#fb7185" />
                              <stop offset="100%" stopColor="#d946ef" />
                            </linearGradient>
                            <filter id="indigoBarGlow" x="-30%" y="-30%" width="160%" height="160%">
                              <feDropShadow dx="0" dy="4" stdDeviation="5" floodColor="#6366f1" floodOpacity="0.45" />
                            </filter>
                          </defs>

                          {[0, 0.25, 0.5, 0.75, 1].map((pct, i) => {
                            const y = baseY - pct * maxBarH;
                            const val = Math.round(weeklyMetrics.maxWeekTotal * pct);
                            return (
                              <g key={i}>
                                <line
                                  x1="48"
                                  y1={y}
                                  x2={svgW - 18}
                                  y2={y}
                                  stroke="currentColor"
                                  strokeDasharray="4 4"
                                  className="text-slate-200 dark:text-slate-800/80"
                                  strokeWidth="1"
                                />
                                <text x="42" y={y + 3} textAnchor="end" className="fill-slate-400 dark:fill-slate-500 font-mono text-[11px] font-bold">
                                  {val}
                                </text>
                              </g>
                            );
                          })}

                          <line x1="48" y1={baseY} x2={svgW - 18} y2={baseY} stroke="currentColor" strokeWidth="1.5" className="text-slate-200 dark:text-slate-700/80" />

                          {weeklyData.map((w, idx) => {
                            const cx = 56 + idx * colW + colW / 2;
                            const isHovered = hoveredWeekData?.weekKey === w.weekKey;
                            const mainW = tallyOverlayVisible ? Math.min(28, Math.max(16, colW * 0.32)) : Math.min(38, Math.max(20, colW * 0.45));
                            const subW = Math.min(22, Math.max(12, colW * 0.24));
                            const mainH = Math.max(10, (w.total / weeklyMetrics.maxWeekTotal) * maxBarH);
                            const mainX = tallyOverlayVisible ? cx - mainW - 2 : cx - mainW / 2;
                            const mainY = baseY - mainH;
                            const subH = w.flagged > 0 ? Math.max(6, (w.flagged / weeklyMetrics.maxWeekTotal) * maxBarH) : 0;
                            const subX = cx + 2;
                            const subY = baseY - subH;

                            return (
                              <g
                                key={w.weekKey}
                                onMouseEnter={(e) => {
                                  const rect = weeklyChartContainerRef.current?.getBoundingClientRect();
                                  if (rect) setWeeklyTooltipPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
                                  setHoveredWeekData(w);
                                }}
                                onMouseMove={(e) => {
                                  const rect = weeklyChartContainerRef.current?.getBoundingClientRect();
                                  if (rect) setWeeklyTooltipPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
                                }}
                                onMouseLeave={() => setHoveredWeekData(null)}
                                className="cursor-pointer"
                              >
                                <rect x={cx - colW / 2} y="16" width={colW} height={baseY + 55} fill="transparent" />
                                {isHovered && (
                                  <rect
                                    x={cx - colW / 2 + 4}
                                    y={topY - 8}
                                    width={colW - 8}
                                    height={maxBarH + 12}
                                    rx="10"
                                    className="fill-indigo-500/10 dark:fill-indigo-500/15"
                                  />
                                )}

                                <rect
                                  x={mainX}
                                  y={mainY}
                                  width={mainW}
                                  height={mainH}
                                  rx="6"
                                  fill="url(#weeklyIndigoBarGrad)"
                                  filter={isHovered ? 'url(#indigoBarGlow)' : undefined}
                                  className={cn('transition-all duration-200', isHovered ? 'opacity-100' : 'opacity-90')}
                                />
                                <text
                                  x={mainX + mainW / 2}
                                  y={mainY - 7}
                                  textAnchor="middle"
                                  className="font-mono text-[11px] font-black fill-indigo-600 dark:fill-indigo-300"
                                >
                                  {w.total}
                                </text>

                                {tallyOverlayVisible && subH > 0 && (
                                  <>
                                    <rect
                                      x={subX}
                                      y={subY}
                                      width={subW}
                                      height={subH}
                                      rx="5"
                                      fill="url(#weeklyTallyRoseBarGrad)"
                                      className={cn('transition-all duration-200', isHovered ? 'opacity-100' : 'opacity-90')}
                                    />
                                    <text
                                      x={subX + subW / 2}
                                      y={subY - 6}
                                      textAnchor="middle"
                                      className="font-mono text-[10px] font-bold fill-rose-600 dark:fill-rose-400"
                                    >
                                      {w.flagged}
                                    </text>
                                  </>
                                )}

                                <text
                                  x={cx}
                                  y={baseY + 21}
                                  textAnchor="middle"
                                  className={cn(
                                    'text-[11px] font-extrabold select-none',
                                    isHovered ? 'fill-indigo-500' : 'fill-slate-800 dark:fill-slate-200'
                                  )}
                                >
                                  {w.weekKey.split('-')[1]}
                                </text>
                                <text x={cx} y={baseY + 36} textAnchor="middle" className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400 select-none">
                                  {w.shortLabel}
                                </text>
                                <text x={cx} y={baseY + 50} textAnchor="middle" className="text-[9.5px] font-mono font-bold fill-emerald-600 dark:fill-emerald-400 select-none">
                                  {w.activeDays}d · {w.avgConfidence}%
                                </text>
                              </g>
                            );
                          })}

                          {/* Weekly Trend Curve Overlay */}
                          {trendD && (
                            <path
                              d={trendD}
                              fill="none"
                              stroke="#22d3ee"
                              strokeWidth="2.25"
                              strokeDasharray="5 3"
                              strokeLinecap="round"
                              className="pointer-events-none opacity-85"
                            />
                          )}
                          {linePts.map((pt, idx) => (
                            <circle
                              key={`wk-dot-${idx}`}
                              cx={pt.cx}
                              cy={pt.cy}
                              r="3.5"
                              fill="#06b6d4"
                              stroke="#ffffff"
                              strokeWidth="1.5"
                              className="pointer-events-none"
                            />
                          ))}
                        </svg>
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Right: Monthly Comparison Graph */}
        <Card className="rounded-3xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] shadow-sm overflow-hidden flex flex-col">
          <CardHeader className="p-6 border-b border-slate-100 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-emerald-500" />
                <CardTitle className="text-lg font-extrabold text-slate-900 dark:text-white">
                  Monthly Volume Comparison Graph
                </CardTitle>
              </div>
              <CardDescription className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Month-over-month grouped comparison of declarations, Tally flagged count &amp; growth trajectory
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {metrics.latestMonth && (
                <Badge
                  variant="outline"
                  className={cn(
                    'text-xs font-mono',
                    metrics.latestMonth.isPositive
                      ? 'border-emerald-500/35 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10'
                      : 'border-rose-500/35 text-rose-600 dark:text-rose-400 bg-rose-500/10'
                  )}
                >
                  Latest MoM: {metrics.latestMonth.isPositive ? `+${metrics.latestMonth.deltaPct}%` : `${metrics.latestMonth.deltaPct}%`}
                </Badge>
              )}
            </div>
          </CardHeader>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 px-6 pt-5 pb-2">
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800/80">
              <div className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Months</div>
              <div className="text-lg font-extrabold text-slate-900 dark:text-white mt-0.5">
                {monthlyTelemetry.length} <span className="text-[10px] font-normal text-slate-400">tracked</span>
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800/80">
              <div className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Avg / Month</div>
              <div className="text-lg font-extrabold text-emerald-600 dark:text-emerald-400 mt-0.5">
                ~{monthlyTelemetry.length > 0 ? (records.length / monthlyTelemetry.length).toFixed(0) : 0} <span className="text-[10px] font-normal text-slate-400">/mo</span>
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800/80">
              <div className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Peak Month</div>
              <div className="text-lg font-extrabold text-cyan-600 dark:text-cyan-400 mt-0.5">
                {monthlyTelemetry.length > 0 ? Math.max(...monthlyTelemetry.map((m) => m.count)) : 0} <span className="text-[10px] font-normal text-slate-400">docs</span>
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800/80">
              <div className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Latest Vol</div>
              <div className="text-lg font-extrabold text-slate-900 dark:text-white mt-0.5">
                {metrics.latestMonth?.count || 0} <span className="text-[10px] font-normal text-slate-400">docs</span>
              </div>
            </div>
          </div>

          <CardContent className="p-6 pt-3 flex-1 flex flex-col justify-center">
            {monthlyTelemetry.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <Calendar className="w-9 h-9 text-slate-300 dark:text-slate-700 mx-auto" />
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  No monthly comparison records available yet.
                </p>
              </div>
            ) : (
              <div
                ref={monthlyChartContainerRef}
                className="relative overflow-visible"
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setMonthlyTooltipPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
                }}
                onMouseLeave={() => {
                  setHoveredMonthData(null);
                  setMonthlyTooltipPos(null);
                }}
              >
                {/* Compact Legend */}
                <div className="flex flex-wrap items-center gap-4 mb-2 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-gradient-to-t from-teal-600 to-emerald-400 inline-block" />
                    <span className="font-semibold text-slate-700 dark:text-slate-300">Monthly Volume</span>
                  </div>
                  {tallyOverlayVisible && (
                    <div className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-gradient-to-t from-rose-600 to-fuchsia-400 inline-block" />
                      <span className="font-semibold text-rose-600 dark:text-rose-400">Tally Flagged</span>
                    </div>
                  )}
                  <div className="flex items-center gap-1.5">
                    <span className="w-3.5 h-0.5 rounded-full bg-amber-400 inline-block" />
                    <span className="font-semibold text-amber-600 dark:text-amber-400">MoM Comparison Curve</span>
                  </div>
                </div>

                {/* Cursor Tooltip */}
                {hoveredMonthData && (
                  <div
                    style={getDynamicTooltipStyle(monthlyTooltipPos, monthlyChartContainerRef)}
                    className="p-3.5 rounded-2xl bg-white/95 dark:bg-[#070b14]/95 text-slate-900 dark:text-white border border-emerald-500/35 shadow-xl backdrop-blur-md text-xs space-y-1.5 w-[250px] select-none pointer-events-none"
                  >
                    <div className="font-extrabold text-emerald-600 dark:text-emerald-400 text-sm flex items-center justify-between gap-2">
                      <span className="truncate">{hoveredMonthData.label}</span>
                      <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[10px] font-mono">
                        {hoveredMonthData.count} docs
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-200/70 dark:border-slate-800/70">
                      <span className="text-slate-500 dark:text-slate-400">Total Share:</span>
                      <strong className="font-mono text-cyan-600 dark:text-cyan-400">{hoveredMonthData.sharePct}%</strong>
                    </div>
                    {tallyOverlayVisible && (
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-rose-600 dark:text-rose-400 font-semibold">Tally Flagged:</span>
                        <strong className="font-mono text-rose-600 dark:text-rose-300">
                          {hoveredMonthData.flagged} ({hoveredMonthData.flaggedRatePct}%)
                        </strong>
                      </div>
                    )}
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-500 dark:text-slate-400">MoM Change:</span>
                      <strong className={cn('font-mono', hoveredMonthData.isPositive ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400')}>
                        {hoveredMonthData.isBaseline
                          ? 'Baseline Month'
                          : `${hoveredMonthData.deltaDocs >= 0 ? `+${hoveredMonthData.deltaDocs}` : hoveredMonthData.deltaDocs} (${hoveredMonthData.deltaPct >= 0 ? '+' : ''}${hoveredMonthData.deltaPct}%)`}
                      </strong>
                    </div>
                    <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-100 dark:border-slate-800/50">
                      <span className="text-slate-500 dark:text-slate-400">Mean Accuracy:</span>
                      <strong className="font-mono text-emerald-600 dark:text-emerald-400">{hoveredMonthData.avgConfidence}%</strong>
                    </div>
                  </div>
                )}

                <div className="w-full overflow-x-auto pb-1">
                  {(() => {
                    const svgW = Math.max(620, 80 + monthlyTelemetry.length * 95);
                    const svgH = 290;
                    const baseY = 225;
                    const topY = 36;
                    const maxBarH = baseY - topY;
                    const availW = svgW - 80;
                    const colW = availW / monthlyTelemetry.length;

                    const mPts = monthlyTelemetry.map((m, idx) => {
                      const cx = 56 + idx * colW + colW / 2;
                      const cy = baseY - (m.count / maxMonthCount) * maxBarH;
                      return { cx, cy };
                    });
                    let mTrendD = '';
                    if (mPts.length === 1) {
                      mTrendD = `M ${mPts[0].cx - 28} ${mPts[0].cy} L ${mPts[0].cx + 28} ${mPts[0].cy}`;
                    } else if (mPts.length > 1) {
                      mTrendD = `M ${mPts[0].cx} ${mPts[0].cy}`;
                      for (let i = 0; i < mPts.length - 1; i++) {
                        const midX = (mPts[i].cx + mPts[i + 1].cx) / 2;
                        mTrendD += ` C ${midX} ${mPts[i].cy}, ${midX} ${mPts[i + 1].cy}, ${mPts[i + 1].cx} ${mPts[i + 1].cy}`;
                      }
                    }

                    return (
                      <div style={{ minWidth: monthlyTelemetry.length > 6 ? `${svgW}px` : '100%' }}>
                        <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-[290px] select-none">
                          <defs>
                            <linearGradient id="monthlyEmeraldBarGrad" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#34d399" />
                              <stop offset="100%" stopColor="#0d9488" />
                            </linearGradient>
                            <linearGradient id="monthlyTallyRoseBarGrad" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#fb7185" />
                              <stop offset="100%" stopColor="#c026d3" />
                            </linearGradient>
                            <filter id="emeraldBarGlow" x="-30%" y="-30%" width="160%" height="160%">
                              <feDropShadow dx="0" dy="4" stdDeviation="5" floodColor="#10b981" floodOpacity="0.45" />
                            </filter>
                          </defs>

                          {[0, 0.25, 0.5, 0.75, 1].map((pct, i) => {
                            const y = baseY - pct * maxBarH;
                            const val = Math.round(maxMonthCount * pct);
                            return (
                              <g key={i}>
                                <line
                                  x1="48"
                                  y1={y}
                                  x2={svgW - 18}
                                  y2={y}
                                  stroke="currentColor"
                                  strokeDasharray="4 4"
                                  className="text-slate-200 dark:text-slate-800/80"
                                  strokeWidth="1"
                                />
                                <text x="42" y={y + 3} textAnchor="end" className="fill-slate-400 dark:fill-slate-500 font-mono text-[11px] font-bold">
                                  {val}
                                </text>
                              </g>
                            );
                          })}

                          <line x1="48" y1={baseY} x2={svgW - 18} y2={baseY} stroke="currentColor" strokeWidth="1.5" className="text-slate-200 dark:text-slate-700/80" />

                          {monthlyTelemetry.map((m, idx) => {
                            const cx = 56 + idx * colW + colW / 2;
                            const isHovered = hoveredMonthData?.monthKey === m.monthKey;
                            const mainW = tallyOverlayVisible ? Math.min(34, Math.max(18, colW * 0.3)) : Math.min(46, Math.max(24, colW * 0.44));
                            const subW = Math.min(24, Math.max(14, colW * 0.22));
                            const mainH = Math.max(10, (m.count / maxMonthCount) * maxBarH);
                            const mainX = tallyOverlayVisible ? cx - mainW - 3 : cx - mainW / 2;
                            const mainY = baseY - mainH;
                            const subH = m.flagged > 0 ? Math.max(6, (m.flagged / maxMonthCount) * maxBarH) : 0;
                            const subX = cx + 3;
                            const subY = baseY - subH;
                            const shortMonth = (() => {
                              try {
                                const [yy, mm] = m.monthKey.split('-').map(Number);
                                return new Date(yy, mm - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
                              } catch {
                                return m.monthKey;
                              }
                            })();

                            return (
                              <g
                                key={m.monthKey}
                                onMouseEnter={(e) => {
                                  const rect = monthlyChartContainerRef.current?.getBoundingClientRect();
                                  if (rect) setMonthlyTooltipPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
                                  setHoveredMonthData({ ...m, isBaseline: idx === 0 });
                                }}
                                onMouseMove={(e) => {
                                  const rect = monthlyChartContainerRef.current?.getBoundingClientRect();
                                  if (rect) setMonthlyTooltipPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
                                }}
                                onMouseLeave={() => setHoveredMonthData(null)}
                                className="cursor-pointer"
                              >
                                <rect x={cx - colW / 2} y="16" width={colW} height={baseY + 55} fill="transparent" />
                                {isHovered && (
                                  <rect
                                    x={cx - colW / 2 + 4}
                                    y={topY - 8}
                                    width={colW - 8}
                                    height={maxBarH + 12}
                                    rx="10"
                                    className="fill-emerald-500/10 dark:fill-emerald-500/15"
                                  />
                                )}

                                <rect
                                  x={mainX}
                                  y={mainY}
                                  width={mainW}
                                  height={mainH}
                                  rx="6"
                                  fill="url(#monthlyEmeraldBarGrad)"
                                  filter={isHovered ? 'url(#emeraldBarGlow)' : undefined}
                                  className={cn('transition-all duration-200', isHovered ? 'opacity-100' : 'opacity-90')}
                                />
                                <text
                                  x={mainX + mainW / 2}
                                  y={mainY - 7}
                                  textAnchor="middle"
                                  className="font-mono text-[11px] font-black fill-emerald-600 dark:fill-emerald-300"
                                >
                                  {m.count}
                                </text>

                                {tallyOverlayVisible && subH > 0 && (
                                  <>
                                    <rect
                                      x={subX}
                                      y={subY}
                                      width={subW}
                                      height={subH}
                                      rx="5"
                                      fill="url(#monthlyTallyRoseBarGrad)"
                                      className={cn('transition-all duration-200', isHovered ? 'opacity-100' : 'opacity-90')}
                                    />
                                    <text
                                      x={subX + subW / 2}
                                      y={subY - 6}
                                      textAnchor="middle"
                                      className="font-mono text-[10px] font-bold fill-rose-600 dark:fill-rose-400"
                                    >
                                      {m.flagged}
                                    </text>
                                  </>
                                )}

                                <text
                                  x={cx}
                                  y={baseY + 21}
                                  textAnchor="middle"
                                  className={cn(
                                    'text-[11px] font-extrabold select-none',
                                    isHovered ? 'fill-emerald-500' : 'fill-slate-800 dark:fill-slate-200'
                                  )}
                                >
                                  {shortMonth}
                                </text>
                                <text x={cx} y={baseY + 36} textAnchor="middle" className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400 select-none">
                                  {m.sharePct}% share
                                </text>
                                <text
                                  x={cx}
                                  y={baseY + 50}
                                  textAnchor="middle"
                                  className={cn(
                                    'text-[9.5px] font-mono font-bold select-none',
                                    idx === 0
                                      ? 'fill-slate-400 dark:fill-slate-500'
                                      : m.isPositive
                                        ? 'fill-emerald-600 dark:fill-emerald-400'
                                        : 'fill-rose-600 dark:fill-rose-400'
                                  )}
                                >
                                  {idx === 0 ? 'Baseline' : `${m.isPositive ? '+' : ''}${m.deltaPct}% MoM`}
                                </text>
                              </g>
                            );
                          })}

                          {/* MoM Trajectory Line */}
                          {mTrendD && (
                            <path
                              d={mTrendD}
                              fill="none"
                              stroke="#f59e0b"
                              strokeWidth="2.25"
                              strokeDasharray="5 3"
                              strokeLinecap="round"
                              className="pointer-events-none opacity-85"
                            />
                          )}
                          {mPts.map((pt, idx) => (
                            <circle
                              key={`mo-dot-${idx}`}
                              cx={pt.cx}
                              cy={pt.cy}
                              r="3.5"
                              fill="#f59e0b"
                              stroke="#ffffff"
                              strokeWidth="1.5"
                              className="pointer-events-none"
                            />
                          ))}
                        </svg>
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ========================================================
           TELEMETRY CHART 3: MONTHLY INCREMENT & DECREMENT ANALYSIS
           ======================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Monthly Comparison Bars & Delta Analysis */}
        <Card className="lg:col-span-2 rounded-3xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] shadow-sm p-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-500">
                <BarChart3 className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">
                  Monthly Increment / Decrement Progression
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Month-over-month volume comparisons and intake trajectory deltas
                </p>
              </div>
            </div>

            <Badge className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 text-xs font-bold">
              Multi-Month Progression
            </Badge>
          </div>

          {/* Month Cards Grid */}
          <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-4">
            {monthlyTelemetry.map((m, idx) => {
              const isLatest = idx === monthlyTelemetry.length - 1;
              return (
                <div
                  key={m.monthKey}
                  className={cn(
                    'p-4 rounded-2xl border transition-all space-y-3',
                    isLatest
                      ? 'bg-cyan-50/50 dark:bg-cyan-950/20 border-cyan-300 dark:border-cyan-800/50'
                      : 'bg-slate-50/60 dark:bg-slate-900/40 border-slate-200/80 dark:border-slate-800'
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                      {m.label}
                    </span>
                    {idx > 0 && (
                      <Badge
                        className={cn(
                          'text-[10px] font-bold px-1.5 py-0.5',
                          m.isPositive
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                            : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20'
                        )}
                      >
                        {m.isPositive ? (
                          <ArrowUpRight className="w-3 h-3 mr-0.5 inline" />
                        ) : (
                          <ArrowDownRight className="w-3 h-3 mr-0.5 inline" />
                        )}
                        {m.isPositive ? `+${m.deltaPct}%` : `${m.deltaPct}%`}
                      </Badge>
                    )}
                  </div>

                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl font-extrabold text-slate-900 dark:text-white">
                      {m.count}
                    </span>
                    <span className="text-xs text-slate-400 dark:text-slate-500">docs</span>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Monthly Share</span>
                      <span className="font-mono font-bold text-slate-700 dark:text-slate-300">
                        {Math.round((m.count / records.length) * 100)}%
                      </span>
                    </div>
                    <Progress
                      value={(m.count / maxMonthCount) * 100}
                      className={cn('h-1.5', isLatest ? 'bg-cyan-100 dark:bg-cyan-950' : 'bg-slate-200 dark:bg-slate-800')}
                    />
                  </div>

                  <div className="text-[11px] text-slate-500 dark:text-slate-400 pt-1 space-y-0.5">
                    <div>
                      {idx === 0
                        ? 'Baseline observation month'
                        : m.isPositive
                        ? `+${m.deltaDocs} declarations increment`
                        : `${m.deltaDocs} declarations decrement`}
                    </div>
                    {tallyOverlayVisible && (
                      <div className="text-[10.5px] font-mono font-semibold text-rose-600 dark:text-rose-400">
                        Tally Flagged: {m.flagged} ({m.flaggedRatePct}%)
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Month-over-Month Growth Callout Banner */}
          <div className="mt-6 p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-500 shrink-0">
                <TrendingUp className="w-5 h-5" />
              </div>
              <div>
                <strong className="text-slate-900 dark:text-white block font-bold">
                  {metrics.latestMonth && metrics.latestMonth.isPositive
                    ? `Intake Rate Expanding: +${metrics.latestMonth.deltaPct}% Increment This Month`
                    : `Intake Rate Normalized: ${metrics.latestMonth?.deltaPct || 0}% Decrement`}
                </strong>
                <span className="text-slate-500 dark:text-slate-400 text-[11px]">
                  Positive month-over-month trajectory observed across active customs clearing manifests.
                </span>
              </div>
            </div>

            <Badge
              variant="outline"
              className="font-mono text-xs font-bold px-3 py-1 rounded-full shrink-0 border-emerald-500/30 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10"
            >
              Intake Ascending
            </Badge>
          </div>
        </Card>

        {/* Right: Intake Run-Rate & Velocity Telemetry */}
        <Card className="rounded-3xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] shadow-sm p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center text-cyan-500">
                  <Zap className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">
                    Velocity Telemetry
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Pace metrics &amp; capacity analysis
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-6 space-y-4">
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 space-y-1.5">
                <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                  Average Intake Pace
                </div>
                <div className="text-2xl font-extrabold text-slate-900 dark:text-white flex items-baseline gap-2">
                  <span>~{metrics.avgDailyVolume}</span>
                  <span className="text-xs text-slate-400 font-normal">docs / active day</span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Calculated across registered manifest days in current window
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-cyan-50/50 dark:bg-cyan-950/20 border border-cyan-200/80 dark:border-cyan-800/30 space-y-1.5">
                <div className="text-xs text-cyan-800 dark:text-cyan-400 font-medium">
                  Highest Daily Volume
                </div>
                <div className="text-2xl font-extrabold text-cyan-600 dark:text-cyan-400 flex items-baseline gap-2">
                  <span>{metrics.peakDay.total}</span>
                  <span className="text-xs text-cyan-500/80 font-normal">declarations</span>
                </div>
                <p className="text-[11px] text-cyan-800/70 dark:text-cyan-300/70">
                  {metrics.peakDay.date ? formatDateDisplay(metrics.peakDay.date) : 'N/A'}
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-800/30 flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs text-emerald-800 dark:text-emerald-400 font-medium">
                    Mean Recognition Accuracy
                  </div>
                  <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 mt-1">
                    High Fidelity Extraction
                  </div>
                  <p className="text-[11px] text-emerald-800/70 dark:text-emerald-300/70 mt-0.5">
                    Multi-pass OCR precision
                  </p>
                </div>
                <DonutRingGauge
                  value={`${metrics.avgConfidence}%`}
                  percent={metrics.avgConfidence}
                  label="ACC"
                  color="emerald"
                  size={58}
                  strokeWidth={5}
                  valueClassName="text-sm font-black text-slate-900 dark:text-white"
                />
              </div>
            </div>
          </div>
        </Card>
      </div>

      {/* ========================================================
           LEADERBOARDS: TOP CONSIGNEES & TOP DECLARANTS
           ======================================================== */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Top Consignees */}
        <Card className="rounded-3xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] shadow-sm p-6">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <h3 className="font-extrabold text-sm text-slate-900 dark:text-white flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-cyan-500" />
              Top Ingested Consignees (Box 8)
            </h3>
            <Badge variant="outline" className="text-[10px] text-slate-400">
              Volume Leaderboard
            </Badge>
          </div>
          <div className="mt-4 space-y-3">
            {topEntities.topConsignees.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center">No consignee data in this range</p>
            ) : (
              topEntities.topConsignees.map((c, i) => (
                <div key={i} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200 truncate max-w-[70%]">
                      {i + 1}. {c.name}
                    </span>
                    <span className="font-mono font-bold text-cyan-600 dark:text-cyan-400">
                      {c.count} docs ({c.percent}%)
                    </span>
                  </div>
                  <Progress value={c.percent} className="h-1.5 bg-slate-100 dark:bg-slate-800" />
                </div>
              ))
            )}
          </div>
        </Card>

        {/* Top Declarants */}
        <Card className="rounded-3xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] shadow-sm p-6">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <h3 className="font-extrabold text-sm text-slate-900 dark:text-white flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-sky-500" />
              Top Declarant &amp; Clearing Agents (Box 14)
            </h3>
            <Badge variant="outline" className="text-[10px] text-slate-400">
              Agent Leaderboard
            </Badge>
          </div>
          <div className="mt-4 space-y-3">
            {topEntities.topDeclarants.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center">No declarant data in this range</p>
            ) : (
              topEntities.topDeclarants.map((d, i) => (
                <div key={i} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200 truncate max-w-[70%]">
                      {i + 1}. {d.name}
                    </span>
                    <span className="font-mono font-bold text-sky-600 dark:text-sky-400">
                      {d.count} docs ({d.percent}%)
                    </span>
                  </div>
                  <Progress value={d.percent} className="h-1.5 bg-slate-100 dark:bg-slate-800" />
                </div>
              ))
            )}
          </div>
        </Card>
      </div>

      {/* ========================================================
           HIGH-VOLUME TALLY WATCHLIST (>7 DISTINCT FLAGGED DAYS)
           ======================================================== */}
      <Card className="rounded-3xl border border-rose-200/80 dark:border-rose-500/25 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] shadow-sm p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-center text-rose-500">
              <Flag className="w-4 h-4 fill-current" />
            </div>
            <div>
              <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">
                High-Volume Tally Watchlist (&gt;7 Distinct Flagged Days)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Consignees &amp; Declarants continuously flagged across more than 7 separate days (same-day repeats count as 1 day)
              </p>
            </div>
          </div>

          <Badge variant="outline" className="text-xs font-mono border-rose-500/35 text-rose-600 dark:text-rose-400 bg-rose-500/10 self-start sm:self-auto">
            {highVolumeTallyWatchlist.consignees.length + highVolumeTallyWatchlist.declarants.length} Entities (&gt;7 Days)
          </Badge>
        </div>

        <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* High-Volume Tally Consignees (>7 Days) */}
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-200">
              <span className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-rose-500" />
                Tally Flagged Consignees (&gt;7 Days)
              </span>
              <span className="font-mono text-[11px] text-rose-600 dark:text-rose-400">
                {highVolumeTallyWatchlist.consignees.length} flagged
              </span>
            </div>

            {highVolumeTallyWatchlist.consignees.length === 0 ? (
              <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200/70 dark:border-slate-800 text-center text-xs text-slate-400">
                No Consignees continuously flagged across more than 7 distinct days in this range.
              </div>
            ) : (
              <div className="space-y-3">
                {(() => {
                  const maxDays = Math.max(...highVolumeTallyWatchlist.consignees.map((x) => x.distinctDays), 8);
                  return highVolumeTallyWatchlist.consignees.map((item, idx) => (
                    <div key={item.name} className="space-y-1.5 p-3 rounded-2xl bg-rose-50/40 dark:bg-rose-950/15 border border-rose-200/60 dark:border-rose-500/20">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {idx + 1}. {item.name}
                        </span>
                        <span className="font-mono font-bold text-rose-600 dark:text-rose-400 shrink-0">
                          {item.distinctDays} days ({item.totalFlaggedDocs} docs)
                        </span>
                      </div>
                      <Progress value={(item.distinctDays / maxDays) * 100} className="h-1.5 bg-rose-100 dark:bg-rose-950" />
                      <div className="flex items-center justify-between text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                        <span>{formatDayLabel(item.firstDate)} → {formatDayLabel(item.lastDate)}</span>
                        <span>Mean Conf: {item.avgConfidence}%</span>
                      </div>
                    </div>
                  ));
                })()}
              </div>
            )}
          </div>

          {/* High-Volume Tally Declarants (>7 Days) */}
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-200">
              <span className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-fuchsia-500" />
                Tally Flagged Declarants (&gt;7 Days)
              </span>
              <span className="font-mono text-[11px] text-fuchsia-600 dark:text-fuchsia-400">
                {highVolumeTallyWatchlist.declarants.length} flagged
              </span>
            </div>

            {highVolumeTallyWatchlist.declarants.length === 0 ? (
              <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200/70 dark:border-slate-800 text-center text-xs text-slate-400">
                No Declarants continuously flagged across more than 7 distinct days in this range.
              </div>
            ) : (
              <div className="space-y-3">
                {(() => {
                  const maxDays = Math.max(...highVolumeTallyWatchlist.declarants.map((x) => x.distinctDays), 8);
                  return highVolumeTallyWatchlist.declarants.map((item, idx) => (
                    <div key={item.name} className="space-y-1.5 p-3 rounded-2xl bg-fuchsia-50/40 dark:bg-fuchsia-950/15 border border-fuchsia-200/60 dark:border-fuchsia-500/20">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {idx + 1}. {item.name}
                        </span>
                        <span className="font-mono font-bold text-fuchsia-600 dark:text-fuchsia-400 shrink-0">
                          {item.distinctDays} days ({item.totalFlaggedDocs} docs)
                        </span>
                      </div>
                      <Progress value={(item.distinctDays / maxDays) * 100} className="h-1.5 bg-fuchsia-100 dark:bg-fuchsia-950" />
                      <div className="flex items-center justify-between text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                        <span>{formatDayLabel(item.firstDate)} → {formatDayLabel(item.lastDate)}</span>
                        <span>Mean Conf: {item.avgConfidence}%</span>
                      </div>
                    </div>
                  ));
                })()}
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* ========================================================
           DETAILED DAILY LEDGER TABLE
           ======================================================== */}
      <Card className="rounded-3xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-gradient-to-b dark:from-[#0d1527] dark:to-[#080d19] shadow-sm overflow-hidden">
        <CardHeader className="p-6 border-b border-slate-100 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <CardTitle className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-cyan-500" />
              Daily CusDec Telemetry Breakdown
            </CardTitle>
            <CardDescription className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Detailed chronological registry of entries, cumulative progression run-up, and day-over-day increments
            </CardDescription>
          </div>
          <Badge variant="outline" className="text-xs font-mono">
            {dailyData.length} Active Days Logged
          </Badge>
        </CardHeader>

        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-slate-50/80 dark:bg-slate-900/60">
                <TableRow className="border-b border-slate-100 dark:border-slate-800">
                  <TableHead className="font-bold text-xs">Calendar Date</TableHead>
                  <TableHead className="font-bold text-xs text-center">Daily Ingested</TableHead>
                  <TableHead className="font-bold text-xs text-center">Cumulative Run-Up</TableHead>
                  <TableHead className="font-bold text-xs text-center">Day Delta</TableHead>
                  <TableHead className="font-bold text-xs">Volume Intensity</TableHead>
                  <TableHead className="font-bold text-xs text-right">Mean Accuracy</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dailyData.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center py-8 text-xs text-slate-400">
                      No records found in this date timeframe.
                    </TableCell>
                  </TableRow>
                ) : (
                  dailyData.map((day) => {
                    const intensityPct = Math.round((day.total / (metrics.peakDay.total || 1)) * 100);
                    return (
                      <TableRow
                        key={day.date}
                        className="border-b border-slate-100 dark:border-slate-800/60 hover:bg-slate-50/60 dark:hover:bg-slate-800/40 text-xs"
                      >
                        <TableCell className="font-bold text-slate-900 dark:text-slate-100">
                          {formatDateDisplay(day.date)}
                        </TableCell>
                        <TableCell className="text-center font-mono font-bold">
                          <Badge variant="outline" className="font-mono text-xs bg-cyan-500/5 text-cyan-600 dark:text-cyan-400 border-cyan-500/20">
                            {day.total} docs
                          </Badge>
                        </TableCell>
                        <TableCell className="text-center font-mono font-extrabold text-slate-800 dark:text-slate-200">
                          {day.cumulative} docs
                        </TableCell>
                        <TableCell className="text-center font-mono font-bold">
                          <span
                            className={cn(
                              'text-xs font-semibold px-2 py-0.5 rounded-md',
                              day.dayDelta >= 0
                                ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10'
                                : 'text-rose-600 dark:text-rose-400 bg-rose-500/10'
                            )}
                          >
                            {day.dayDelta >= 0 ? `+${day.dayDelta}` : day.dayDelta}
                          </span>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2 min-w-[140px]">
                            <Progress value={intensityPct} className="h-1.5 flex-1" />
                            <span className="font-mono text-[11px] font-bold text-slate-700 dark:text-slate-300">
                              {intensityPct}%
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">
                          {day.avgConfidence}%
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
