// Shared labels, colours and date helpers for the dashboard.
import type {
  HazardSeverity,
  RecordStatus,
  RecordType,
  RemediationPriority,
  UserRole,
} from "./types";

export const TYPE_LABELS: Record<RecordType, string> = {
  flora: "Flora",
  soil_water: "Soil/Water",
  hazard: "Hazard",
};

export const ROLE_LABELS: Record<UserRole, string> = {
  field_worker: "Field worker",
  supervisor: "Supervisor",
  admin: "Administrator",
};

export const STATUS_LABELS: Record<RecordStatus, string> = {
  pending: "Pending review",
  approved: "Approved",
  rejected: "Rejected",
};

export const SEVERITY_LABELS: Record<HazardSeverity, string> = {
  low: "Low",
  medium: "Medium",
  critical: "Critical",
};

export const TYPE_STYLES: Record<RecordType, string> = {
  flora: "bg-flora-soft text-flora",
  soil_water: "bg-water-soft text-water",
  hazard: "bg-hazard-soft text-hazard",
};

export const TYPE_DOT_CLASSES: Record<RecordType, string> = {
  flora: "bg-flora",
  soil_water: "bg-water",
  hazard: "bg-hazard",
};

export const TYPE_TILE_STYLES: Record<RecordType, string> = {
  flora: "bg-flora-soft text-flora",
  soil_water: "bg-water-soft text-water",
  hazard: "bg-hazard-soft text-hazard",
};

export const STATUS_STYLES: Record<RecordStatus, string> = {
  pending: "bg-warning-soft text-warning-ink",
  approved: "bg-positive-soft text-positive-ink",
  rejected: "bg-negative-soft text-negative-ink",
};

export const SEVERITY_STYLES: Record<HazardSeverity, string> = {
  low: "bg-sev-low/10 text-sev-low",
  medium: "bg-sev-medium/10 text-sev-medium",
  critical: "bg-sev-critical/10 text-sev-critical",
};

// Remediation is a work-order priority, not a hazard severity: the supervisor
// can raise it ("this culvert floods the path") or lower it.
export const PRIORITY_LABELS: Record<RemediationPriority, string> = {
  low: "Low priority",
  medium: "Medium priority",
  high: "High priority",
};

export const PRIORITY_STYLES: Record<RemediationPriority, string> = {
  low: "bg-panel text-muted",
  medium: "bg-warning-soft text-warning-ink",
  high: "bg-negative-soft text-negative-ink",
};

export const PRIORITY_ORDER: Record<RemediationPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

// Chart colours are CSS variables so one definition serves the light and dark
// themes. Anything drawing with them must put them in CSS (style or a class),
// never into a canvas or a Leaflet option - see MAP_MARKER_COLORS below.
export const TYPE_CHART_COLORS: Record<RecordType, string> = {
  flora: "var(--chart-flora)",
  soil_water: "var(--chart-water)",
  hazard: "var(--chart-hazard)",
};

export const SEVERITY_CHART_COLORS: Record<HazardSeverity, string> = {
  low: "var(--chart-sev-low)",
  medium: "var(--chart-sev-medium)",
  critical: "var(--chart-sev-critical)",
};

// The weekly stacked chart reads bottom to top: approved, pending, rejected.
export const STATUS_CHART_COLORS: Record<RecordStatus, string> = {
  approved: "var(--chart-approved)",
  pending: "var(--chart-pending)",
  rejected: "var(--chart-rejected)",
};

// The hazard categories are a composition, not an alarm: one green ramp from
// deep forest to a soft sage. The mix is sorted biggest-share-first, so the
// strongest slice is always the one that matters most and the ring never turns
// into a rainbow. The legend carries the names; the shades only separate.
export const HAZARD_MIX_RAMP = [
  "var(--chart-ramp-1)",
  "var(--chart-ramp-2)",
  "var(--chart-ramp-3)",
  "var(--chart-ramp-4)",
  "var(--chart-ramp-5)",
];

