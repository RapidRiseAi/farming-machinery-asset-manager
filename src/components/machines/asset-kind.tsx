import Link from "next/link";

import { cn } from "@/components/ui/cn";
import { t, type Lang } from "@/lib/i18n";
import type { AssetView } from "./asset-views";
import { CheckIcon } from "@/components/ui/icons";
import { Disclosure } from "@/components/ui/disclosure";
import { ListHeading } from "@/components/ui/link-row";

/**
 * "Which kind is this?", asked before anything else on the add page, with what each can
 * really do (decision register of 12 November 2026, decisions 3 and 33). Two links rather
 * than radios, so the form below reloads with the right type list and works without
 * JavaScript. The words are capabilities, never importance: a large pump is still
 * support equipment, a parked bakkie is still a fleet asset.
 */
export function AssetKindChooser({
  current,
  hrefFor,
  locale,
}: {
  current: AssetView;
  hrefFor: (kind: AssetView) => string;
  locale: Lang;
}) {
  const kinds: { key: AssetView; title: string; short: string; who: string; has: string[]; not?: string }[] = [
    {
      key: "fleet",
      title: t("assets.kindFleetTitle", locale),
      short: t("assets.kindFleetShort", locale),
      who: t("assets.kindFleetWho", locale),
      has: [t("assets.kindFleetHas1", locale), t("assets.kindFleetHas2", locale), t("assets.kindFleetHas3", locale)],
    },
    {
      key: "equipment",
      title: t("assets.kindEquipmentTitle", locale),
      short: t("assets.kindEquipmentShort", locale),
      who: t("assets.kindEquipmentWho", locale),
      has: [t("assets.kindEquipmentHas1", locale), t("assets.kindEquipmentHas2", locale), t("assets.kindEquipmentHas3", locale)],
      not: t("assets.kindEquipmentNot", locale),
    },
  ];
  return (
    <section aria-labelledby="asset-kind-heading" className="flex flex-col gap-3">
      <ListHeading id="asset-kind-heading">
        {t("assets.kindQuestion", locale)}
      </ListHeading>
      <div className="grid gap-3 sm:grid-cols-2">
        {kinds.map((k) => {
          const on = k.key === current;
          return (
            <Link
              key={k.key}
              href={hrefFor(k.key)}
              aria-current={on ? "page" : undefined}
              className={cn(
                "focus-ring flex items-start gap-3 rounded-2xl border p-4 text-sm transition-colors",
                on ? "border-brand-600 bg-brand-tint ring-1 ring-brand-600" : "border-sand-200 bg-surface hover:border-sand-300",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border text-sm",
                  on ? "border-brand-600 bg-brand-600 text-white" : "border-edge-mid text-transparent",
                )}
              >
                <CheckIcon />
              </span>
              <span className="min-w-0">
                <span className="block font-semibold text-ink">
                  {k.title}
                  {on ? <span className="sr-only"> ({t("assets.kindChosen", locale)})</span> : null}
                </span>
                <span className="mt-0.5 block text-ink-muted">{k.short}</span>
              </span>
            </Link>
          );
        })}
      </div>
      <Disclosure variant="inline" summary={t("assets.kindDifference", locale)}>
        <div className="grid gap-4 text-sm sm:grid-cols-2">
          {kinds.map((k) => (
            <div key={k.key} className="flex flex-col gap-2">
              <p className="font-semibold text-ink">{k.title}</p>
              <p className="text-ink-muted">{k.who}</p>
              <ul className="list-disc pl-5 text-ink">
                {k.has.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              {k.not ? <p className="text-ink-muted">{k.not}</p> : null}
            </div>
          ))}
        </div>
      </Disclosure>
    </section>
  );
}
