"use client";

import { useEffect } from "react";
import { t, type Lang } from "@/lib/i18n";
import { listMutations, subscribe } from "@/lib/offline/queue";
import { storedActorId } from "@/lib/offline/capture";
import { createdBy, fieldOf, localChoices, type LocalKind } from "@/lib/offline/local-records";
import type { QueuedMutation } from "@/lib/offline/types";

/** The pickers that can name a record made offline, by the field they send. */
const PICKS: Record<string, LocalKind> = {
  machine_id: "machine",
  partner_client_id: "client",
  partner_client_vehicle_id: "client_vehicle",
};

/**
 * A record made on this phone with no signal can be chosen in other forms before it is sent
 * (records made offline): a new client in "New quote or invoice", a new vehicle where a vehicle is
 * picked. The pickers are drawn by FLEETWISE, which does not have the record yet, so its choice is
 * added the moment the person opens a picker, marked "not sent yet". Saved now, the form names the
 * record by the id it will have, and is sent after it.
 */
export function OfflineChoices({ locale }: { locale: Lang }) {
  useEffect(() => {
    let items: QueuedMutation[] = [];
    const load = () => {
      const me = storedActorId();
      void listMutations()
        .then((all) => {
          items = all.filter((m) => m.scope === "app" && Boolean(me) && m.actor_id === me);
        })
        .catch(() => undefined);
    };
    load();
    const unsub = subscribe(load);
    const mark = t("offline.notSentYet", locale);
    const offer = (event: Event) => {
      const select = event.target instanceof Element ? event.target.closest("select") : null;
      const kind = select ? PICKS[select.name] : undefined;
      if (!select || !kind || !items.length) return;
      const have = new Set(Array.from(select.options).map((o) => o.value));
      let choices = localChoices(kind, items);
      // A client's vehicle only under its own client.
      if (kind === "client_vehicle") {
        const client = (select.form?.elements.namedItem("partner_client_id") as HTMLSelectElement | HTMLInputElement | null)?.value;
        const ofClient = new Set(
          items.filter((m) => createdBy(m)?.kind === "client_vehicle" && fieldOf(m, "client_id") === client).map((m) => createdBy(m)?.id),
        );
        choices = choices.filter((c) => ofClient.has(c.id));
      }
      for (const c of choices) {
        if (have.has(c.id)) continue;
        const option = document.createElement("option");
        option.value = c.id;
        option.textContent = `${c.label} (${mark})`;
        option.dataset.offlineChoice = "1";
        select.appendChild(option);
      }
    };
    for (const type of ["pointerdown", "focusin", "keydown"]) document.addEventListener(type, offer, true);
    return () => {
      unsub();
      for (const type of ["pointerdown", "focusin", "keydown"]) document.removeEventListener(type, offer, true);
    };
  }, [locale]);
  return null;
}
