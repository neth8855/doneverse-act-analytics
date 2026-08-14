import { PieChart, Pie, Cell, Tooltip, Legend, ResponsiveContainer } from "recharts";
import { formatDuration } from "../api";

export interface CategoryTotal {
  category: string;
  totalMs: number;
}

// Matches the dot colors already used in styles.css (.category-*) so the
// chart and any list-style legend elsewhere stay visually consistent.
const CATEGORY_COLORS: Record<string, string> = {
  productive: "#16a34a",
  neutral: "#94a3b8",
  distracting: "#dc2626",
  uncategorized: "#e2e8f0"
};

interface Props {
  data: CategoryTotal[];
  emptyMessage?: string;
}

/** Donut chart of time-by-category, shared by Overview (org-wide) and
 * DeviceDetail (per-device). */
export function CategoryPieChart({ data, emptyMessage = "No activity recorded yet." }: Props) {
  if (data.length === 0) {
    return <p className="muted">{emptyMessage}</p>;
  }

  return (
    <ResponsiveContainer width="100%" height={220}>
      <PieChart>
        <Pie
          data={data}
          dataKey="totalMs"
          nameKey="category"
          innerRadius={50}
          outerRadius={80}
          paddingAngle={2}
        >
          {data.map(entry => (
            <Cell key={entry.category} fill={CATEGORY_COLORS[entry.category] ?? CATEGORY_COLORS.uncategorized} />
          ))}
        </Pie>
        <Tooltip formatter={(_value, _name, item) => formatDuration(item.payload.totalMs)} />
        <Legend />
      </PieChart>
    </ResponsiveContainer>
  );
}
