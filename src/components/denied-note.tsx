import { Flash } from "@/components/ui/flash";
import type { Role } from "@/lib/auth";
import { t, type Lang } from "@/lib/i18n";

/**
 * Why somebody stands on their own home instead of the page they asked for (`?denied=1`, from
 * the role checks in lib/auth). Only the driver's home and Rapid Rise's said it; on the
 * dashboard, the vehicle list and the contractor's home the screen changed without a word.
 */
export function DeniedNote({ denied, role, locale }: { denied?: string; role: Role; locale: Lang }) {
  if (!denied) return null;
  const message =
    role === "operator" ? (
      <>
        <span className="font-semibold">{t("ui.deniedTitle", locale)}</span>{". "}
        {t("ui.deniedBody", locale)}
      </>
    ) : (
      t(role === "workshop" ? "ui.deniedPartner" : role === "rr_admin" ? "errors.forbidden" : "ui.deniedPage", locale)
    );
  return <Flash tone="info" message={message} />;
}
