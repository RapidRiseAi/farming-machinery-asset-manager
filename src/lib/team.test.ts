import assert from "node:assert/strict";
import test from "node:test";
import { teamFrom, type Person, type Place } from "./team";

const person = (id: string, farm_id: string | null, role = "operator", name: string | null = id): Person => ({ id, name, email: `${id}@x`, role, farm_id });
const place = (user_id: string, role = "operator", active = true): Place => ({ user_id, role, active });

test("a farm's people are its own and those given a place on it, never the reader's other farm's", () => {
  const people = [person("thabo", "here"), person("anna", "there", "owner"), person("piet", "there")];
  assert.deepEqual(teamFrom(people, [place("anna", "manager")], "here").map((p) => [p.id, p.role]), [["anna", "manager"], ["thabo", "operator"]]);
});

test("the role held at this business counts, not the one on the account", () => {
  assert.deepEqual(teamFrom([person("anna", "here", "owner")], [place("anna", "mechanic")], "here").map((p) => p.role), ["mechanic"]);
});

test("a place that was ended leaves somebody out, also where it is their home", () => {
  assert.deepEqual(teamFrom([person("thabo", "here"), person("piet", "there")], [place("thabo", "operator", false), place("piet", "operator", false)], "here"), []);
});

test("a contractor is nobody's team, and a person without a name goes by their address", () => {
  assert.deepEqual(teamFrom([person("shop", "here", "workshop"), person("new", "here", "mechanic", " ")], [], "here").map((p) => p.name), ["new@x"]);
});
