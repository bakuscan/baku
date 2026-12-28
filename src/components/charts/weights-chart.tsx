"use client";

import { Bar, BarChart, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { CATEGORIES } from "@/lib/scoring/methodology";

const data = CATEGORIES.map((c) => ({ label: c.label, weight: c.weight, description: c.description }));

type Datum = (typeof data)[number];

function WeightTooltip({ active, payload }: { active?: boolean; payload?: { payload: Datum }[] }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="max-w-64 rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-lg">
      <div className="flex justify-between gap-4 font-medium text-popover-foreground">
        <span>{d.label}</span>
        <span className="tabular">{d.weight}%</span>
      </div>
      <p className="mt-1 text-muted-foreground">{d.description}</p>
    </div>
  );
}

/** Single-series magnitude: one hue, direct labels, no legend. */
export function WeightsChart() {
  return (
    <div className="h-[300px] w-full" role="img" aria-label="Overall score category weights">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 36, bottom: 0, left: 0 }} barCategoryGap={8}>
          <XAxis type="number" hide domain={[0, 25]} />
          <YAxis
            type="category"
            dataKey="label"
            width={170}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
          />
          <Tooltip cursor={{ fill: "var(--muted)", opacity: 0.4 }} content={<WeightTooltip />} />
          <Bar dataKey="weight" fill="var(--chart-1)" radius={[0, 4, 4, 0]} isAnimationActive={false}>
            <LabelList
              dataKey="weight"
              position="right"
              formatter={(v) => `${v}%`}
              style={{ fill: "var(--foreground)", fontSize: 12, fontVariantNumeric: "tabular-nums" }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
