"use client";

import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

function ChartTooltip({ active, payload, label, format }: { active?: boolean; payload?: { value: number }[]; label?: string; format: (v: number) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-lg">
      <div className="text-muted-foreground">{label}</div>
      <div className="font-medium tabular text-popover-foreground">{format(payload[0].value)}</div>
    </div>
  );
}

const usd = (v: number) => (v >= 1 ? `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}` : `$${v.toPrecision(4)}`);

/** Single series: daily close price. One hue, 2px line, crosshair tooltip. */
export function PriceChart({ data }: { data: { t: string; close: number }[] }) {
  return (
    <div className="h-56 w-full" role="img" aria-label={`Daily closing price over ${data.length} days`}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="price-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.25} />
              <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="t" tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} minTickGap={32} tickFormatter={(t: string) => t.slice(5)} />
          <YAxis tickLine={false} axisLine={false} width={64} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={usd} domain={["auto", "auto"]} />
          <Tooltip cursor={{ stroke: "var(--muted-foreground)", strokeDasharray: "3 3" }} content={<ChartTooltip format={usd} />} />
          <Area type="monotone" dataKey="close" stroke="var(--chart-1)" strokeWidth={2} fill="url(#price-fill)" isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Single series: commits per week (oldest → newest). */
export function CommitsChart({ data }: { data: { week: number; commits: number }[] }) {
  const rows = [...data].sort((a, b) => b.week - a.week).map((d) => ({ label: d.week === 0 ? "this week" : `${d.week}w ago`, commits: d.commits }));
  return (
    <div className="h-36 w-full" role="img" aria-label="Commits per week over the last 26 weeks">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 4, right: 0, bottom: 0, left: 0 }} barCategoryGap={2}>
          <XAxis dataKey="label" hide />
          <YAxis hide allowDecimals={false} />
          <Tooltip cursor={{ fill: "var(--muted)", opacity: 0.4 }} content={<ChartTooltip format={(v) => `${v} commits`} />} />
          <Bar dataKey="commits" fill="var(--chart-2)" radius={[3, 3, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
