import { test } from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { MACHINE_TYPES } from "@/lib/machine-options";

test("every machine type has its own drawing", async () => {
  // The test loader compiles JSX to React.createElement; Next supplies its own.
  (globalThis as { React?: unknown }).React = React;
  const { DRAWN_MACHINE_TYPES } = await import("./machine-icons");
  assert.deepEqual(MACHINE_TYPES.filter((type) => !DRAWN_MACHINE_TYPES.includes(type)), []);
});
