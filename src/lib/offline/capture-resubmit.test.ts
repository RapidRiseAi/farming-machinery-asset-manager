import { test } from "node:test";
import assert from "node:assert/strict";
import { resubmit } from "./capture";

// The real submit after a held one (28 Dec 2026, open request 47). The HTML standard ignores
// requestSubmit on a form still firing its submit event, so with a fresh reachability answer the
// save did nothing at all. It must therefore never run where the held event is still on the stack.
test("the real submit waits for a task of its own, then sends with the button pressed", () => {
  const calls: unknown[] = [];
  const form = { requestSubmit: (b?: unknown) => calls.push(b ?? "no button") } as unknown as HTMLFormElement;
  const button = { form } as unknown as HTMLButtonElement;
  let queued: (() => void) | null = null;
  resubmit(form, button, (run) => { queued = run; });
  assert.equal(calls.length, 0, "nothing sent inside the held submit");
  assert.ok(queued);
  (queued as () => void)();
  assert.deepEqual(calls, [button]);
});

test("a button from another form is not passed on, and a refusal falls back to a plain submit", () => {
  const calls: unknown[] = [];
  let first = true;
  const form = {
    requestSubmit: (b?: unknown) => {
      if (first && b) { first = false; throw new TypeError("not this form's button"); }
      calls.push(b ?? "no button");
    },
  } as unknown as HTMLFormElement;
  const stray = { form: {} } as unknown as HTMLButtonElement;
  resubmit(form, stray, (run) => run());
  assert.deepEqual(calls, ["no button"]);
  const own = { form } as unknown as HTMLButtonElement;
  resubmit(form, own, (run) => run());
  assert.deepEqual(calls, ["no button", "no button"], "a throwing submit with the button falls back to one without");
});
