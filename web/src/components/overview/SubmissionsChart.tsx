"use client";

// The submissions chart owns its own period switch. Both series arrive with the
// page, so changing week to month is a state change, not a navigation: the old
// links re-ran every dashboard query to draw the same card with other bars.
import { useState } from "react";
import { SectionCard } from "@/components/ui";
import { WeekBars, type WeekBar } from "./WeekBars";

type Span = "week" | "month";

export function SubmissionsChart({
  title,
  hintWeek,
  hintMonth,
  weekly,
  monthly,
  weekLabel,
  monthLabel,
  unit,
  emptyWeek,
  emptyMonth,
  week,
  month,
}: {
  title: string;
  hintWeek: string;
  hintMonth: string;
  weekly: string;
  monthly: string;
  weekLabel: string;
  monthLabel: string;
  unit: string;
  emptyWeek: string;
  emptyMonth: string;
  week: WeekBar[];
  month: WeekBar[];
}) {
  const [span, setSpan] = useState<Span>("week");
  const data = span === "month" ? month : week;
  const total = data.reduce((sum, day) => sum + day.value, 0);

  const options: { key: Span; label: string }[] = [
    { key: "week", label: weekly },
    { key: "month", label: monthly },
  ];

  return (
    <SectionCard
      title={title}
      hint={span === "month" ? hintMonth : hintWeek}
      action={
        <div className="flex items-center gap-2">
          <span className="whitespace-nowrap num text-[12px] text-muted">
            {total}
            <span className="ml-1.5 font-sans text-[11px] text-faint">
              {span === "month" ? monthLabel : weekLabel}
            </span>
          </span>
          <div
            role="group"
            aria-label={title}
            className="flex divide-x divide-line overflow-hidden rounded-full border border-control"
          >
            {options.map((option) => {
              const active = span === option.key;
              return (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => setSpan(option.key)}
                  aria-pressed={active}
                  className={`flex h-7 items-center px-2.5 text-[11px] font-medium transition-colors ${
                    active ? "bg-accent-soft text-accent" : "text-muted hover:text-ink"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      }
    >
      <WeekBars
        data={data}
        height={168}
        unit={unit}
        dense={span === "month"}
        labelEvery={span === "month" ? 5 : 1}
        emptyLabel={span === "month" ? emptyMonth : emptyWeek}
      />
    </SectionCard>
  );
}
