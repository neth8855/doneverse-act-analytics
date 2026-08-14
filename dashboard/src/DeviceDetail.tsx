import { useMemo } from "react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer, CartesianGrid } from "recharts";
import { api, usePolling, formatDuration, type ActivityEvent } from "./api";

interface Props {
  deviceId: string;
  onBack: () => void;
}

export function DeviceDetail({ deviceId, onBack }: Props) {
  const { data: summary, error: summaryError } = usePolling(() => api.deviceSummary(deviceId, "today"), 7000, [deviceId]);
  const { data: activity } = usePolling(() => api.activity(deviceId, 200), 7000, [deviceId]);

  const hourlyBuckets = useMemo(() => bucketByHour(activity ?? []), [activity]);

  return (
    <div>
      <button className="back-link" onClick={onBack}>&larr; Back to overview</button>

      {summaryError && (
        <div className="banner banner-error">Failed to load device: {summaryError}</div>
      )}

      {summary && (
        <>
          <h1>{summary.device.name}</h1>

          <div className="stat-grid">
            <div className="stat-card">
              <div className="stat-value">{formatDuration(summary.totals.activeMs)}</div>
              <div className="stat-label">Active (today)</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{formatDuration(summary.totals.idleMs)}</div>
              <div className="stat-label">Idle (today)</div>
            </div>
          </div>

          <section>
            <h2>Activity over time (today, hourly)</h2>
            {hourlyBuckets.every(b => b.activeMinutes === 0 && b.idleMinutes === 0) ? (
              <p className="muted">Not enough activity recorded yet to chart.</p>
            ) : (
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={hourlyBuckets}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="hourLabel" fontSize={12} />
                  <YAxis fontSize={12} label={{ value: "minutes", angle: -90, position: "insideLeft" }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="activeMinutes" name="Active" stackId="a" fill="#2563eb" />
                  <Bar dataKey="idleMinutes" name="Idle" stackId="a" fill="#cbd5e1" />
                </BarChart>
              </ResponsiveContainer>
            )}
          </section>

          <div className="two-col">
            <section>
              <h2>Top apps</h2>
              {summary.topApps.length === 0 ? (
                <p className="muted">No activity recorded yet.</p>
              ) : (
                <ul className="app-list">
                  {summary.topApps.map(a => (
                    <li key={a.appName}>
                      <span>{a.appName}</span>
                      <span className="muted">{formatDuration(a.totalMs)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <h2>By category</h2>
              {summary.byCategory.length === 0 ? (
                <p className="muted">No activity recorded yet.</p>
              ) : (
                <ul className="app-list">
                  {summary.byCategory.map(c => (
                    <li key={c.category}>
                      <span className={`category-dot category-${c.category}`} /> {c.category}
                      <span className="muted"> {formatDuration(c.totalMs)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}

interface HourBucket {
  hourLabel: string;
  activeMinutes: number;
  idleMinutes: number;
}

/** Buckets raw activity events into hour-of-day totals for the stacked chart. */
function bucketByHour(events: ActivityEvent[]): HourBucket[] {
  const buckets: HourBucket[] = Array.from({ length: 24 }, (_, hour) => ({
    hourLabel: `${hour}:00`,
    activeMinutes: 0,
    idleMinutes: 0
  }));

  for (const e of events) {
    const hour = new Date(e.started_at).getHours();
    const minutes = e.duration_ms / 60_000;
    if (e.is_idle) {
      buckets[hour].idleMinutes += minutes;
    } else {
      buckets[hour].activeMinutes += minutes;
    }
  }

  // Only show hours with any recorded activity, so the chart isn't 24 mostly-empty bars.
  const firstNonEmpty = buckets.findIndex(b => b.activeMinutes > 0 || b.idleMinutes > 0);
  const lastNonEmpty = buckets.map(b => b.activeMinutes > 0 || b.idleMinutes > 0).lastIndexOf(true);
  if (firstNonEmpty === -1) return buckets.slice(0, 1);
  return buckets.slice(firstNonEmpty, lastNonEmpty + 1).map(b => ({
    ...b,
    activeMinutes: Math.round(b.activeMinutes),
    idleMinutes: Math.round(b.idleMinutes)
  }));
}
