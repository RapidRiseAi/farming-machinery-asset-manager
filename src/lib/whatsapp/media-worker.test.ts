import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPairSync } from "node:crypto";
import { processWhatsAppInbox, workerDeps } from "./worker";
import { JPEG, voiceNote } from "./media-fixtures";

/**
 * Voice notes and photos through the whole worker (20261104210000), against mocked Meta
 * and database endpoints: what is fetched, what is written and with whose credential,
 * and what the person is sent.
 */

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const ENV = {
  NEXT_PUBLIC_SUPABASE_URL: "https://database.example.test", NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-public",
  NEXT_PUBLIC_SITE_URL: "https://fleetwise.example.test", SUPABASE_SERVICE_ROLE_KEY: "test-server",
  WHATSAPP_ENABLED: "1", WHATSAPP_GRAPH_VERSION: "v25.0", WHATSAPP_PHONE_NUMBER_ID: "100",
  WHATSAPP_ACCESS_TOKEN: "test-access", WHATSAPP_BUSINESS_ACCOUNT_ID: "200", WHATSAPP_BUSINESS_PHONE: "27820000000",
  WHATSAPP_APP_SECRET: "test-app", WHATSAPP_VERIFY_TOKEN: "test-verify",
  WHATSAPP_AUTH_PRIVATE_JWK: JSON.stringify({ ...privateKey.export({ format: "jwk" }), kid: "test-only" }),
};

type Inbox = { message_text: string; media_kind?: string; media_id?: string };
type World = {
  inbox: Inbox;
  conversation: unknown;
  profile?: Record<string, unknown>;
  media?: Uint8Array;
  faults?: { id: string; machine_id: string; description: string }[];
  staged?: Record<string, unknown> | null;
  /** Paths switched off for this business (20261121090000); every path is open unless named. */
  off?: string[];
  /** An earlier attempt already started this message's answer. */
  answerStarted?: boolean;
  /** The customer's storage pool is full (A3): staging is refused. */
  storageFull?: boolean;
};
type Seen = {
  sent: string; conversation: unknown; requests: string[];
  /** Read receipts with "typing..." and the kind of interactive reply (12 Dec 2026). */
  readReceipts?: number; interactive?: string | null;
  attachments: { body: Record<string, unknown>; sub: string | null }[];
  mediaPatches: Record<string, unknown>[]; uploads: string[]; removals: unknown[];
  staged: Record<string, unknown>[]; freed: string[]; uploadLinks: Record<string, unknown>[]; storageNoted?: string | null;
};

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const subOf = (init?: RequestInit) => {
  const token = new Headers(init?.headers).get("Authorization")?.replace("Bearer ", "") ?? "";
  try { return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).sub ?? null; } catch { return null; }
};

