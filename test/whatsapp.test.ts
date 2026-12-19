import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { parseWaWebhook, verifyWaSignature, withinServiceWindow } from "../src/channels/whatsapp.ts";

const payload = {
  object: "whatsapp_business_account",
  entry: [
    {
      changes: [
        {
          value: {
            contacts: [{ wa_id: "6281111111111", profile: { name: "Fajar" } }],
            messages: [
              { id: "wamid.1", from: "6281111111111", timestamp: "1766100000", type: "text", text: { body: "stok polo ada?" } },
              { id: "wamid.2", from: "6281111111111", timestamp: "1766100005", type: "audio", audio: { id: "media-9" } },
            ],
          },
        },
        { value: { statuses: [{ id: "wamid.0", status: "read" }] } },
      ],
    },
  ],
};

test("tanda tangan webhook dicek dengan App Secret", () => {
  const raw = Buffer.from(JSON.stringify(payload));
  const sig = `sha256=${createHmac("sha256", "rahasia").update(raw).digest("hex")}`;
  assert.equal(verifyWaSignature(raw, sig, "rahasia"), true);
  assert.equal(verifyWaSignature(raw, sig, "salah"), false);
  assert.equal(verifyWaSignature(raw, undefined, "rahasia"), false);
  assert.equal(verifyWaSignature(Buffer.from("{}"), sig, "rahasia"), false);
});

test("payload webhook diurai jadi pesan teks dan voice note", () => {
  const msgs = parseWaWebhook(payload);
  assert.equal(msgs.length, 2);
  assert.deepEqual(
    { id: msgs[0]!.waId, name: msgs[0]!.name, text: msgs[0]!.text },
    { id: "wamid.1", name: "Fajar", text: "stok polo ada?" },
  );
  assert.equal(msgs[1]!.audioId, "media-9");
});

test("jendela 24 jam WhatsApp", () => {
  const now = Date.now();
  assert.equal(withinServiceWindow(now - 3_600_000, now), true);
  assert.equal(withinServiceWindow(now - 25 * 3_600_000, now), false);
  assert.equal(withinServiceWindow(undefined, now), false);
});
