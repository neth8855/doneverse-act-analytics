import { RangeToggle, type Range } from "./RangeToggle";

interface Props {
  subtitle: string;
  range: Range;
  onRangeChange: (range: Range) => void;
}

export function Header({ subtitle, range, onRangeChange }: Props) {
  return (
    <header className="app-header">
      <div className="app-header-titles">
        <h1 className="app-title">
          Doneverse <span className="app-title-accent">Activity</span>
        </h1>
        <p className="app-subtitle">{subtitle}</p>
      </div>
      <RangeToggle range={range} onChange={onRangeChange} />
    </header>
  );
}