export const UNCATEGORISED_COLOR = "var(--chart-muted)";

// The health score's three bands, and the neutral used before there is enough
// data to judge.
export const SCORE_BAND_COLORS: Record<string, string> = {
  good: "var(--chart-good)",
  warning: "var(--chart-warning)",
  critical: "var(--chart-hazard)",
  unknown: "var(--chart-unknown)",
};

// The single chart hue, and the ramp used where severity has to advance.
export const CHART_HUE = "var(--chart-hue)";

// Leaflet writes colours straight into SVG attributes and cannot resolve a CSS
// variable, so map pins get literal mid-tones chosen to read on both the light
// OSM tiles and the dark basemap. They are deliberately a little softer than
// the chart hues, because a pin sits on terrain rather than on a flat panel.
export const MAP_MARKER_COLORS: Record<RecordType, string> = {
  flora: "#3fae7c",
  soil_water: "#4f9fe0",
  hazard: "#e2555b",
};

export const GROWTH_STAGES = ["Not specified", "Seedling", "Sapling", "Mature"];
export const HEALTH_CONDITIONS = ["Healthy", "Stressed", "Diseased", "Dying", "Dead"];
export const HAZARD_TYPES = [
  "Fallen debris",
  "Eroded ground",
  "Blocked drainage",
  "Silt runoff",
  "Rockfall risk",
];
export const READING_TYPES = ["pH", "Moisture", "Water level", "Turbidity", "Temperature", "Soil depth"];

export function formatDate(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

// The subtitle line for a record: species, hazard type or reading.
export function recordSubtitle(record: {
  type: RecordType;
  species_name?: string | null;
  hazard_type?: string | null;
  reading_type?: string | null;
  reading_value?: number | null;
  reading_unit?: string | null;
}): string {
  if (record.type === "flora") return record.species_name || "Flora observation";
  if (record.type === "hazard") return record.hazard_type || "Hazard observation";
  const value = record.reading_value == null ? "" : ` ${record.reading_value}`;
  const unit = record.reading_unit ? ` ${record.reading_unit}` : "";
  return `${record.reading_type || "Soil & water"}${value}${unit}`.trim();
}

// ---------------------------------------------------------------------------
// The repair loop
//
// A hazard is reported, approved, assigned, fixed, verified and closed. These
// helpers name each stage once so the record page, the list and the dashboard
// cannot disagree about what "waiting" means.
// ---------------------------------------------------------------------------

export type WorkStage = "unassigned" | "assigned" | "verify" | "closed" | "none";

export function workStage(record: {
  type: RecordType;
  /** A task has no review step: writing it is the approval. */
  status?: RecordStatus | null;
  assigned_to?: string | null;
  completed_at?: string | null;
  closed_at?: string | null;
}): WorkStage {
  if (record.status && record.status !== "approved") return "none";
  if (record.closed_at) return "closed";
  if (record.completed_at) return "verify";
  if (record.assigned_to) return "assigned";
  return "unassigned";
}

// `due_on` is a calendar date, not a timestamp. Reading it as local noon keeps
// the day the same in every timezone, which a bare `new Date("2026-10-30")`
// does not (it is parsed as UTC midnight and can show as the 29th).
function parseDueOn(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day, 12, 0, 0, 0);
}

export function formatDueDate(value: string | null | undefined): string {
  if (!value) return "-";
  const date = parseDueOn(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

// Days until the due date: negative means overdue, 0 means today.
export function daysUntilDue(value: string | null | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const due = parseDueOn(value);
  if (Number.isNaN(due.getTime())) return null;
  const today = new Date(now);
  today.setHours(12, 0, 0, 0);
  return Math.round((due.getTime() - today.getTime()) / 86_400_000);
}

export function isOverdue(
  record: { due_on?: string | null; closed_at?: string | null },
  now = Date.now()
): boolean {
  if (!record.due_on || record.closed_at) return false;
  const days = daysUntilDue(record.due_on, now);
  return days !== null && days < 0;
}
