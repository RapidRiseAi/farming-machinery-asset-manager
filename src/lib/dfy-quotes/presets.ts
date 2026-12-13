import { t, type Lang } from "@/lib/i18n";
import { SERVICES, type Service } from "./catalogue";
import { blankQuote, type QuoteDraft, type QuoteLine } from "./model";

export function serviceLine(
  service: Service,
  locale: Lang,
  id: string,
): QuoteLine {
  return {
    id,
    service: service.id,
    category: service.category,
    title: t(`dfy.services.${service.id}.title`, locale),
    scope: "",
    basis: service.basis,
    quantity: 1,
    frequency: service.frequency,
    repeats: 1,
    minutes: service.minutes,
    people: 1,
    humanPercent: 100,
  };
}
export type Preset = "small" | "lodge" | "fleetPreset";
export function quotePreset(preset: Preset, locale: Lang): QuoteDraft {
  const q = blankQuote();
  q.exclusions = t("dfy.contractNote", locale);
  let ids: string[];
  if (preset === "small") {
    q.requirements = t("dfy.pilot", locale);
    q.assets = { light: 1, heavy: 1, equipment: 1, trailers: 0 };
    q.workload.documents = 2;
    ids = [
      "records",
      "due_review",
      "document_file",
      "owner_call",
      "site_visit",
    ];
  } else if (preset === "lodge") {
    q.assets = { light: 8, heavy: 0, equipment: 3, trailers: 1 };
    Object.assign(q.workload, {
      drivers: 10,
      jobs: 4,
      documents: 20,
      fuel: 80,
      checks: 160,
      routes: 8,
      trips: 80,
      suppliers: 3,
    });
    ids = [
      "records",
      "due_review",
      "job_open",
      "job_follow",
      "job_close",
      "driver_call",
      "monthly_report",
      "site_visit",
      "travel",
    ];
  } else {
    q.assets = { light: 10, heavy: 20, equipment: 5, trailers: 10 };
    Object.assign(q.workload, {
      drivers: 35,
      sites: 2,
      jobs: 12,
      trips: 200,
      documents: 60,
      fuel: 180,
      checks: 400,
      routes: 40,
      stops: 80,
      suppliers: 6,
      stock: 100,
    });
    ids = [
      "records",
      "due_review",
      "job_open",
      "job_capture",
      "job_follow",
      "approval",
      "job_close",
      "driver_call",
      "route_plan",
      "route_change",
      "weekly_report",
      "monthly_report",
      "site_visit",
      "travel",
    ];
  }
  q.lines = ids.map((id) =>
    serviceLine(SERVICES.find((s) => s.id === id)!, locale, `preset-${id}`),
  );
  if (preset === "small")
    q.lines = q.lines.map((l) =>
      l.service === "site_visit" ? { ...l, minutes: 20 } : l,
    );
  if (preset !== "small")
    q.lines = q.lines.map((l) =>
      l.service === "route_change"
        ? { ...l, quantity: 8 }
        : l.service === "travel"
          ? { ...l, basis: "sites" }
          : l,
    );
  return q;
}

export function quoteWarnings(q: QuoteDraft): string[] {
  const ids = new Set(q.lines.map((l) => l.service)),
    warnings: string[] = [];
  if (
    ids.has("dispatch_cover") &&
    q.lines.some(
      (l) => l.category === "routes" && l.service !== "dispatch_cover",
    )
  )
    warnings.push("coverWarning");
  if (
    ids.has("site_visit") &&
    q.lines.some((l) =>
      [
        "stock_count",
        "physical_readings",
        "condition_record",
        "refresher",
      ].includes(l.service),
    )
  )
    warnings.push("visitWarning");
  return warnings;
}
