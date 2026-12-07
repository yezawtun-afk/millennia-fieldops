"use client";

// Keeps the page current without reloading it.
//
//  1. Supabase Realtime (push) - on table change, refresh the route in place
//     via router.refresh(). Client-side: same page, forms/text/scroll survive.
//  2. Polling fallback - when Realtime is disconnected, refetch every 10s.
//
// Badge shows the active source: "Live" (Realtime), countdown (polling),
// "Updating..." / "Updated just now" around a refresh.

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { useI18n } from "@/i18n";
import { useRealtimeContext } from "@/components/RealtimeProvider";

const POLL_MS = 10_000;
const MIN_GAP_MS = 3_000;
const UPDATED_HOLD_MS = 2_000;
const MIN_SPIN_MS = 500;
const TICK_MS = 500;

type Phase = "live" | "updating" | "updated" | "polling" | "paused" | "offline";

export function AutoRefresh() {
  const router = useRouter();
  const pathname = usePathname();
  const { t } = useI18n();
  const [isPending, startTransition] = useTransition();
  const [phase, setPhase] = useState<Phase>("polling");
  const [seconds, setSeconds] = useState(POLL_MS / 1000);
  const { connected, subscribe } = useRealtimeContext();

  const nextRunRef = useRef(Date.now() + POLL_MS);
  const lastRunRef = useRef(Date.now());
  const holdUntilRef = useRef(0);
  const spinUntilRef = useRef(0);
  const pendingRef = useRef(false);
  const wasPendingRef = useRef(false);

  useEffect(() => {
    pendingRef.current = isPending;
  }, [isPending]);

  const refresh = useCallback(() => {
    const now = Date.now();
    lastRunRef.current = now;
    nextRunRef.current = now + POLL_MS;
    spinUntilRef.current = now + MIN_SPIN_MS;
    startTransition(() => router.refresh());
  }, [router]);

  // Realtime push: refresh the route whenever a watched table changes.
  useEffect(() => {
    if (!connected) return;
    const unsubscribe = subscribe(() => {
      setPhase("updating");
      refresh();
    });
    return unsubscribe;
  }, [connected, subscribe, refresh]);

  const tick = useCallback(() => {
    if (connected) {
      setPhase("live");
      return;
    }
    if (document.visibilityState !== "visible") {
      setPhase("paused");
      return;
    }
    if (navigator.onLine === false) {
      setPhase("offline");
      return;
    }
    if (pendingRef.current) {
      setPhase("updating");
      return;
    }

    const now = Date.now();
    if (now < spinUntilRef.current) {
      setPhase("updating");
      return;
    }
    if (now < holdUntilRef.current) {
      setPhase("updated");
      return;
    }
    if (now >= nextRunRef.current) {
      if (now - lastRunRef.current >= MIN_GAP_MS) {
        refresh();
        return;
      }
      nextRunRef.current = lastRunRef.current + POLL_MS;
    }

    setPhase("polling");
    setSeconds(Math.max(1, Math.ceil((nextRunRef.current - now) / 1000)));
  }, [connected, refresh]);

  useEffect(() => {
    if (isPending) {
      wasPendingRef.current = true;
      setPhase("updating");
      return;
    }
    if (wasPendingRef.current) {
      wasPendingRef.current = false;
      holdUntilRef.current = Date.now() + UPDATED_HOLD_MS;
      setPhase(Date.now() < spinUntilRef.current ? "updating" : "updated");
    }
  }, [isPending]);

  useEffect(() => {
    const now = Date.now();
    lastRunRef.current = now;
    nextRunRef.current = now + POLL_MS;
    holdUntilRef.current = 0;
    spinUntilRef.current = 0;
    setPhase(connected ? "live" : "polling");
    setSeconds(POLL_MS / 1000);
  }, [pathname, connected]);

  useEffect(() => {
    tick();
    const timer = window.setInterval(tick, TICK_MS);
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("online", tick);
    window.addEventListener("offline", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("online", tick);
      window.removeEventListener("offline", tick);
    };
  }, [tick]);

  const label =
    phase === "live"
      ? t("Live")
      : phase === "updating"
        ? t("Updating...")
        : phase === "updated"
          ? t("Updated just now")
          : phase === "paused"
            ? t("Paused")
            : phase === "offline"
              ? t("Offline")
              : t("Refreshing in {seconds}s\u2026", { seconds });

  const active =
    phase === "live" ||
    phase === "updating" ||
    phase === "updated" ||
    phase === "polling";

  return (
    <span
      className={`hidden min-w-[148px] shrink-0 items-center justify-center gap-1.5 rounded-full border py-1 pl-2 pr-2.5 md:inline-flex ${
        active ? "border-accent/25 bg-accent-soft" : "border-line bg-sheet"
      }`}
      title={t("This page updates on its own")}
    >
      <span className="relative flex h-1.5 w-1.5 items-center justify-center" aria-hidden="true">
        {phase === "updating" ? (
          <span className="absolute h-1.5 w-1.5 rounded-full bg-accent/50 motion-safe:animate-ping" />
        ) : null}
        <span
          className={`relative h-1.5 w-1.5 rounded-full ${
            active ? "bg-accent" : phase === "offline" ? "bg-negative/60" : "bg-faint/60"
          }`}
        />
      </span>
      <span
        className={`whitespace-nowrap text-[11px] font-medium leading-none ${
          active ? "text-accent" : "text-muted"
        }`}
        aria-hidden="true"
      >
        {label}
      </span>
      <span className="sr-only">{t("This page updates on its own")}</span>
      <RefreshCw
        className={`h-3 w-3 shrink-0 ${
          active ? "text-accent" : "text-muted"
        } ${phase === "updating" ? "motion-safe:animate-spin" : ""}`}
        aria-hidden="true"
      />
    </span>
  );
}
