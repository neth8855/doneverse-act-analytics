import { useState } from "react";
import { api, usePolling, formatDuration, formatRelativeTime, type ActivitySortKey, type DeviceSummary } from "./api";
import type { Range } from "./RangeToggle";

interface Props {
  range: Range;
  devices: DeviceSummary[];
}

const PAGE_SIZE_OPTIONS = [10, 15, 25, 50, 100];

interface SortHeaderProps {
  label: string;
  column: ActivitySortKey;
  sort: ActivitySortKey;
  dir: "asc" | "desc";
  onSort: (column: ActivitySortKey) => void;
}

function SortHeader({ label, column, sort, dir, onSort }: SortHeaderProps) {
  const active = sort === column;
  return (
    <th
      className={active ? "th-sortable th-sortable-active" : "th-sortable"}
      onClick={() => onSort(column)}
      role="button"
      aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}
    >
      {label} {active ? (dir === "asc" ? "↑" : "↓") : ""}
    </th>
  );
}

/**
 * Recent Activity panel: filterable (device / category / active-idle),
 * sortable (click any column header), paginated (adjustable page size),
 * with a live count + active/idle totals line for whatever the current
 * filter matches — not just the rows on the current page.
 */
export function RecentActivity({ range, devices }: Props) {
  const [deviceId, setDeviceId] = useState("");
  const [category, setCategory] = useState("");
  const [idleFilter, setIdleFilter] = useState<"" | "true" | "false">("");
  const [sort, setSort] = useState<ActivitySortKey>("started_at");
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [pageSize, setPageSize] = useState(15);
  const [page, setPage] = useState(0);

  const resetToFirstPage = () => setPage(0);

  const { data, error } = usePolling(
    () =>
      api.activity({
        range,
        deviceId: deviceId || undefined,
        category: category || undefined,
        isIdle: idleFilter === "" ? undefined : idleFilter === "true",
        sort,
        dir,
        limit: pageSize,
        offset: page * pageSize
      }),
    7000,
    [range, deviceId, category, idleFilter, sort, dir, pageSize, page]
  );

  const handleSort = (column: ActivitySortKey) => {
    if (sort === column) {
      setDir(dir === "asc" ? "desc" : "asc");
    } else {
      setSort(column);
      setDir("desc");
    }
    resetToFirstPage();
  };

  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const rangeStart = total === 0 ? 0 : page * pageSize + 1;
  const rangeEnd = Math.min(total, (page + 1) * pageSize);

  return (
    <section>
      <h2>Recent activity</h2>

      {error && <div className="banner banner-error">Failed to load activity: {error}</div>}

      <div className="filter-row">
        <select
          id="activity-filter-device"
          name="device"
          aria-label="Filter by device"
          value={deviceId}
          onChange={e => {
            setDeviceId(e.target.value);
            resetToFirstPage();
          }}
        >
          <option value="">All devices</option>
          {devices.map(d => (
            <option key={d.id} value={d.id}>{d.name}</option>
          ))}
        </select>

        <select
          id="activity-filter-category"
          name="category"
          aria-label="Filter by category"
          value={category}
          onChange={e => {
            setCategory(e.target.value);
            resetToFirstPage();
          }}
        >
          <option value="">All categories</option>
          <option value="productive">Productive</option>
          <option value="neutral">Neutral</option>
          <option value="distracting">Distracting</option>
          <option value="uncategorized">Uncategorized</option>
        </select>

        <select
          id="activity-filter-idle"
          name="state"
          aria-label="Filter by active/idle state"
          value={idleFilter}
          onChange={e => {
            setIdleFilter(e.target.value as "" | "true" | "false");
            resetToFirstPage();
          }}
        >
          <option value="">Active + idle</option>
          <option value="false">Active only</option>
          <option value="true">Idle only</option>
        </select>

        <label className="page-size-label" htmlFor="activity-page-size">
          Rows:
          <select
            id="activity-page-size"
            name="pageSize"
            value={pageSize}
            onChange={e => {
              setPageSize(Number(e.target.value));
              resetToFirstPage();
            }}
          >
            {PAGE_SIZE_OPTIONS.map(n => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </label>
      </div>

      {data && (
        <p className="muted small activity-totals">
          {total === 0 ? "0 events" : `${total} event${total === 1 ? "" : "s"}`} matching filters
          {" · "}Active {formatDuration(data.totals.activeMs)}
          {" · "}Idle {formatDuration(data.totals.idleMs)}
        </p>
      )}

      {!data ? (
        <p className="muted">Loading…</p>
      ) : data.rows.length === 0 ? (
        <p className="muted">No activity matches the current filters.</p>
      ) : (
        <>
          <table>
            <thead>
              <tr>
                <SortHeader label="Device" column="device_name" sort={sort} dir={dir} onSort={handleSort} />
                <SortHeader label="App" column="app_name" sort={sort} dir={dir} onSort={handleSort} />
                <th>Category</th>
                <th>State</th>
                <SortHeader label="Started" column="started_at" sort={sort} dir={dir} onSort={handleSort} />
                <SortHeader label="Duration" column="duration_ms" sort={sort} dir={dir} onSort={handleSort} />
              </tr>
            </thead>
            <tbody>
              {data.rows.map(e => (
                <tr key={e.id}>
                  <td>{e.deviceName}</td>
                  <td>{e.app_name}</td>
                  <td>
                    <span className={`category-dot category-${e.category}`} /> {e.category}
                  </td>
                  <td>{e.is_idle ? "Idle" : "Active"}</td>
                  <td>{formatRelativeTime(e.started_at)}</td>
                  <td>{formatDuration(e.duration_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="pagination-row">
            <span className="muted small">
              Showing {rangeStart}-{rangeEnd} of {total}
            </span>
            <div className="pagination-buttons">
              <button disabled={page === 0} onClick={() => setPage(p => Math.max(0, p - 1))}>
                Prev
              </button>
              <span className="muted small">Page {page + 1} of {totalPages}</span>
              <button disabled={page + 1 >= totalPages} onClick={() => setPage(p => p + 1)}>
                Next
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
