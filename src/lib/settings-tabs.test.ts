import assert from "node:assert/strict";
import test from "node:test";
import { SETTINGS_TABS, settingsTab } from "./settings-tabs";
import { withTab } from "@/components/ui/tabs-url";

test("a settings save comes back to the part it was made in, and only to a real part", () => {
  for (const key of SETTINGS_TABS) assert.equal(settingsTab(key), key);
  for (const bad of ["", "nope", "/admin", null, undefined]) assert.equal(settingsTab(bad as string | null | undefined), null);
  assert.equal(withTab("/settings?saved=1", "alerts"), "/settings?saved=1&tab=alerts");
  assert.equal(withTab("/settings?error=save-failed", "menus"), "/settings?error=save-failed&tab=menus");
});