async function run(world: World): Promise<Seen> {
  const seen: Seen = { sent: "", conversation: undefined, requests: [], attachments: [], mediaPatches: [], uploads: [], removals: [],
    staged: [], freed: [], uploadLinks: [] };
  const saved = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]));
  const original = globalThis.fetch;
  Object.assign(process.env, ENV);
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    seen.requests.push(`${method} ${url.hostname}${url.pathname}`);
    if (url.hostname === "graph.facebook.com") {
      if (method === "POST" && body.status === "read") { seen.readReceipts = (seen.readReceipts ?? 0) + 1; return json({ success: true }); }
      if (method === "POST") {
        // A reply with choices goes out as buttons or a list (interactive.ts); its text is the body.
        seen.sent = body.text?.body ?? body.interactive?.body?.text;
        seen.interactive = body.interactive?.type ?? null;
        return json({ messages: [{ id: "wamid.reply" }] });
      }
      return json({ url: "https://lookaside.fbsbx.com/media", file_size: world.media?.length ?? 0 });
    }
    if (url.hostname === "lookaside.fbsbx.com") return new Response(world.media ? world.media.slice() : null);
    assert.equal(url.hostname, "database.example.test", `unexpected host ${url.hostname}`);
    if (url.pathname.startsWith("/storage/v1/object/")) {
      if (method === "DELETE") { seen.removals.push(body); return json([]); }
      seen.uploads.push(url.pathname.replace("/storage/v1/object/", ""));
      return json({ Key: "ok" });
    }
    const route = url.pathname.replace("/rest/v1/", "");
    // WhatsApp billing off (the default until Rapid Rise sets it): replies are not held.
    if (route === "rpc/whatsapp_usage_reserve") return json({ ok: true, metered: false });
    if (route === "rpc/whatsapp_capability") return json(!(world.off ?? []).includes(body.p_key));
    if (route === "rpc/whatsapp_start_answer") return json(!world.answerStarted);
    if (route === "rpc/whatsapp_stage_photo") {
      if (world.storageFull) return json({ code: "P0001", message: "upload:storage_full" }, 400);
      seen.staged.push(body);
      return json(world.staged ?? { id: "media-row", storage_path: body.p_path, farm_id: body.p_farm, state: "staged" });
    }
    if (route === "rpc/whatsapp_photo_removed") { seen.freed.push(body.p_media); return json(null); }
    if (route === "rpc/whatsapp_upload_link_create") { seen.uploadLinks.push(body); return json("upload-link"); }
    if (route === "rpc/storage_note_full") { seen.storageNoted = subOf(init); return json(true); }
    if (route === "rpc/whatsapp_claim") return json([{ id: "inbox-1", provider_id: "wamid.inbound", link_id: "link", message_at: new Date().toISOString(),
      reply: null, media_kind: null, media_id: null, media_mime: null, ...world.inbox }]);
    if (route === "rpc/whatsapp_delivery_target") return json({ id: "link", user_id: "employee", farm_id: "farm",
      phone: "27820000001", revoked_at: null, assistant_enabled: true,
      expires_at: new Date(Date.now() + 3600000).toISOString(), assistant_until: new Date(Date.now() + 3600000).toISOString(),
      conversation: world.conversation, conversation_at: world.conversation ? new Date().toISOString() : null,
      conversation_authority_tag: "tag", authority_tag: "tag" });
    if (route === "rpc/whatsapp_assistant_role") return json("mechanic");
    if (route === "users") return json({ id: "employee", active: true, language: "en", tone: "friendly", ...world.profile });
    if (route === "rpc/whatsapp_save_reply") { seen.conversation = body.p_conversation; return json(true); }
    if (route === "whatsapp_links" && method === "PATCH") return json(null);
    if (route === "whatsapp_inbox" && method === "PATCH") return json(url.searchParams.has("select") ? { id: "inbox-1" } : null);
    if (route === "machines" && url.searchParams.get("id")?.startsWith("in.")) return json([{ id: "m1", name: "JD 6120" }]);
    if (route === "machines") return json([]);
    if (route === "faults" && url.searchParams.get("id")) {
      assert.equal(subOf(init), "employee", "the fault is read as the person, not the service");
      return json(world.faults?.find((f) => `eq.${f.id}` === url.searchParams.get("id")) ? { id: url.searchParams.get("id")!.slice(3) } : null);
    }
    if (route === "faults") { assert.equal(subOf(init), "employee"); return json(world.faults ?? []); }
    if (route === "whatsapp_media" && method === "GET") return json(world.staged ?? null);
    if (route === "whatsapp_media" && method === "POST") {
      return json({ id: "media-row", storage_path: body.storage_path, farm_id: body.farm_id, state: "staged" });
    }
    if (route === "whatsapp_media" && method === "PATCH") { seen.mediaPatches.push(body); return json(null); }
    if (route === "attachments" && method === "POST") { seen.attachments.push({ body, sub: subOf(init) }); return json(null, 201); }
    throw new Error(`Unexpected mock route ${method} ${route}`);
  };
  try {
    const result = await processWhatsAppInbox();
    assert.equal(result.processed, 1);
  } finally {
    globalThis.fetch = original;
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  return seen;
}

const AI_ON = { ai_notice_seen_at: "2026-10-01T00:00:00Z", ai_processing_opt_in: true, ai_processing_withdrawn_at: null };

test("a photo is staged in the farm's folder and the person is asked what it is for", async () => {
  const seen = await run({ inbox: { message_text: "leak under the cab", media_kind: "image", media_id: "img-1" }, conversation: null, media: JPEG });
  assert.equal(seen.uploads.length, 1);
  assert.match(seen.uploads[0], /^fault-photos\/farm\/whatsapp\/link\/[a-f0-9]{32}\.jpg$/);
  assert.match(seen.sent, /Photo received\.\nCaption: leak under the cab\nWhat is it for\?/);
  assert.deepEqual(seen.conversation, { kind: "photo", mediaId: "media-row", stage: "choose", caption: "leak under the cab" });
  assert.equal(seen.interactive, "list", "the three choices are a list to tap, not numbers to type");
  assert.equal(seen.readReceipts, 1, "the photo was marked read with typing shown");
});

test("a file that is not an image is not stored, whatever it was labelled", async () => {
  const seen = await run({ inbox: { message_text: "", media_kind: "image", media_id: "img-2" }, conversation: null,
    media: new TextEncoder().encode("<svg onload=alert(1)>") });
  assert.equal(seen.uploads.length, 0);
  assert.match(seen.sent, /could not be read/);
  assert.equal(seen.conversation, null);
});

