import type { Lang } from "@/lib/i18n";
import { t } from "@/lib/i18n";
import { SERVICES, supervisorService } from "./catalogue";
import {
  blankQuote,
  unitsFor,
  type QuoteDraft,
  type QuoteLine,
  type CallAnswers,
} from "./model";
import { withPrice, type PriceList } from "./prices";
import { quotePreset, serviceLine, type Preset } from "./presets";

export const questions = [
  "fleet",
  "setup",
  "paper",
  "maintenance",
  "jobs",
  "quotes",
  "drivers",
  "trips",
  "fuel",
  "stock",
  "finance",
  "report",
  "visit",
] as const;
export type Question = (typeof questions)[number];
export type CountKey =
  | "monthlyKm"
  | keyof QuoteDraft["assets"]
  | keyof QuoteDraft["workload"]
  | Exclude<keyof CallAnswers, "choices" | "notes" | "example">;
export const sections = [
  ["fleet", "setup", "paper", "maintenance"],
  ["jobs", "quotes", "drivers", "trips"],
  ["fuel", "stock", "finance", "report", "visit"],
] as const;
export function emptyCall(): CallAnswers {
  return {
    choices: Array(12).fill(-1),
    bookings: 0,
    quotes: 0,
    changes: 0,
    invoices: 0,
    visit: 60,

    tanks: 1,
    movements: 0,
    readings: 0,
  };
}
export function choice(q: QuoteDraft, key: Question) {
  return q.call?.choices[questions.indexOf(key) - 1] ?? -1;
}
export function count(q: QuoteDraft, k: CountKey): number {
  if (k === "monthlyKm") return q.monthlyKm;
  if (k in q.assets) return q.assets[k as keyof QuoteDraft["assets"]];
  if (k in q.workload) return q.workload[k as keyof QuoteDraft["workload"]];
  return (q.call ?? emptyCall())[
    k as Exclude<keyof CallAnswers, "choices" | "notes" | "example">
  ];
}
export function updateCount(q: QuoteDraft, k: CountKey, v: number): QuoteDraft {
  if (k === "monthlyKm") return { ...q, monthlyKm: v };
  if (k in q.assets) return { ...q, assets: { ...q.assets, [k]: v } };
  if (k in q.workload) return { ...q, workload: { ...q.workload, [k]: v } };
  return { ...q, call: { ...(q.call ?? emptyCall()), [k]: v } };
}
export function answer(
  q: QuoteDraft,
  key: Question,
  value: number,
): QuoteDraft {
  const call = q.call ?? emptyCall();
  return {
    ...q,
    ...(key === "visit" && value === 0 ? { monthlyKm: 0 } : {}),
    call: {
      ...call,
      choices: call.choices.map((old, i) =>
        questions[i + 1] === key ? value : old,
      ),
    },
  };
}
export function fields(key: Question, v: number): CountKey[] {
  if (key === "fleet")
    return ["light", "heavy", "equipment", "trailers", "sites"];
  if (v <= 0) return [];
  switch (key) {
    case "paper":
      return v === 1
        ? ["documents"]
        : v === 3
          ? ["readings"]
          : ["documents", "readings"];
    case "maintenance":
      return v === 2 ? ["bookings"] : [];
    case "jobs":
      return ["jobs"];
    case "quotes":
      return ["quotes"];
    case "drivers":
      return v === 1
        ? []
        : v === 2
          ? ["drivers"]
          : v === 3
            ? ["checks"]
            : ["drivers", "checks"];
    case "trips":
      return v === 1
        ? ["routes", "changes"]
        : v === 2
          ? ["trips"]
          : ["trips", "routes", "changes"];
    case "fuel":
      return v === 1 ? ["tanks"] : ["tanks", "fuel"];
    case "stock":
      return v === 1 ? ["stock"] : ["stock", "movements"];
    case "finance":
      return v === 1 ? ["invoices"] : v === 2 ? [] : ["invoices"];
    case "visit":
      return ["visit", "monthlyKm"];
    default:
      return [];
  }
}
export function missing(q: QuoteDraft, key: Question): boolean {
  const v = choice(q, key);
  if (key === "fleet")
    return !unitsFor(q, { basis: "assets", quantity: 0 }) || !q.workload.sites;
  if (v <= 0) return v < 0;

  return fields(key, v).some(
    (k) => k !== "changes" && k !== "monthlyKm" && count(q, k) === 0,
  );
}

// One owner for each catalogue item, including optional tasks that stay off
// until explicitly selected. The labels also explain the quote at review.
export function groupFor(
  line: Pick<QuoteLine, "service" | "category">,
): Question {
  // Fleet counts set quantities. These optional fleet-wide tasks are never
  // added by counting vehicles or sites. Record creation belongs to setup.
  if (
    ["discovery", "records", "asset_change", "multi_site"].includes(
      line.service,
    )
  )
    return "fleet";
  if (line.service === "booking") return "maintenance";
  if (
    [
      "document_file",
      "meter_capture",
      "data_correct",
      "meter_exceptions",
    ].includes(line.service)
  )
    return "paper";
  if (
    ["quote_request", "quote_compare", "supplier_follow"].includes(line.service)
  )
    return "quotes";
  if (line.service === "invoice_check") return "finance";
  if (line.service === "check_review" || line.service === "foreman")
    return "drivers";
  const groups = {
    setup: "setup",
    records: "paper",
    maintenance: "maintenance",
    faults: "jobs",
    jobs: "jobs",
    partners: "quotes",
    parts: "stock",
    fuel: "fuel",
    drivers: "drivers",
    routes: "trips",
    compliance: "maintenance",
    finance: "finance",
    reporting: "report",
    visits: "visit",
    systems: "setup",
  } as const;
  return groups[line.category];
}

