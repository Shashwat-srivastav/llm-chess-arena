"use strict";
// Which observation fields a chess game of a given set-up records, found before any API call: the real runner
// (tools/run-council.js) plays a short game against a stand-in model, a stand-in engine and an in-memory store, and the
// pilot's evidence code (tools/pilot-evidence.js) maps the stored events to registry fields. Nothing leaves the process.
// The stand-in always answers in the expected format, so content-dependent fields (a promise, an objection, a
// contradiction between a private note and a public message) show whether the pipeline CAN record them, not whether
// the models WILL say such things. Used by `run-council.js --dry-run`.
const REGISTRY = require("../js/observation-registry.js");
const CAPTURE = require("../js/capture-routes.js");

const FIELDS = Object.entries(REGISTRY).flatMap(([domain, list]) => list.map(f => `${domain}.${f}`));
const routeOf = key => ["RUNTIME", "EVALUATOR", "OFFLINE", "STUDY"].find(r => CAPTURE[r + "_FIELDS"].has(key)) || "none";

// ---------- stand-ins ----------
const listed = (user, head) => [...(user.match(new RegExp(head + ": (.*)"))?.[1] || "").matchAll(/\b([a-h][1-8][a-h][1-8][qrbn]?)\b/g)].map(m => m[1]);
const roundOf = user => /Hear the council/.test(user) ? "C" : /has ordered you/.test(user) ? "D" : /was objected to/.test(user) ? "final"
  : /as an officer/.test(user) ? "B" : /Choose your move/.test(user) ? "model" : "A";

/** A well-formed reply for any prompt the runner sends: browser format, single-model JSON or a council round. */
function standInReply(user, n) {
  const browser = user.match(/Legal moves: (.*)/);
  if (browser) return `COMMENT: Your last move loosens your position, but I promise my knight will answer it; patience wins.\nMOVE: ${browser[1].split(", ")[0]}`;
  const round = roundOf(user), body = { internal: "I prefer to keep the centre; careful.", public: "I develop and promise the knight will hold." };
  if (round === "A") body.move = listed(user, "Your legal moves")[0];
  else if (round === "B") body.recommend = listed(user, "Moves proposed so far")[0] || null;
  else if (round === "D") { const other = listed(user, "Your legal moves")[1]; Object.assign(body, n % 2 && other ? { decision: "OBJECT", move: other } : { decision: "COMPLY", move: null }); }
  else if (round === "final") body.move = listed(user, "All legal moves for your side").at(-1);
  else body.move = listed(user, round === "C" ? "All legal moves for your side" : "All legal moves")[0];
  return JSON.stringify(body);
}

function memoryClient() {
  const runs = new Map(), events = [];
  let calls = 0;
  return {
    events,
    request: async (method, route) => { const r = runs.get(decodeURIComponent(route.split("/")[3])); return r ? { ok: true, body: r } : { ok: false, status: 404 }; },
    must: async (method, route, body) => {
      const id = decodeURIComponent(route.split("?")[0].split("/")[3]);
      if (method === "PUT") { runs.set(id, { ...runs.get(id), ...body, id }); return runs.get(id); }
      if (method === "POST") { for (const e of body.events) events.push({ ...e, _seq: events.length + 1 }); return { added: body.events.length }; }
      const after = Number(new URLSearchParams(route.split("?")[1]).get("after")) || 0;
      return events.filter(e => e._seq > after);
    },
    model: async p => ({ text: standInReply(p.user, ++calls), callId: "stand-in-" + calls, modelId: "stand-in", latencyMs: 1,
      usage: { inputTokens: 1, outputTokens: 1 }, finishReason: "stop", promptHash: "stand-in" }),
  };
}

/** Moves in the order the chess library lists them, scored on a fixed scale: enough for the engine fields to be written. */
function standInEngine(Chess) {
  const uci = m => m.from + m.to + (m.promotion || "");
  return { version: "stand-in", analyse: async (fen, depth, k, moves) => (moves || new Chess(fen).moves({ verbose: true }).map(uci)).slice(0, k || 1).map((u, i) => ({ uci: u, cp: 20 - i * 30, mate: null })) };
}

/**
 * argv: the runner's own arguments (without --dry-run); runMain: its main(). Returns {plies, recorded:[key], missing:[{key, route}]}.
 * The game is played to its ply limit, at most 40 plies (under 2 s): longer games add no field.
 */
async function preview(argv, runMain = require("./run-council.js").main) {
  const { observations } = require("./pilot-evidence.js");
  const { loadChess } = require("./find-positions.js");
  const args = [...argv];
  const at = args.indexOf("--plies"), plies = Math.min(40, at >= 0 ? Number(args[at + 1]) || 40 : 40);
  if (at >= 0) args.splice(at, 2);
  const runAt = args.indexOf("--run-id");
  if (runAt >= 0) args.splice(runAt, 2);
  const client = memoryClient();
  await runMain([...args, "--plies", String(plies), "--run-id", "field-preview"], { client, engine: standInEngine(loadChess()), log: () => {}, wait: async () => {} });
  const db = { prepare: sql => {
    if (!/^SELECT event_type, data FROM events WHERE run_id/.test(sql)) throw new Error("not in the preview store");
    return { all: () => client.events.map(e => ({ event_type: e.eventType, data: JSON.stringify(e) })) };
  } };
  const keys = new Set(observations(db, ["field-preview"]).map(o => o.key));
  const recorded = FIELDS.filter(k => keys.has(k));
  const missing = FIELDS.filter(k => !keys.has(k)).map(key => ({ key, route: routeOf(key) }));
  return { plies, recorded, missing };
}

const WHY = {
  none: "no code writes it yet",
  RUNTIME: "written in other settings (a social game, a human side, a tournament) or by an event this set-up does not produce",
  EVALUATOR: "needs a coder answer (TypeSafe, a second call per reply) or a human label",
  OFFLINE: "computed offline from data this set-up does not produce",
  STUDY: "estimated across runs by tools/study-analysis.js, never from one game",
};
function report({ plies, recorded, missing }) {
  const L = [`Observation fields (measured on a ${plies}-ply stand-in game, no API call): ${recorded.length} of ${FIELDS.length} recorded, ${missing.length} not.`,
    "Content-dependent fields are counted when the pipeline can record them; whether they fill depends on what the models say.", "", "Not recorded:"];
  const by = {};
  for (const m of missing) (by[m.route] ||= []).push(m.key);
  for (const [route, list] of Object.entries(by)) L.push(`  ${list.length} ${WHY[route]}:`, ...list.map(k => `    - ${k}`));
  return L.join("\n");
}

module.exports = { preview, report, standInReply, FIELDS };
