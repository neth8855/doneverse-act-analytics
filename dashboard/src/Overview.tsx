import { api, usePolling, formatDuration, formatRelativeTime } from "./api";

interface Props {
  onSelectDevice: (deviceId: string) => void;
}

export function Overview({ onSelectDevice }: Props) {
  const { data: overview, error: overviewError } = usePolling(() => api.overview("today"), 7000);
  const { data: devices, error: devicesError } = usePolling(() => api.devices(), 7000);
  const { data: activity } = usePolling(() => api.activity(undefined, 15), 7000);

  return (
    <div>
      <h1>Activity Overview</h1>

      {(overviewError || devicesError) && (
        <div className="banner banner-error">
          Can't reach the backend at http://localhost:3001 — is it running? ({overviewError ?? devicesError})
        </div>
      )}

      <div className="stat-grid">
        <StatCard label="Devices online" value={overview ? `${overview.onlineDevices} / ${overview.totalDevices}` : "…"} />
        <StatCard label="Active time (today)" value={overview ? formatDuration(overview.totals.activeMs) : "…"} />
        <StatCard label="Idle time (today)" value={overview ? formatDuration(overview.totals.idleMs) : "…"} />
      </div>

      <section>
        <h2>Devices</h2>
        {!devices ? (
          <p className="muted">Loading…</p>
        ) : devices.length === 0 ? (
          <p className="muted">No devices yet. Launch the DoneverseAgent menu bar app to see one appear here.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Device</th>
                <th>Status</th>
                <th>Last seen</th>
                <th>Active (today)</th>
                <th>Idle (today)</th>
              </tr>
            </thead>
            <tbody>
              {devices.map(d => (
                <tr key={d.id} className="row-clickable" onClick={() => onSelectDevice(d.id)}>
                  <td>{d.name}</td>
                  <td>
                    <span className={`badge ${d.online ? "badge-online" : "badge-offline"}`}>
                      {d.online ? "online" : "offline"}
                    </span>
                  </td>
                  <td>{formatRelativeTime(d.lastSeen)}</td>
                  <td>{formatDuration(d.activeMs)}</td>
                  <td>{formatDuration(d.idleMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <div className="two-col">
        <section>
          <h2>Top apps (org-wide, today)</h2>
          {!overview || overview.topApps.length === 0 ? (
            <p className="muted">No activity recorded yet.</p>
          ) : (
            <ul className="app-list">
              {overview.topApps.map(a => (
                <li key={a.appName}>
                  <span>{a.appName}</span>
                  <span className="muted">{formatDuration(a.totalMs)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h2>Recent activity</h2>
          {!activity || activity.length === 0 ? (
            <p className="muted">No activity recorded yet.</p>
          ) : (
            <ul className="activity-list">
              {activity.map(e => (
                <li key={e.id}>
                  <strong>{e.deviceName}</strong> — {e.app_name}
                  {e.is_idle ? " (idle)" : ""}
                  <div className="muted small">{formatRelativeTime(e.started_at)} · {formatDuration(e.duration_ms)}</div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat-card">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}