export function recommendations(q: QuoteDraft, locale: Lang): QuoteLine[] {
  const lines: QuoteLine[] = [];
  const n = (k: Question) => choice(q, k);
  const a = q.call ?? emptyCall();
  function add(id: string, override: Partial<QuoteLine> = {}) {
    const s = SERVICES.find((x) => x.id === id)!;
    const row = { ...serviceLine(s, locale, "call-" + id), ...override };
    if (unitsFor(q, row) > 0 && row.minutes > 0) lines.push(row);
  }
  if (n("setup") === 1) add("import_prepare");
  if (n("setup") === 2)
    for (const id of [
      "light_setup",
      "heavy_setup",
      "equipment_setup",
      "trailer_setup",
    ])
      add(id);
  if ([1, 2].includes(n("paper"))) add("document_file");
  if ([2, 3].includes(n("paper")))
    add("meter_capture", { quantity: a.readings });
  if (n("maintenance") > 0) {
    add("due_review");
  }
  if (n("maintenance") === 2) add("booking", { quantity: a.bookings });
  if (n("jobs") > 0) {
    add("job_open");
    if (n("jobs") === 2) {
      add("job_capture");
      add("approval");
    }
    add("job_follow");
    add("job_close");
  }
  if (n("quotes") > 0) {
    add("quote_request", { quantity: a.quotes });
    if (n("quotes") === 2) add("supplier_follow", { quantity: a.quotes });
  }
  if (n("drivers") === 1)
    add("driver_call", {
      id: "call-foreman",
      service: "foreman",
      minutes: supervisorService.minutes,
      title: t("dfy.call.foreman", locale),
      basis: "sites",
      frequency: "weekly",
    });
  if ([2, 4].includes(n("drivers"))) add("driver_call");
  if ([3, 4].includes(n("drivers"))) add("check_review");
  if ([1, 3].includes(n("trips"))) {
    add("route_plan");
    add("route_change", { quantity: a.changes });
  }
  if ([2, 3].includes(n("trips"))) {
    add("trip_create");
    add("dispatch");
  }
  if (n("fuel") === 2) add("fuel_capture");
  if (n("fuel") > 0) add("fuel_review", { quantity: a.tanks });
  if (n("stock") > 0) add("reorder_review");
  if (n("stock") === 2) add("stock_movement", { quantity: a.movements });
  if ([1, 3].includes(n("finance")))
    add("invoice_check", { quantity: a.invoices });
  if ([2, 3].includes(n("finance"))) add("budget_review");
  if (n("report") === 1) add("owner_call");
  if (n("report") === 3) add("weekly_report");
  if ([2, 3].includes(n("report"))) add("monthly_report");
  if (n("report") === 4) add("forward_export");
  if (n("visit") === 1) {
    add("site_visit", { minutes: a.visit });
  }
  return lines;
}

// Reconcile only what changed. Keep hand-added work, overrides and explicit
// removals on unrelated answers. The reported volume controls linked rows.
export function reviseCall(
  prev: QuoteDraft,
  next: QuoteDraft,
  locale: Lang,
  prices: PriceList = {},
): QuoteDraft {
  const old = recommendations(prev, locale),
    fresh = recommendations(next, locale);
  const manual = prev.lines.filter((l) => !l.id.startsWith("call-"));
  const lines: QuoteLine[] = [];
  for (const row of fresh) {
    const before = old.find((l) => l.id === row.id),
      existing = prev.lines.find((l) => l.id === row.id);
    if (existing && before) {
      lines.push({
        ...existing,
        ...(before.minutes !== row.minutes ? { minutes: row.minutes } : {}),
        ...(before.quantity !== row.quantity ? { quantity: row.quantity } : {}),
      });
    } else if (!before && !manual.some((l) => l.service === row.service)) {
      const added = withPrice(row, prices);
      // An explicit on-site duration takes priority when restoring a zero-minute visit.
      if (row.service === "site_visit" && prev.call?.visit !== next.call?.visit)
        added.minutes = row.minutes;
      lines.push(added);
    }
  }
  const site = lines.find((l) => l.service === "site_visit");
  return {
    ...next,
    ...(site && next.call
      ? { call: { ...next.call, visit: site.minutes } }
      : {}),
    lines: [...lines, ...manual],
  };
}

export function startCall(preset: Preset | "blank", locale: Lang): QuoteDraft {
  const q = preset === "blank" ? blankQuote() : quotePreset(preset, locale);
  q.requirements = "";
  q.exclusions = t("dfy.contractNote", locale);
  q.call = emptyCall();
  if (preset === "blank") return q;
  q.call.example = true;
  q.call.choices =
    preset === "small"
      ? [0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 1, 1]
      : preset === "lodge"
        ? [0, 0, 1, 1, 0, 2, 0, 0, 0, 0, 2, 1]
        : [0, 0, 1, 2, 0, 2, 1, 0, 0, 0, 3, 1];
  q.call.visit = preset === "small" ? 20 : 60;
  q.call.changes = preset === "fleetPreset" ? 8 : 0;
  q.lines = recommendations(q, locale);
  return q;
}
