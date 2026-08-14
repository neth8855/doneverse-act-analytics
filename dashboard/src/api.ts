import { useEffect, useState, useCallback } from "react";

const API_BASE = "http://localhost:3001";

export interface DeviceSummary {
  id: string;
  name: string;
  lastSeen: number;
  activeMs: number;
  idleMs: number;
  online: boolean;
}

export interface OverviewData {
  totalDevices: number;
  onlineDevices: number;
  totals: { activeMs: number; idleMs: number };
  topApps: { appName: string; totalMs: number }[];
  byCategory: { category: string; totalMs: number }[];
}

export interface ActivityEvent {
  id: number;
  device_id: string;
  deviceName: string;
  app_name: string;
  app_bundle_id: string;
  window_title: string | null;
  category: string;
  is_idle: number;
  started_at: number;
  ended_at: number;
  duration_ms: number;
}

export interface DeviceDetailSummary {
  device: { id: string; name: string; lastSeen: number };
  totals: { activeMs: number; idleMs: number };
  topApps: { appName: string; totalMs: number }[];
  byCategory: { category: string; totalMs: number }[];
}

async function fetchJSON<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`);
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

export const api = {
  devices: () => fetchJSON<DeviceSummary[]>("/api/devices"),
  overview: (range: "today" | "7d" = "today") => fetchJSON<OverviewData>(`/api/overview?range=${range}`),
  deviceSummary: (id: string, range: "today" | "7d" = "today") =>
    fetchJSON<DeviceDetailSummary>(`/api/devices/${encodeURIComponent(id)}/summary?range=${range}`),
  activity: (deviceId?: string, limit = 50) =>
    fetchJSON<ActivityEvent[]>(
      `/api/activity?limit=${limit}${deviceId ? `&deviceId=${encodeURIComponent(deviceId)}` : ""}`
    )
};

/**
 * Re-runs `fetcher` every `intervalMs` and exposes the latest result. This is
 * the dashboard's only data-fetching mechanism (polling, not websockets —
 * locked decision) since an admin dashboard doesn't need sub-second updates.
 */
export function usePolling<T>(fetcher: () => Promise<T>, intervalMs: number, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    fetcher()
      .then(result => {
        setData(result);
        setError(null);
      })
      .catch(err => setError(err instanceof Error ? err.message : String(err)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    load();
    const id = setInterval(load, intervalMs);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, intervalMs]);

  return { data, error };
}

export function formatDuration(ms: number): string {
  const totalMinutes = Math.round(ms / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return `${hours}h ${minutes}m`;
}

export function formatRelativeTime(epochMs: number): string {
  const diffSec = Math.round((Date.now() - epochMs) / 1000);
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}
