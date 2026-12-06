import React from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Clan } from '../sim/types';

interface ClanTrendsChartProps {
  clan: Clan;
  currentYear: number;
  currentPop: number;
}

interface ChartPoint {
  year: number;
  label: string;
  pop: number;
  foodProduced: number;
  foodReserves: number;
  woodReserves: number;
  goldReserves: number;
  isLive: boolean;
}

function buildLast10YearsData(
  clan: Clan,
  currentYear: number,
  currentPop: number
): ChartPoint[] {
  const byYear = new Map<number, ChartPoint>();

  // Backfill older save slots that only recorded popHistory
  for (const h of clan.popHistory || []) {
    byYear.set(h.year, {
      year: h.year,
      label: `Y${h.year}`,
      pop: h.pop,
      foodProduced: 0,
      foodReserves: Math.round(clan.stockpile.food),
      woodReserves: Math.round(clan.stockpile.wood),
      goldReserves: Math.round(clan.stockpile.gold),
      isLive: false,
    });
  }

  for (const s of clan.yearlyStats || []) {
    byYear.set(s.year, {
      year: s.year,
      label: `Y${s.year}`,
      pop: s.pop,
      foodProduced: Math.round(s.foodProduced || 0),
      foodReserves: Math.round(s.foodReserves ?? clan.stockpile.food),
      woodReserves: Math.round(s.woodReserves ?? clan.stockpile.wood),
      goldReserves: Math.round(s.goldReserves ?? clan.stockpile.gold),
      isLive: false,
    });
  }

  // Always include live current year figures so charts update as days advance
  byYear.set(currentYear, {
    year: currentYear,
    label: `Y${currentYear}`,
    pop: currentPop,
    foodProduced: Math.round(clan.yearlyFoodProduced || 0),
    foodReserves: Math.round(clan.stockpile.food),
    woodReserves: Math.round(clan.stockpile.wood),
    goldReserves: Math.round(clan.stockpile.gold),
    isLive: true,
  });

  return Array.from(byYear.values())
    .sort((a, b) => a.year - b.year)
    .slice(-10);
}

