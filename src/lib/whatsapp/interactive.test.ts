import assert from "node:assert/strict";
import test from "node:test";
import { whatsappContent } from "./interactive";

type Interactive = {
  type: string;
  interactive?: {
    type: string;
    body: { text: string };
    action: {
      buttons?: { reply: { id: string; title: string } }[];
      button?: string;
      sections?: { rows: { id: string; title: string; description?: string }[] }[];
    };
  };
  text?: { body: string };
};

test("plain text stays text", () => {
  const out = whatsappContent("The JD 6155M is due for a service in 146 hours.") as Interactive;
  assert.equal(out.type, "text");
  assert.equal(out.text?.body, "The JD 6155M is due for a service in 146 hours.");
});

test("a proposal becomes Confirm and Discard buttons carrying the exact words the flow reads", () => {
  const reply = "Report a fault\nOu Rooi\nUrgency: Stopped\nReply CONFIRM AB12CD34 to save, or REJECT AB12CD34 to discard.\nType NEW to start another request.";
  const out = whatsappContent(reply) as Interactive;
  assert.equal(out.interactive?.type, "button");
  assert.equal(out.interactive?.body.text, "Report a fault\nOu Rooi\nUrgency: Stopped");
  assert.deepEqual(out.interactive?.action.buttons?.map((b) => b.reply), [
    { id: "CONFIRM AB12CD34", title: "Confirm" },
    { id: "REJECT AB12CD34", title: "Discard" },
  ]);
});

test("up to three short choices become buttons whose ids are the numbers", () => {
  const reply = "Can it still work?\n1. Yes\n2. Limping\n3. No, stopped\nReply 1, 2 or 3.";
  const out = whatsappContent(reply) as Interactive;
  assert.equal(out.interactive?.type, "button");
  assert.equal(out.interactive?.body.text, "Can it still work?");
  assert.deepEqual(out.interactive?.action.buttons?.map((b) => b.reply), [
    { id: "1", title: "Yes" }, { id: "2", title: "Limping" }, { id: "3", title: "No, stopped" },
  ]);
});

test("longer choices become a list, the full words kept in the description", () => {
  const reply = "Photo received.\nWhat is it for?\n1. Report a new problem with a vehicle\n2. Add it to a problem already logged\n3. Discard it\nReply 1, 2 or 3. You can also just describe the problem.";
  const out = whatsappContent(reply, { confirm: "Confirm", reject: "Discard", choose: "Choose" }) as Interactive;
  assert.equal(out.interactive?.type, "list");
  assert.equal(out.interactive?.body.text, "Photo received.\nWhat is it for?\nYou can also just describe the problem.");
  const rows = out.interactive?.action.sections?.[0].rows ?? [];
  assert.deepEqual(rows.map((r) => r.id), ["1", "2", "3"]);
  assert.ok(rows.every((r) => r.title.length <= 24));
  assert.equal(rows[0].description, "Report a new problem with a vehicle");
  assert.equal(rows[2].description, undefined, "a short choice needs no description");
});

test("a pick of ten vehicles is a list; eleven, or numbers out of order, stay text", () => {
  const ten = ["Which vehicle?", ...Array.from({ length: 10 }, (_, i) => `${i + 1}. Tractor ${i + 1}`)].join("\n");
  assert.equal((whatsappContent(ten) as Interactive).interactive?.type, "list");
  const eleven = ["Which vehicle?", ...Array.from({ length: 11 }, (_, i) => `${i + 1}. Tractor ${i + 1}`)].join("\n");
  assert.equal((whatsappContent(eleven) as Interactive).type, "text");
  assert.equal((whatsappContent("Pick\n2. B\n1. A") as Interactive).type, "text");
});

test("an instruction other than the numbers stays in the message", () => {
  const reply = "Which problem does the photo belong to? Reply with its number, or DISCARD to throw the photo away.\n1. Hydraulic leak, Ou Rooi\n2. Flat tyre, Hilux GD-6";
  const out = whatsappContent(reply) as Interactive;
  assert.ok(out.interactive?.body.text.includes("DISCARD"));
});

test("a page of a long pick is a list whose last row sends MORE", () => {
  const page2 = ["Which machine?", ...Array.from({ length: 4 }, (_, i) => `${i + 10}. Machine ${i + 10}`), "MORE. Show 1 to 9 again", "Pick one, or type its name."].join("\n");
  const out = whatsappContent(page2) as Interactive;
  assert.equal(out.interactive?.type, "list");
  const rows = (out.interactive as unknown as { action: { sections: { rows: { id: string; title: string }[] }[] } }).action.sections[0].rows;
  assert.deepEqual(rows.map((r) => r.id), ["10", "11", "12", "13", "MORE"]);
  assert.equal(rows[4].title, "Show 1 to 9 again");
  assert.ok(out.interactive?.body.text.includes("Pick one"), "the hint stays in the message");
  const page1 = ["Which machine?", ...Array.from({ length: 9 }, (_, i) => `${i + 1}. Machine ${i + 1}`), "MORE. Show 10 to 13"].join("\n");
  const rows1 = ((whatsappContent(page1) as Interactive).interactive as unknown as { action: { sections: { rows: { id: string }[] }[] } }).action.sections[0].rows;
  assert.equal(rows1.length, 10);
  assert.equal(rows1[9].id, "MORE");
});
