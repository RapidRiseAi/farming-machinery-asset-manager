import { Flash, KeepResultParams } from "@/components/ui/flash";
import { ResultNotice } from "@/components/ui/clear-result-params";
import { t, type Lang } from "@/lib/i18n";
import { savedIsTransient, type SavedNotice } from "@/lib/billing/view";

/** The one result key billing reports through; see the note on `SavedMessage`. */
const SAVED_ONLY: readonly string[] = ["saved"];

/**
 * What a billing action just did, said once and in the right place.
 *
 * Shared by `/billing` and `/admin/billing`, so the two screens present an outcome the same
 * way as well as in the same words (`savedNotice`).
 *
 * A confirmation is a notice just above the phone's tab bar, so it overlays the page
 * instead of pushing everything down on every action, and it clears itself. Anything
 * that must stay, `savedIsTransient` is false, which includes the "we are checking that
 * payment, do not pay again" message, is the ordinary inline `Flash`, exactly as before.
 *
 * The notice also takes `?saved=` out of the address bar once it is showing, so a refresh or
 * a Back does not announce the charge a second time. ONLY `saved`: `/billing` keeps its
 * `panel`, `change` and `checkout` steps in the URL. The sticky kind keeps its parameter
 * on purpose: "we are checking that payment, do not pay again" must survive a refresh,
 * which is exactly when someone is tempted to pay again. `KeepResultParams` guards it
 * from the page's OTHER Flashes too (the card-expiry warning renders on every visit and
 * would otherwise clear `saved` as soon as the page loaded).
 *
 * Server component. `ResultNotice` is the client piece and receives only serialisable props.
 */
export function SavedMessage({ notice, locale }: { notice: SavedNotice | null; locale: Lang }) {
  if (!notice) return null;
  const message = t(notice.key, locale);
  if (!savedIsTransient(notice)) {
    return (
      <>
        <KeepResultParams keys={SAVED_ONLY} />
        <Flash tone={notice.tone} message={message} clearParams={false} />
      </>
    );
  }
  return <ResultNotice message={message} tone={notice.tone} keys={SAVED_ONLY} />;
}