export const ClanReservesBarChart: React.FC<ClanTrendsChartProps> = ({
  clan,
  currentYear,
  currentPop,
}) => {
  const data = buildLast10YearsData(clan, currentYear, currentPop);
  const latest = data[data.length - 1];
  const prev = data.length > 1 ? data[data.length - 2] : null;

  const totalLatest =
    (latest?.foodReserves ?? 0) + (latest?.woodReserves ?? 0) + (latest?.goldReserves ?? 0);
  const totalPrev = prev
    ? prev.foodReserves + prev.woodReserves + prev.goldReserves
    : totalLatest;
  const stabilityLabel =
    data.length <= 1
      ? 'Baseline'
      : totalLatest >= totalPrev * 1.05
        ? 'Growing'
        : totalLatest >= totalPrev * 0.85
          ? 'Stable'
          : 'Strained';

  const stabilityColor =
    stabilityLabel === 'Growing'
      ? 'text-emerald-700'
      : stabilityLabel === 'Strained'
        ? 'text-red-700'
        : 'text-stone-600';

  const firstYear = data[0]?.year ?? currentYear;
  const lastYear = latest?.year ?? currentYear;
  const spanLabel = firstYear === lastYear ? `Y${lastYear}` : `Y${firstYear}–Y${lastYear}`;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="text-xs font-semibold text-stone-800">
          10-Year Reserves (Food, Wood & Gold)
        </div>
        <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
          <span className={`font-sans font-semibold ${stabilityColor}`}>{stabilityLabel}</span>
          <span className="text-stone-400">·</span>
          <span className="text-stone-500">{spanLabel}</span>
        </div>
      </div>

      <div className="bg-white border border-stone-200 rounded p-2.5 space-y-2">
        <div className="grid grid-cols-3 gap-1.5 text-[11px] pb-1.5 border-b border-stone-100">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 shrink-0" />
            <div className="min-w-0">
              <div className="text-[10px] text-stone-500 truncate">Food</div>
              <div className="font-mono tabular-nums font-semibold text-stone-900">
                {(latest?.foodReserves ?? 0).toLocaleString()}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="w-2.5 h-2.5 rounded-xs bg-amber-800 shrink-0" />
            <div className="min-w-0">
              <div className="text-[10px] text-stone-500 truncate">Wood</div>
              <div className="font-mono tabular-nums font-semibold text-stone-900">
                {(latest?.woodReserves ?? 0).toLocaleString()}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 shrink-0" />
            <div className="min-w-0">
              <div className="text-[10px] text-stone-500 truncate">Gold</div>
              <div className="font-mono tabular-nums font-semibold text-stone-900">
                {(latest?.goldReserves ?? 0).toLocaleString()}g
              </div>
            </div>
          </div>
        </div>

        <div className="h-[185px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              margin={{ top: 6, right: 4, left: -12, bottom: 0 }}
              barCategoryGap="20%"
              barGap={2}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#ece8e1" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 10, fill: '#78716c', fontFamily: 'JetBrains Mono, monospace' }}
                axisLine={{ stroke: '#e7e5e4' }}
                tickLine={false}
              />
              <YAxis
                width={42}
                domain={[0, 'auto']}
                tick={{ fontSize: 10, fill: '#78716c', fontFamily: 'JetBrains Mono, monospace' }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v))}
              />
              <Tooltip
                cursor={{ fill: 'rgba(214, 211, 209, 0.25)' }}
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const pt = payload[0]?.payload as ChartPoint | undefined;
                  if (!pt) return null;
                  return (
                    <div className="bg-[#faf8f5] border border-stone-300 rounded shadow-md px-2.5 py-2 text-[11px] space-y-1">
                      <div className="font-semibold text-stone-900 font-mono">
                        Year {pt.year}
                        {pt.isLive ? ' (Current)' : ''}
                      </div>
                      <div className="flex items-center justify-between gap-4 text-emerald-700">
                        <span>Food Reserves</span>
                        <span className="font-mono tabular-nums font-semibold">
                          {pt.foodReserves.toLocaleString()}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-4 text-amber-900">
                        <span>Wood Reserves</span>
                        <span className="font-mono tabular-nums font-semibold">
                          {pt.woodReserves.toLocaleString()}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-4 text-amber-600">
                        <span>Gold Reserves</span>
                        <span className="font-mono tabular-nums font-semibold">
                          {pt.goldReserves.toLocaleString()}g
                        </span>
                      </div>
                    </div>
                  );
                }}
              />
              <Bar
                dataKey="foodReserves"
                name="Food Reserves"
                fill="#16a34a"
                radius={[2, 2, 0, 0]}
                isAnimationActive={false}
              />
              <Bar
                dataKey="woodReserves"
                name="Wood Reserves"
                fill="#92400e"
                radius={[2, 2, 0, 0]}
                isAnimationActive={false}
              />
              <Bar
                dataKey="goldReserves"
                name="Gold Reserves"
                fill="#f59e0b"
                radius={[2, 2, 0, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
};

export const ClanTrendsChart: React.FC<ClanTrendsChartProps> = ({
  clan,
  currentYear,
  currentPop,
}) => {
  const data = buildLast10YearsData(clan, currentYear, currentPop);
  const latest = data[data.length - 1];
  const firstYear = data[0]?.year ?? currentYear;
  const lastYear = latest?.year ?? currentYear;
  const spanLabel = firstYear === lastYear ? `Y${lastYear}` : `Y${firstYear}–Y${lastYear}`;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="text-xs font-semibold text-stone-800">10-Year Growth & Output</div>
        <div className="text-[11px] font-mono tabular-nums text-stone-500">{spanLabel}</div>
      </div>

      <div className="bg-white border border-stone-200 rounded p-2.5 space-y-2">
        <div className="grid grid-cols-3 gap-1.5 text-[11px] pb-1.5 border-b border-stone-100">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0" />
            <div className="min-w-0">
              <div className="text-[10px] text-stone-500 truncate">Population</div>
              <div className="font-mono tabular-nums font-semibold text-stone-900">
                {latest?.pop ?? currentPop}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="w-2 h-2 rounded-full bg-emerald-600 shrink-0" />
            <div className="min-w-0">
              <div className="text-[10px] text-stone-500 truncate">Food / yr</div>
              <div className="font-mono tabular-nums font-semibold text-stone-900">
                {(latest?.foodProduced ?? 0).toLocaleString()}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="w-2 h-2 rounded-full bg-amber-600 shrink-0" />
            <div className="min-w-0">
              <div className="text-[10px] text-stone-500 truncate">Gold</div>
              <div className="font-mono tabular-nums font-semibold text-stone-900">
                {(latest?.goldReserves ?? 0).toLocaleString()}g
              </div>
            </div>
          </div>
        </div>

        <div className="h-[168px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 6, right: 2, left: -14, bottom: 0 }}>
              <defs>
                <linearGradient id="foodAreaFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#16a34a" stopOpacity={0.26} />
                  <stop offset="95%" stopColor="#16a34a" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#ece8e1" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 10, fill: '#78716c', fontFamily: 'JetBrains Mono, monospace' }}
                axisLine={{ stroke: '#e7e5e4' }}
                tickLine={false}
              />
              <YAxis
                yAxisId="pop"
                allowDecimals={false}
                width={34}
                domain={[0, 'auto']}
                tick={{ fontSize: 10, fill: '#2563eb', fontFamily: 'JetBrains Mono, monospace' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                yAxisId="res"
                orientation="right"
                width={38}
                domain={[0, 'auto']}
                tick={{ fontSize: 10, fill: '#78716c', fontFamily: 'JetBrains Mono, monospace' }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v))}
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const pt = payload[0]?.payload as ChartPoint | undefined;
                  if (!pt) return null;
                  return (
                    <div className="bg-[#faf8f5] border border-stone-300 rounded shadow-md px-2.5 py-2 text-[11px] space-y-1">
                      <div className="font-semibold text-stone-900 font-mono">
                        Year {pt.year}
                        {pt.isLive ? ' (Current)' : ''}
                      </div>
                      <div className="flex items-center justify-between gap-4 text-blue-700">
                        <span>Population</span>
                        <span className="font-mono tabular-nums font-semibold">
                          {pt.pop} folk
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-4 text-emerald-700">
                        <span>Food Produced</span>
                        <span className="font-mono tabular-nums font-semibold">
                          {pt.foodProduced.toLocaleString()}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-4 text-amber-700">
                        <span>Gold Reserves</span>
                        <span className="font-mono tabular-nums font-semibold">
                          {pt.goldReserves.toLocaleString()}g
                        </span>
                      </div>
                    </div>
                  );
                }}
              />
              <Area
                yAxisId="res"
                type="monotone"
                dataKey="foodProduced"
                name="Food Produced"
                stroke="#16a34a"
                strokeWidth={1.75}
                fill="url(#foodAreaFill)"
                isAnimationActive={false}
              />
              <Line
                yAxisId="res"
                type="monotone"
                dataKey="goldReserves"
                name="Gold Reserves"
                stroke="#d97706"
                strokeWidth={2}
                dot={{ r: 2.5, fill: '#d97706' }}
                activeDot={{ r: 4 }}
                isAnimationActive={false}
              />
              <Line
                yAxisId="pop"
                type="monotone"
                dataKey="pop"
                name="Population"
                stroke="#2563eb"
                strokeWidth={2.25}
                dot={{ r: 2.8, fill: '#2563eb' }}
                activeDot={{ r: 4.5 }}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>

        <div className="flex items-center justify-between text-[10px] text-stone-500 pt-0.5">
          <span>Left axis: folk</span>
          <span>Right axis: food & gold</span>
        </div>
      </div>
    </div>
  );
};
