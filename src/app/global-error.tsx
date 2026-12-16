"use client";

import { useEffect } from "react";
import { reportClientError } from "@/lib/client-report";
import { isOutageDigest } from "@/lib/outage";
import { claimStaleReload, isStaleBuildError, sessionStore } from "@/lib/stale-build";

/**
 * The last boundary: an error in the ROOT layout itself.
 *
 * `(app)/error.tsx` covers a signed-in page that throws, but it renders *inside* the root
 * layout, so if the root layout is what failed, nothing catches it and Next shows its own
 * blank default. That is also the failure a farmer is least able to describe, because there
 * is nothing on screen to describe.
 *
 * This file replaces the whole document when it renders, which is why it must supply its own
 * `<html>` and `<body>`, and why the styling is inline rather than from the design system:
 * if the layout failed, the stylesheet may be exactly what did not load.
 *
 * Colours are the app's own tokens written out as literals (sand-50 ground, sand-950 ink,
 * status-overdue), so the page still looks like FLEETWISE with no CSS at all.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // The database not answering (4 Dec 2026: the signed-in layout's profile read failed with
  // PGRST003 for hours): said as an outage, in both languages, with no code to send us. Already
  // reported on the server, so not again from here.
  const down = isOutageDigest(error.digest);
  // A screen opened before a release asked for a file only the older build had (Sentry
  // FLEET-WISE-G, "Loading chunk 458 failed", shown here as "The app did not start"): not a
  // fault, so not reported; it reloads once by itself, and says so if that did not help.
  // "Try again" cannot cure it (reset() asks for the same missing file); a reload can.
  const stale = !down && isStaleBuildError(error);
  // With no signal a missing file is not a release: the screen was kept on this phone but a part
  // it needs was not yet (offline-first, 16 Dec 2026). Say that, and do not reload in a loop.
  const offline = stale && typeof navigator !== "undefined" && navigator.onLine === false;
  useEffect(() => {
    if (offline) return;
    if (stale) {
      if (claimStaleReload(sessionStore(), Date.now())) window.location.reload();
      return;
    }
    if (!down) reportClientError(error, "root-layout");
  }, [error, down, stale, offline]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#faf9f7",
          color: "#26221c",
          fontFamily:
            'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
          padding: "1.5rem",
        }}
      >
        <main style={{ maxWidth: "28rem", width: "100%" }}>
          <p
            style={{
              margin: 0,
              fontSize: ".75rem",
              fontWeight: 600,
              letterSpacing: ".08em",
              textTransform: "uppercase",
              color: "#dc2626",
            }}
          >
            FLEETWISE
          </p>
          {down ? (
            <>
              <h1 style={{ margin: ".5rem 0 0", fontSize: "1.35rem", lineHeight: 1.3 }}>
                FLEETWISE is down for a moment
              </h1>
              <p style={{ margin: ".75rem 0 0", color: "#6b6356", fontSize: ".95rem", lineHeight: 1.6 }}>
                Something on our side is not answering. Your data is safe, and the system restarts
                itself; this usually takes a few minutes. Try again shortly.
              </p>
              <p lang="af" style={{ margin: ".75rem 0 0", color: "#6b6356", fontSize: ".95rem", lineHeight: 1.6 }}>
                FLEETWISE is tydelik onbeskikbaar. Iets aan ons kant antwoord nie. Jou data is veilig,
                en die stelsel herbegin homself; dit duur gewoonlik &apos;n paar minute. Probeer binnekort weer.
              </p>
            </>
          ) : offline ? (
            <>
              <h1 style={{ margin: ".5rem 0 0", fontSize: "1.35rem", lineHeight: 1.3 }}>
                This screen is not on your phone yet
              </h1>
              <p style={{ margin: ".75rem 0 0", color: "#6b6356", fontSize: ".95rem", lineHeight: 1.6 }}>
                You are offline and part of this screen was not saved on this phone yet. Go back, or
                open it again when you have signal; it is saved for next time.
              </p>
              <p lang="af" style={{ margin: ".75rem 0 0", color: "#6b6356", fontSize: ".95rem", lineHeight: 1.6 }}>
                Jy is vanlyn en deel van hierdie skerm is nog nie op hierdie foon gestoor nie. Gaan terug,
                of maak dit weer oop wanneer jy sein het; dit word vir volgende keer gestoor.
              </p>
            </>
          ) : stale ? (
            <>
              <h1 style={{ margin: ".5rem 0 0", fontSize: "1.35rem", lineHeight: 1.3 }}>
                FLEETWISE was updated
              </h1>
              <p style={{ margin: ".75rem 0 0", color: "#6b6356", fontSize: ".95rem", lineHeight: 1.6 }}>
                This screen was opened before the update, so it could not load the next one.
                Nothing was lost. Reload to continue.
              </p>
              <p lang="af" style={{ margin: ".75rem 0 0", color: "#6b6356", fontSize: ".95rem", lineHeight: 1.6 }}>
                FLEETWISE is opgedateer. Hierdie skerm is voor die opdatering oopgemaak, dus kon dit
                nie die volgende een laai nie. Niks het verlore gegaan nie. Laai weer om voort te gaan.
              </p>
            </>
          ) : (
            <>
              <h1 style={{ margin: ".5rem 0 0", fontSize: "1.35rem", lineHeight: 1.3 }}>
                The app did not start
              </h1>
              <p style={{ margin: ".75rem 0 0", color: "#6b6356", fontSize: ".95rem", lineHeight: 1.6 }}>
                Something went wrong on our side, not yours, and nothing you entered has been lost.
                Try again, if it keeps happening, the farm office can send us the code below.
              </p>
            </>
          )}
          <div style={{ marginTop: "1.25rem", display: "flex", gap: ".6rem", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => (stale ? window.location.reload() : reset())}
              style={{
                minHeight: "48px",
                padding: "0 1.1rem",
                border: 0,
                borderRadius: ".5rem",
                background: "#00572c",
                color: "#fff",
                fontSize: ".95rem",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {stale ? "Reload / Laai weer" : "Try again"}
            </button>
            <a
              href="/home"
              style={{
                minHeight: "48px",
                display: "inline-flex",
                alignItems: "center",
                padding: "0 1.1rem",
                borderRadius: ".5rem",
                border: "1px solid #d8d2c7",
                background: "#fff",
                color: "#26221c",
                fontSize: ".95rem",
                fontWeight: 600,
                textDecoration: "none",
              }}
            >
              Go to my home screen
            </a>
          </div>
          {error.digest && !down && !stale ? (
            <p
              style={{
                margin: "1.25rem 0 0",
                paddingTop: ".75rem",
                borderTop: "1px solid #e9e5dd",
                fontSize: ".78rem",
                color: "#8a8173",
              }}
            >
              Reference: <span style={{ fontFamily: "ui-monospace, monospace" }}>{error.digest}</span>
            </p>
          ) : null}
        </main>
      </body>
    </html>
  );
}