test("adding a photo to a logged fault: the list, then the attachment, written as the person", async () => {
  const faults = [{ id: "fault-1", machine_id: "m1", description: "Hydraulic leak" }];
  const choose = { kind: "photo", mediaId: "media-row", stage: "choose", caption: null };
  const listed = await run({ inbox: { message_text: "2" }, conversation: choose, faults });
  assert.match(listed.sent, /Which problem does the photo belong to\?.*\n1\. JD 6120: Hydraulic leak/s);
  assert.deepEqual(listed.conversation, { ...choose, stage: "pick_fault", faults: [{ id: "fault-1", label: "JD 6120: Hydraulic leak" }] });

  const attached = await run({ inbox: { message_text: "1" }, conversation: listed.conversation, faults,
    staged: { id: "media-row", storage_path: "farm/whatsapp/link/abc.jpg", farm_id: "farm", state: "staged" } });
  assert.equal(attached.attachments.length, 1);
  assert.equal(attached.attachments[0].sub, "employee", "the attachment goes in under the person's own access");
  assert.deepEqual(attached.attachments[0].body, { id: "media-row", farm_id: "farm", parent_type: "fault", parent_id: "fault-1",
    kind: "photo", storage_path: "farm/whatsapp/link/abc.jpg", created_by: "employee" });
  assert.equal(attached.mediaPatches[0].state, "attached");
  assert.match(attached.sent, /Photo added to: JD 6120: Hydraulic leak\nhttps:\/\/fleetwise\.example\.test\/faults/);
  assert.equal(attached.conversation, null);
});

test("a photo for a fault the person cannot see is not attached", async () => {
  const pick = { kind: "photo", mediaId: "media-row", stage: "pick_fault", caption: null, faults: [{ id: "hidden", label: "X" }] };
  const seen = await run({ inbox: { message_text: "1" }, conversation: pick, faults: [],
    staged: { id: "media-row", storage_path: "farm/whatsapp/link/abc.jpg", farm_id: "farm", state: "staged" } });
  assert.equal(seen.attachments.length, 0);
  assert.match(seen.sent, /could not be added/);
});

test("discarding a photo removes the object and records why", async () => {
  const seen = await run({ inbox: { message_text: "3" }, conversation: { kind: "photo", mediaId: "media-row", stage: "choose", caption: null },
    staged: { id: "media-row", storage_path: "farm/whatsapp/link/abc.jpg", state: "staged" } });
  assert.deepEqual(seen.removals, [{ prefixes: ["farm/whatsapp/link/abc.jpg"] }]);
  assert.equal(seen.mediaPatches[0].state, "discarded");
  assert.match(seen.sent, /Photo discarded\. Nothing was saved\./);
});

test("a voice note is heard and answered as if typed, with what was heard shown first", async () => {
  const original = workerDeps.transcribeVoiceNote;
  const calls: { durationMs: number; farmId: string; userId: string }[] = [];
  workerDeps.transcribeVoiceNote = async (input) => { calls.push(input); return { ok: true, text: "help" }; };
  try {
    const seen = await run({ inbox: { message_text: "", media_kind: "audio", media_id: "aud-1" }, conversation: null,
      media: voiceNote(5), profile: AI_ON });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].durationMs, 5000);
    assert.equal(calls[0].farmId, "farm");
    assert.equal(calls[0].userId, "employee");
    assert.match(seen.sent, /^Heard: "help"\n\nFor help from a person/);
  } finally {
    workerDeps.transcribeVoiceNote = original;
  }
});

test("a voice note is not sent to a speech model when AI help is off, too long, or not a voice note", async () => {
  const original = workerDeps.transcribeVoiceNote;
  let called = 0;
  workerDeps.transcribeVoiceNote = async () => { called++; return { ok: true, text: "x" }; };
  try {
    const off = await run({ inbox: { message_text: "", media_kind: "audio", media_id: "a" }, conversation: null, media: voiceNote(5) });
    assert.match(off.sent, /AI help, which is switched off/);
    const long = await run({ inbox: { message_text: "", media_kind: "audio", media_id: "a" }, conversation: null,
      media: voiceNote(601), profile: AI_ON });
    // Ten minutes, as in the app (decision 11); past it, the app's own recorder is offered.
    assert.match(long.sent, /up to 10 minutes/);
    assert.match(long.sent, /https:\/\/fleetwise\.example\.test\/assistant/);
    const mp3 = await run({ inbox: { message_text: "", media_kind: "audio", media_id: "a" }, conversation: null,
      media: new TextEncoder().encode("ID3........................................................"), profile: AI_ON });
    assert.match(mp3.sent, /could not be played/);
    assert.equal(called, 0);
  } finally {
    workerDeps.transcribeVoiceNote = original;
  }
});

