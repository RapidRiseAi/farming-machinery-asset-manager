import Link from "next/link";
import type { ReactNode } from "react";

import { buttonVariants } from "@/components/ui/button";
import { GetStarted } from "@/components/ui/empty-state";
import { MachinesIcon, PlusIcon } from "@/components/ui/icons";
import { t, type Lang } from "@/lib/i18n";

/**
 * A screen that can do nothing until there is a vehicle: problems, job cards, trips. Each said
 * "nothing here yet" (or "nothing is broken") to a business with no vehicles, with no way on.
 */
export function NeedsVehicle({
  hint,
  canAdd,
  icon,
  locale,
}: {
  /** What this screen will do once there is one. */
  hint: string;
  /** The owner and managers add vehicles; anybody else is told who does. */
  canAdd: boolean;
  icon?: ReactNode;
  locale: Lang;
}) {
  return (
    <GetStarted
      icon={icon ?? <MachinesIcon />}
      title={t(canAdd ? "machines.needOneTitle" : "machines.firstRunTitleOther", locale)}
      hint={canAdd ? hint : t("machines.firstRunHintOther", locale)}
      action={canAdd ? (
        <Link href="/machines/new" className={buttonVariants({ variant: "primary" })}>
          <PlusIcon className="text-lg" />
          {t("machines.add", locale)}
        </Link>
      ) : undefined}
    />
  );
}
