"use client";

// Push-based background updates from Supabase Realtime.
//
// Instead of polling the server every ten seconds, this hook opens a Realtime
// channel per table and calls `onChange` the moment a row is inserted, updated
// or deleted. Callers can then update only the slice of state that changed -
// no full page reload, no re-fetch of unchanged data.
//
// Reconnection is handled by the Supabase client; the hook reports whether at
// least one channel is currently subscribed so the UI can show a "Live"
// indicator and fall back to polling when Realtime is unavailable.

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export type RealtimeEventType = "INSERT" | "UPDATE" | "DELETE";

export interface RealtimePayload {
  table: string;
  eventType: RealtimeEventType;
  record: Record<string, unknown> | null;
  oldRecord: Record<string, unknown> | null;
}

export type RealtimeListener = (payload: RealtimePayload) => void;

interface UseRealtimeProps {
  tables: string[];
  onChange: RealtimeListener;
}

export function useRealtime({ tables, onChange }: UseRealtimeProps) {
  const supabase = createClient();
  const handlerRef = useRef(onChange);
  handlerRef.current = onChange;

  const [connected, setConnected] = useState(false);
  const subscribedRef = useRef<Set<string>>(new Set());
  const channelsRef = useRef<Map<string, ReturnType<typeof supabase.channel>>>(
    new Map()
  );

  const refreshConnected = useCallback(() => {
    setConnected(subscribedRef.current.size > 0);
  }, []);

  useEffect(() => {
    if (!tables.length) {
      setConnected(false);
      return undefined;
    }

    channelsRef.current.forEach((channel) => {
      supabase.removeChannel(channel);
    });
    channelsRef.current.clear();
    subscribedRef.current.clear();

    tables.forEach((table) => {
      const channel = supabase.channel(`realtime:${table}`);

      channel
        .on(
          "postgres_changes",
          {
            event: "*", // INSERT, UPDATE, DELETE
            schema: "public",
            table,
          },
          (payload) => {
            handlerRef.current({
              table,
              eventType: (payload.eventType as RealtimeEventType) ?? "INSERT",
              record: payload.new ?? null,
              oldRecord: payload.old ?? null,
            });
          }
        )
        .subscribe((status) => {
          if (status === "SUBSCRIBED") {
            subscribedRef.current.add(table);
            refreshConnected();
          } else if (
            status === "CHANNEL_ERROR" ||
            status === "TIMED_OUT" ||
            status === "CLOSED"
          ) {
            subscribedRef.current.delete(table);
            refreshConnected();
          }
        });

      channelsRef.current.set(table, channel);
    });

    return () => {
      channelsRef.current.forEach((channel) => {
        supabase.removeChannel(channel);
      });
      channelsRef.current.clear();
      subscribedRef.current.clear();
      setConnected(false);
    };
  }, [tables, supabase, refreshConnected]);

  return { connected };
}
