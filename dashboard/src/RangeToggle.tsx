export type Range = "today" | "7d";

interface Props {
  range: Range;
  onChange: (range: Range) => void;
}

/** Today / 7 days toggle — wires the UI up to the ?range= param every read
 * endpoint already supports server-side (it was previously unused by the
 * dashboard, which hardcoded "today"). */
export function RangeToggle({ range, onChange }: Props) {
  return (
    <div className="range-toggle" role="group" aria-label="Time range">
      <button
        className={range === "today" ? "range-btn range-btn-active" : "range-btn"}
        onClick={() => onChange("today")}
      >
        Today
      </button>
      <button
        className={range === "7d" ? "range-btn range-btn-active" : "range-btn"}
        onClick={() => onChange("7d")}
      >
        7 days
      </button>
    </div>
  );
}
