"use strict";
// Run: node --test tests/lint.test.js. The repository lint (tools/lint.js) as part of npm test.
const test = require("node:test");
const assert = require("node:assert/strict");
const { check } = require("../tools/lint.js");

test("repository lint: no parse errors, duplicate page functions, page cuts, line-number citations or unrun tests", () => {
  assert.deepEqual(check(), []);
});
