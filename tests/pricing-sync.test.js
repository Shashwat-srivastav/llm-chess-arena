"use strict";
// The file:// fallback carries a copy of server/pricing.json; this fails if they drift apart.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadClient } = require("./load-client");

test("js/api-client.js DEFAULT_PRICING matches server/pricing.json", () => {
  const server = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "server", "pricing.json"), "utf8"));
  const { window } = loadClient();
  const client = window.arenaApi.DEFAULT_PRICING;
  assert.equal(client.allowUnpriced, server.allowUnpriced);
  const strip = models => Object.fromEntries(Object.entries(models).map(([k, v]) => [k, { inputPerMTok: v.inputPerMTok, outputPerMTok: v.outputPerMTok }]));
  assert.deepEqual(JSON.parse(JSON.stringify(strip(client.models))), strip(server.models));
});
