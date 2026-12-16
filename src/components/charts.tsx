"use client";

import { useTr } from "#tr";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";

const PALETTE = ["#1d55e0", "#06b6d4", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#64748b", "#ec4899"];

const tooltipStyle = {
  borderRadius: 8,
  border: "1px solid #e2e8f0",
  boxShadow: "0 4px 12px rgba(15,23,42,.08)",
  fontSize: 12,
};

export function TrendChart({ data, dataKey = "count", xKey = "label", height = 260, color = "#1d55e0", name = "Count" }: {
  data: Record<string, string | number>[];
  dataKey?: string;
  xKey?: string;
  height?: number;
  color?: string;
  name?: string;
}) {
  const tr = useTr();
  const id = `g-${dataKey}-${color.replace("#", "")}`;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.28} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke="#eef2f7" vertical={false} />
        <XAxis dataKey={xKey} tick={{ fontSize: 11, fill: "#64748b" }} tickLine={false} axisLine={false} minTickGap={16} />
        <YAxis tick={{ fontSize: 11, fill: "#64748b" }} tickLine={false} axisLine={false} allowDecimals={false} />
        <Tooltip contentStyle={tooltipStyle} />
        <Area type="monotone" dataKey={dataKey} name={tr(name)} stroke={color} strokeWidth={2} fill={`url(#${id})`} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function BarsChart({ data, dataKey = "count", xKey = "label", height = 260, color = "#1d55e0", name = "Count", horizontal = false }: {
  data: Record<string, string | number>[];
  dataKey?: string;
  xKey?: string;
  height?: number;
  color?: string;
  name?: string;
  horizontal?: boolean;
}) {
  const tr = useTr();
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} layout={horizontal ? "vertical" : "horizontal"} margin={{ top: 8, right: 8, left: horizontal ? 10 : -18, bottom: 0 }}>
        <CartesianGrid stroke="#eef2f7" vertical={horizontal} horizontal={!horizontal} />
        {horizontal ? (
          <>
            <XAxis type="number" tick={{ fontSize: 11, fill: "#64748b" }} tickLine={false} axisLine={false} allowDecimals={false} />
            <YAxis type="category" dataKey={xKey} tick={{ fontSize: 11, fill: "#334155" }} tickLine={false} axisLine={false} width={90} />
          </>
        ) : (
          <>
            <XAxis dataKey={xKey} tick={{ fontSize: 11, fill: "#64748b" }} tickLine={false} axisLine={false} />
            <YAxis tick={{ fontSize: 11, fill: "#64748b" }} tickLine={false} axisLine={false} allowDecimals={false} />
          </>
        )}
        <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "#f1f5f9" }} />
        <Bar dataKey={dataKey} name={tr(name)} fill={color} radius={horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]} maxBarSize={36} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function DonutChart({ data, height = 220, colors }: { data: { name: string; value: number }[]; height?: number; colors?: string[] }) {
  const tr = useTr();
  const label = (name: string) => tr(name.replace(/_/g, " "));
  const total = data.reduce((a, b) => a + b.value, 0);
  const pal = colors ?? PALETTE;
  return (
    <div className="@container"><div className="flex flex-col items-center gap-4 @sm:flex-row">
      <div className="relative" style={{ width: height, height }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data.map((d) => ({ ...d, name: label(d.name) }))} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="92%" paddingAngle={2} stroke="none">
              {data.map((_, i) => (
                <Cell key={i} fill={pal[i % pal.length]} />
              ))}
            </Pie>
            <Tooltip contentStyle={tooltipStyle} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-semibold text-slate-900">{total.toLocaleString("en-US")}</span>
          <span className="text-xs text-slate-500">{tr("total")}</span>
        </div>
      </div>
      <ul className="w-full min-w-0 flex-1 space-y-1.5 text-[13px] whitespace-nowrap">
        {data.map((d, i) => (
          <li key={d.name} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: pal[i % pal.length] }} />
            <span className="min-w-0 flex-1 truncate text-slate-600 capitalize" title={label(d.name)}>{label(d.name)}</span>
            <span className="font-medium text-slate-900 tabular-nums">{d.value.toLocaleString("en-US")}</span>
            <span className="w-10 text-right text-xs text-slate-400 tabular-nums">{total ? Math.round((d.value / total) * 100) : 0}%</span>
          </li>
        ))}
      </ul>
    </div></div>
  );
}
