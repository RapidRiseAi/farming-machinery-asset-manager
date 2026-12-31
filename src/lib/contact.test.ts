import assert from "node:assert/strict";
import test from "node:test";
import { mailtoHref, shareMailHref, waChatHref, waSendHref } from "./contact";

const text = "Quote QTE-0004 from Agri Trek: R1 000,00";
const message = encodeURIComponent(text);

test("a message goes straight to a cellphone, however the number was typed", () => {
  for (const typed of ["082 123 4567", "+27 82 123 4567", "27821234567", "(082) 123-4567"]) {
    assert.equal(waSendHref(typed, text), `https://wa.me/27821234567?text=${message}`);
  }
  assert.ok(waSendHref("060 555 0101", text).startsWith("https://wa.me/27605550101?"));
  assert.ok(waSendHref("+264 81 123 4567", text).startsWith("https://wa.me/264811234567?"));
});

test("a landline, a business number or no number lets the sender pick the chat", () => {
  for (const typed of ["021 555 0101", "011 555 0101", "086 012 3456", "0800 555 010", "", null, "12"]) {
    assert.equal(waSendHref(typed, text), `https://wa.me/?text=${message}`);
  }
});

test("a chat uses the WhatsApp number they gave, else a cellphone, and never a landline", () => {
  assert.equal(waChatHref("082 123 4567", "021 555 0101"), "https://wa.me/27821234567");
  assert.equal(waChatHref(null, "082 123 4567", "Hi"), "https://wa.me/27821234567?text=Hi");
  assert.equal(waChatHref("", "021 555 0101"), null);
  // Somebody who typed a landline as their WhatsApp number knows better: WhatsApp Business runs on those too.
  assert.equal(waChatHref("021 555 0101", null), "https://wa.me/27215550101");
  assert.equal(waChatHref(null, null), null);
});

test("a mail link writes spaces as spaces, not as plus signs", () => {
  const words = "?subject=Your%20page%20with%20us&body=Here%20it%20is%3A%20a%20%2B%20b";
  assert.equal(mailtoHref("jan@plaas.co.za", "Your page with us", "Here it is: a + b"), `mailto:jan@plaas.co.za${words}`);
  assert.equal(shareMailHref(null, "Your page with us", "Here it is: a + b"), `mailto:${words}`);
  assert.equal(mailtoHref("jan@plaas.co.za"), "mailto:jan@plaas.co.za");
  assert.equal(mailtoHref("not an address", "Hi"), null);
});
