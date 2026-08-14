import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { formatDuration } from "../api";

export interface TopApp {
  appName: string;
  totalMs: number;
}

interface Props {
  data: TopApp[];
  emptyMessage?: string;
}

/** Horizontal bar chart of time-by-app, shared by Overview (org-wide) and
 * DeviceDetail (per-device) — same shape, same component. */
export function TopAppsBarChart({ data, emptyMessage = "No activity recorded yet." }: Props) {
  if (data.length === 0) {
    return <p className="muted">{emptyMessage}</p>;
  }

  const chartData = data.map(d => ({ ...d, minutes: Math.round(d.totalMs / 60_000) }));

  return (
    <ResponsiveContainer width="100%" height={Math.max(120, chartData.length * 34)}>
      <BarChart data={chartData} layout="vertical" margin={{ left: 12, right: 24 }}>
        <CartesianGrid strokeDasharray="3 3" horizontal={false} />
        <XAxis type="number" fontSize={12} tickFormatter={(v: number) => `${v}m`} />
        <YAxis type="category" dataKey="appName" width={120} fontSize={12} />
        <Tooltip formatter={(_value, _name, item) => formatDuration(item.payload.totalMs)} />
        <Bar dataKey="minutes" fill="#2563eb" radius={[0, 4, 4, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}
