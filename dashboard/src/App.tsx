import { useState } from "react";
import { Overview } from "./Overview";
import { DeviceDetail } from "./DeviceDetail";
import { Header } from "./Header";
import type { Range } from "./RangeToggle";

/**
 * No router dependency — just two screens and local state. Adding
 * react-router for a 2-page admin dashboard would be more ceremony than the
 * app needs.
 */
export function App() {
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [range, setRange] = useState<Range>("today");

  return (
    <div className="app">
      <Header
        subtitle={selectedDeviceId ? "Device Detail" : "Overview"}
        range={range}
        onRangeChange={setRange}
      />
      {selectedDeviceId ? (
        <DeviceDetail deviceId={selectedDeviceId} range={range} onBack={() => setSelectedDeviceId(null)} />
      ) : (
        <Overview range={range} onSelectDevice={setSelectedDeviceId} />
      )}
    </div>
  );
}
