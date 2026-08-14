import { useState } from "react";
import { Overview } from "./Overview";
import { DeviceDetail } from "./DeviceDetail";

/**
 * No router dependency — just two screens and local state. Adding
 * react-router for a 2-page admin dashboard would be more ceremony than the
 * app needs.
 */
export function App() {
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);

  return (
    <div className="app">
      {selectedDeviceId ? (
        <DeviceDetail deviceId={selectedDeviceId} onBack={() => setSelectedDeviceId(null)} />
      ) : (
        <Overview onSelectDevice={setSelectedDeviceId} />
      )}
    </div>
  );
}
