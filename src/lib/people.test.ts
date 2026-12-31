import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addPeopleOnRecord, withCurrent } from "./people";

/** A `users` table that answers `.in("id", ids)` and counts how often it was asked. */
function table(rows: { id: string; name: string | null }[]) {
  const asked: string[][] = [];
  const client = {
    from: (name: string) => {
      assert.equal(name, "users");
      return { select: () => ({ in: (_: string, ids: string[]) => {
        asked.push(ids);
        const found = rows.filter((r) => ids.includes(r.id));
        const page = { order: () => page, range: async (a: number, b: number) => ({ data: found.slice(a, b + 1), error: null }) };
        return page;
      } }) };
    },
  };
  return { client: client as unknown as SupabaseClient, asked };
}

test("somebody who has left keeps their name on what they did", async () => {
  const { client, asked } = table([{ id: "left", name: "Petrus" }, { id: "nameless", name: null }]);
  const names = await addPeopleOnRecord(client, new Map([["here", "Thabo"]]), ["here", "left", "left", null, undefined, "nameless", "unknown"]);
  assert.deepEqual([...names], [["here", "Thabo"], ["left", "Petrus"]]);
  assert.deepEqual(asked, [["left", "nameless", "unknown"]], "each missing person once, and nobody already known");
});

test("nothing is asked when everybody on the page still works here", async () => {
  const { client, asked } = table([]);
  await addPeopleOnRecord(client, new Map([["here", "Thabo"]]), ["here", null]);
  assert.equal(asked.length, 0);
});

test("a form keeps the person on the record among the choices, and adds nobody else", () => {
  const people = [{ id: "here", name: "Thabo" }, { id: "new", name: null }];
  const names = new Map([["here", "Thabo"], ["left", "Petrus"]]);
  assert.deepEqual(withCurrent(people, "left", names).map((p) => p.name), ["Thabo", "", "Petrus"]);
  assert.deepEqual(withCurrent(people, "here", names).map((p) => p.id), ["here", "new"]);
  assert.deepEqual(withCurrent(people, null, names).map((p) => p.id), ["here", "new"]);
  assert.deepEqual(withCurrent(people, "nobody-knows", names).map((p) => p.id), ["here", "new"]);
});