test("a voice note at the spending limit says so, and keeps what was waiting", async () => {
  const original = workerDeps.transcribeVoiceNote;
  workerDeps.transcribeVoiceNote = async () => ({ ok: false, reason: "farm_limit" });
  const waiting = { kind: "photo", mediaId: "media-row", stage: "describe", caption: null };
  try {
    const seen = await run({ inbox: { message_text: "", media_kind: "audio", media_id: "a" }, conversation: waiting,
      media: voiceNote(4), profile: AI_ON });
    assert.match(seen.sent, /spending limit/);
    assert.deepEqual(seen.conversation, waiting);
  } finally {
    workerDeps.transcribeVoiceNote = original;
  }
});

test("documents and videos get the person's own app link, not a model call", async () => {
  const seen = await run({ inbox: { message_text: "[unsupported message]" }, conversation: null });
  assert.match(seen.sent, /cannot be sent to FLEETWISE on WhatsApp/);
  // A signed-in link for this person's link, never an anonymous upload address.
  const url = seen.sent.match(/https:\/\/fleetwise\.example\.test\/whatsapp\/upload\/([A-Za-z0-9_-]+)/);
  assert.ok(url, "the reply carries the upload link");
  assert.equal(url![1].length, 43, "a 32-byte token");
  assert.equal(seen.uploadLinks.length, 1);
  assert.equal(seen.uploadLinks[0].p_link, "link");
  assert.equal(seen.uploadLinks[0].p_purpose, "document");
  assert.match(String(seen.uploadLinks[0].p_token_hash), /^[0-9a-f]{64}$/, "only the hash is stored");
  assert.ok(!String(seen.uploadLinks[0].p_token_hash).includes(url![1]), "the token itself is never stored");
  assert.ok(!seen.requests.some((r) => r.includes("lookaside")));
});

test("a photo past WhatsApp's 5 MB gets an upload link and is never staged", async () => {
  const big = new Uint8Array(5_000_001);
  big.set(JPEG.subarray(0, Math.min(JPEG.length, big.length)));
  const seen = await run({ inbox: { message_text: "", media_kind: "image", media_id: "p" }, conversation: null, media: big });
  assert.match(seen.sent, /larger than WhatsApp allows here \(5 MB\)/);
  assert.match(seen.sent, /\/whatsapp\/upload\//);
  assert.equal(seen.uploadLinks[0].p_purpose, "fault_photo");
  assert.equal(seen.staged.length, 0);
  assert.equal(seen.uploads.length, 0);
});

test("a full storage pool keeps the photo out and tells the owners once, as the person", async () => {
  const seen = await run({ inbox: { message_text: "", media_kind: "image", media_id: "p" }, conversation: null,
    media: JPEG, storageFull: true });
  assert.match(seen.sent, /storage for attachments is full/);
  assert.equal(seen.uploads.length, 0, "nothing stored when the pool refuses");
  assert.equal(seen.storageNoted, "employee", "the notice goes through the person's own access");
});

test("photos switched off for the business: no download, no staging, the person's upload link", async () => {
  const seen = await run({ inbox: { message_text: "", media_kind: "image", media_id: "p" }, conversation: null,
    media: JPEG, off: ["whatsapp_photos"] });
  assert.match(seen.sent, /Photos over WhatsApp are not available for your business yet/);
  assert.match(seen.sent, /\/whatsapp\/upload\//);
  assert.ok(!seen.requests.some((r) => r.includes("lookaside") || r.startsWith("GET graph.facebook.com")), "no media fetched");
  assert.equal(seen.staged.length, 0);
});

test("voice notes switched off: never heard, the person is told to type or use the app", async () => {
  const original = workerDeps.transcribeVoiceNote;
  let called = 0;
  workerDeps.transcribeVoiceNote = async () => { called++; return { ok: true, text: "x" }; };
  try {
    const seen = await run({ inbox: { message_text: "", media_kind: "audio", media_id: "a" }, conversation: null,
      media: voiceNote(5), profile: AI_ON, off: ["whatsapp_voice"] });
    assert.match(seen.sent, /Voice notes over WhatsApp are not available for your business yet/);
    assert.equal(called, 0);
  } finally {
    workerDeps.transcribeVoiceNote = original;
  }
});

test("an answer that was started and never saved is not asked of the model again", async () => {
  const original = workerDeps.transcribeVoiceNote;
  let called = 0;
  workerDeps.transcribeVoiceNote = async () => { called++; return { ok: true, text: "x" }; };
  try {
    const seen = await run({ inbox: { message_text: "", media_kind: "audio", media_id: "a" }, conversation: null,
      media: voiceNote(5), profile: AI_ON, answerStarted: true });
    assert.match(seen.sent, /Please send it again/);
    assert.equal(called, 0, "no second paid hearing");
    assert.ok(!seen.requests.some((r) => r.includes("lookaside")), "the note is not even downloaded again");
  } finally {
    workerDeps.transcribeVoiceNote = original;
  }
});
