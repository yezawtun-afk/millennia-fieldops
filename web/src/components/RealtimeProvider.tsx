"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRealtime } from "@/hooks/useRealtime";
import type { RealtimeListener, RealtimePayload } from "@/hooks/useRealtime";

// Tables worth pushing to the browser. When any of these change, the dashboard
// can refresh only what matters instead of reloading the page.
//
// Prerequisite: enable Realtime for each table in Supabase
//   (Realtime -> Tables -> toggle on), e.g.:
//   alter publication supabase_realtime add table records, tasks, zones,
//     notifications, profiles, audit_logs;
const CORE_TABLES = [
  "records",
  "tasks",
  "zones",
  "notifications",
  "profiles",
  "audit_logs",
];

interface RealtimeContextValue {
  connected: boolean;
  lastChange: RealtimePayload | null;
  changes: RealtimePayload[];
  subscribe: (listener: RealtimeListener) => () => void;
}

const RealtimeContext =
  createContext<RealtimeContextValue | null>(null);

export function RealtimeProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [connected, setConnected] = useState(false);
  const [lastChange, setLastChange] = useState<RealtimePayload | null>(null);
  const [changes, setChanges] = useState<RealtimePayload[]>([]);
  const listenersRef = useRef<Set<RealtimeListener>>(new Set());

  const subscribe = useCallback((listener: RealtimeListener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const handleChange = useCallback((payload: RealtimePayload) => {
    setLastChange(payload);
    setChanges((prev) => [payload, ...prev].slice(0, 50));
    listenersRef.current.forEach((listener) => listener(payload));
  }, []);

  const { connected: realtimeConnected } = useRealtime({
    tables: CORE_TABLES,
    onChange: handleChange,
  });

  useEffect(() => {
    setConnected(realtimeConnected);
  }, [realtimeConnected]);

  // Keep the page title in sync with the live connection state so a background
  // tab still signals that updates are arriving.
  useEffect(() => {
    const previous = document.title;
    if (connected) {
      document.title = `● ${previous.replace(/^● /, "")}`;
    }
    return () => {
      document.title = previous;
    };
  }, [connected]);

  return (
    <RealtimeContext.Provider
      value={{ connected, lastChange, changes, subscribe }}
    >
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtimeContext() {
  const context = useContext(RealtimeContext);
  if (!context) {
    throw new Error("useRealtimeContext must be used within RealtimeProvider");
  }
  return context;
}
