/** The parts of the Settings page (28 Dec 2026, open request 46), and where a save in each comes back to. */
export const SETTINGS_TABS = ["business", "alerts", "menus", "workflow", "records"] as const;

/** The part a save came from, when it names a real one. */
export function settingsTab(value: FormDataEntryValue | null | undefined): string | null {
  const v = typeof value === "string" ? value : "";
  return (SETTINGS_TABS as readonly string[]).includes(v) ? v : null;
}
