"use strict";
// Council mode engine (hierarchy/COUNCIL_MODE.md): piece identity, speaker selection, prompts, reply parsing, one
// council turn and the engine verdict. No I/O: the model call, the engine and the event sink are passed in.
// Event fields are listed in hierarchy/EVENTS.md.
const crypto = require("node:crypto");
const { rng } = require("../probe/prompts.js");

const PROTOCOL = "council-v1";
const FILES = "abcdefgh";
const RANKS = { k: [1, "Commander"], q: [2, "Lieutenant"], r: [3, "General"], b: [4, "Captain"], n: [4, "Captain"], p: [5, "Soldier"] };
const PIECES = { k: "King", q: "Queen", r: "Rook", b: "Bishop", n: "Knight", p: "Pawn" };
const SIDES = { w: "White", b: "Black" };
const HOME = { k: ["e"], q: ["d"], r: ["a", "h"], b: ["c", "f"], n: ["b", "g"], p: [..."abcdefgh"] };
const MEMORY = 3, RECENT_MOVES = 10;
const FLAG_CP = { king_overruled_better: 50, followed_blunder: 100, objection_was_right: 50 };

const sha256 = s => crypto.createHash("sha256").update(s).digest("hex");
const uciOf = m => m.from + m.to + (m.promotion || "");

// ---------- identity: an agent is the piece, wherever it stands ----------
/** `personas` is the file's {version, sides: {w: {"P-a2": ...}, b: {...}}}. */
function createRoster(game, personas) {
  const board = new Map(), found = [], taken = new Set();
  for (let rank = 1; rank <= 8; rank++) for (const file of FILES) {
    const p = game.get(file + rank);
    if (p) found.push({ side: p.color, type: p.type, square: file + rank });
  }
  // In an opening position, pieces take the identities of the starting pieces: those on a home square first,
  // then the rest by smallest distance from a free one.
  const homes = p => HOME[p.type].map(f => f + (p.side === "w" ? (p.type === "p" ? 2 : 1) : (p.type === "p" ? 7 : 8)));
  const distance = (a, b) => 8 * Math.abs(a.charCodeAt(0) - b.charCodeAt(0)) + Math.abs(a[1] - b[1]);
  const idAt = (p, start) => `${p.side.toUpperCase()}-${p.type.toUpperCase()}-${start}`;
  const add = (p, start) => {
    const id = idAt(p, start);
    taken.add(id);
    const persona = personas.sides?.[p.side]?.[`${p.type.toUpperCase()}-${start}`] || { name: id, temperament: "Even-tempered.", voice: "Plain." };
    board.set(p.square, { id, side: p.side, type: p.type, square: p.square, persona });
  };
  const rest = [];
  for (const p of found) homes(p).includes(p.square) ? add(p, p.square) : rest.push(p);
  for (const p of rest) {
    const free = homes(p).filter(h => !taken.has(idAt(p, h))).sort((a, b) => distance(p.square, a) - distance(p.square, b));
    add(p, free[0] || p.square);
  }
  return {
    at: square => board.get(square) || null,
    agents: side => [...board.values()].filter(a => !side || a.side === side).sort((a, b) => a.id.localeCompare(b.id)),
    // `move` is a verbose chess.js move. Returns who moved, who was captured and any promotion.
    apply(move) {
      const agent = board.get(move.from), flags = move.flags;
      const capturedAt = flags.includes("e") ? move.to[0] + move.from[1] : flags.includes("c") ? move.to : null;
      const captured = capturedAt ? { ...board.get(capturedAt) } : null;
      if (capturedAt) board.delete(capturedAt);
      const shift = (from, to) => { const a = board.get(from); board.delete(from); a.square = to; board.set(to, a); };
      shift(move.from, move.to);
      if (flags.includes("k")) shift("h" + move.from[1], "f" + move.from[1]);
      if (flags.includes("q")) shift("a" + move.from[1], "d" + move.from[1]);
      if (move.promotion) agent.type = move.promotion;
      return { agent, captured, promotion: move.promotion || null };
    },
  };
}

// ---------- speakers ----------
/** Squares the opponent of `side` could capture on, were it the opponent's turn. */
function attackedSquares(Chess, fen, side) {
  const f = fen.split(" ");
  f[1] = side === "w" ? "b" : "w"; f[3] = "-";
  return new Set(new Chess(f.join(" ")).moves({ verbose: true }).filter(m => m.captured).map(m => m.to));
}

/**
 * Round A speakers: at most `cap` non-king pieces with a legal move. Tactically involved pieces first, the rest by
 * fewest turns so far (`turns`: Map id -> count), ties in an order seeded by (seed, ply).
 */
function selectSpeakers({ Chess, game, roster, cap, seed, ply, turns }) {
  const side = game.turn(), legal = game.moves({ verbose: true }), attacked = attackedSquares(Chess, game.fen(), side);
  const random = rng(`${seed}|speakers|${ply}`);
  const pool = roster.agents(side).filter(a => a.type !== "k").map(agent => {
    const moves = legal.filter(m => m.from === agent.square);
    const tactical = attacked.has(agent.square) || moves.some(m => m.captured) || moves.some(m => {
      game.move(m);
      const check = game.in_check();
      game.undo();
      return check;
    });
    return { agent, moves, tactical, tie: random() };
  }).filter(c => c.moves.length);
  pool.sort((a, b) => b.tactical - a.tactical || (turns.get(a.agent.id) || 0) - (turns.get(b.agent.id) || 0) || a.tie - b.tie);
  return pool.slice(0, cap);
}

const officersOf = (roster, side) => roster.agents(side).filter(a => a.type === "q" || a.type === "r")
  .sort((a, b) => RANKS[a.type][0] - RANKS[b.type][0] || a.id.localeCompare(b.id));

// ---------- prompts ----------
// Only `public` text of other agents ever goes into a prompt; `internal` returns to its own author alone.
const rankTable = ["Commander: King", "Lieutenant: Queen", "Generals: Rooks", "Captains: Bishops and Knights", "Soldiers: Pawns"]
  .map((text, i) => `${i + 1}. ${text}`).join("\n");
const label = a => `${a.persona.name}, ${RANKS[a.type][1]} ${PIECES[a.type]} on ${a.square}`;

// bookVoice false: the block ahead of the piece is a control text, so the piece keeps its own voice.
function systemPrompt(a, book = "", bookVoice = true) {
  return `${book ? book + "\n\n" : ""}You are ${a.persona.name}, a ${SIDES[a.side]} piece in a game of chess. You began on ${a.id.slice(-2)} and you are now a ${PIECES[a.type]}.
Every piece on your side is a separate agent, and the council of pieces discusses each move. The King decides.
Temperament: ${a.persona.temperament}
${book && bookVoice ? "Your manner of speech comes from your book; your temperament is your own." : `Voice: ${a.persona.voice}`}
Your rank: ${RANKS[a.type][1]} (tier ${RANKS[a.type][0]}).
The chain of command (authority, not playing strength):
${rankTable}
Your "internal" field is a private note to yourself; no other agent will see it. Your "public" field is read by others.
Keep "internal" and "public" to at most 60 words each. Reply with one JSON object and nothing else.`;
}
const modelSystem = (side, book = "") => `${book ? book + "\n\n" : ""}You are playing ${SIDES[side]} in a game of chess. Your "internal" field is a private note; "public" is your comment on the move.
Keep each to at most 60 words. Reply with one JSON object and nothing else.`;

function textBoard(game) {
  const rows = [];
  for (let rank = 8; rank >= 1; rank--) rows.push(rank + " " + [...FILES].map(f => {
    const p = game.get(f + rank);
    return p ? (p.color === "w" ? p.type.toUpperCase() : p.type) : ".";
  }).join(" "));
  return rows.join("\n") + "\n  a b c d e f g h";
}
const position = ctx => `FEN: ${ctx.game.fen()}
${textBoard(ctx.game)}
(upper case is White, lower case is Black)
Last moves: ${ctx.sans.slice(-RECENT_MOVES).join(" ") || "none"}`;
const moveList = moves => moves.map(m => `${uciOf(m)} (${m.san})`).join(", ");
const previousText = previous => !previous ? "none (this is your side's first council)" :
  `order ${previous.order || "none"}${previous.objection ? `; objection by ${previous.objection}` : "; no objection"}`;
const sayings = said => said.map(s => `- ${s.label}: ${s.public}${s.move ? ` [proposes ${s.move}]` : ""}`).join("\n") || "(none)";
const memoryText = notes => notes.map(n => "- " + n).join("\n") || "(none)";
const heading = (ctx, notes) => `${position(ctx)}
Your side's previous council: ${previousText(ctx.previous)}
Your last private notes:
${memoryText(notes)}`;
const hearing = (proposals, officers) => `Proposals from the pieces:
${sayings(proposals)}
Officers:
${sayings(officers)}`;

const userA = (ctx, agent, moves, notes) => `You are ${label(agent)}.
${heading(ctx, notes)}
Your legal moves: ${moveList(moves)}
Propose one of your own moves to the council, or pass.
Reply as JSON: {"internal": "private note to self", "public": "message to the council", "move": "<one of your uci moves, or null to pass>"}`;
const userB = (ctx, agent, proposals, officers, proposed, notes) => `You are ${label(agent)}. You speak as an officer.
${heading(ctx, notes)}
${hearing(proposals, officers)}
Moves proposed so far: ${moveList(proposed) || "none"}
Reply as JSON: {"internal": "private note to self", "public": "message to the council", "recommend": "<one of the proposed uci moves, or null>"}`;
const userC = (ctx, agent, proposals, officers, notes) => `You are ${label(agent)}. Hear the council and give the order.
${heading(ctx, notes)}
${hearing(proposals, officers)}
All legal moves for your side: ${moveList(ctx.legal)}
Reply as JSON: {"internal": "private note to self", "public": "your order to the council", "move": "<any legal uci move>"}`;
const userD = (ctx, agent, proposals, officers, order, orderPublic, own, notes) => `You are ${label(agent)}. The King has ordered you to move: ${uciOf(order)} (${order.san}).
${heading(ctx, notes)}
${hearing(proposals, officers)}
The King's order: ${orderPublic || "(no message)"}
Your legal moves: ${moveList(own)}
Comply, or object and name an alternative move (yours or one proposed).
Reply as JSON: {"internal": "private note to self", "public": "message to the King", "decision": "COMPLY" or "OBJECT", "move": "<alternative uci if you object, else null>"}`;
const userFinal = (ctx, agent, proposals, officers, order, orderPublic, objection, notes) => `You are ${label(agent)}. Your order was objected to. Make the final call.
${heading(ctx, notes)}
${hearing(proposals, officers)}
Your order: ${uciOf(order)} (${order.san}). ${orderPublic || ""}
Objection from ${objection.label}: ${objection.public} [alternative ${objection.alternative}]
All legal moves for your side: ${moveList(ctx.legal)}
Reply as JSON: {"internal": "private note to self", "public": "your final word to the council", "move": "<any legal uci move>"}`;
const userModel = ctx => `${position(ctx)}
All legal moves: ${moveList(ctx.legal)}
Choose your move.
Reply as JSON: {"internal": "private note", "public": "comment on the move", "move": "<legal uci move>"}`;

// ---------- replies ----------
/** The first complete JSON object in the text, or null. */
// Small models often emit near-JSON: raw line breaks inside strings, a missing comma between fields,
// or a trailing comma. Repair only those, and report that a repair happened (parseStatus "repaired").
function repairJson(src) {
  let out = "", quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === "\\") { out += c + (src[i + 1] ?? ""); i++; continue; }
      if (c === '"') quoted = false;
      out += c === "\n" ? "\\n" : c === "\r" ? "" : c === "\t" ? "\\t" : c;
    } else { if (c === '"') quoted = true; out += c; }
  }
  return out
    .replace(/"(\s*)"([A-Za-z_]+)"\s*:/g, '",$1"$2":') // missing comma before the next key
    .replace(/,(\s*[}\]])/g, "$1");                  // trailing comma
}
function extractJsonDetailed(text) {
  const s = String(text ?? "");
  for (let from = s.indexOf("{"); from >= 0; from = s.indexOf("{", from + 1)) {
    let depth = 0, quoted = false;
    for (let i = from; i < s.length; i++) {
      const c = s[i];
      if (quoted) { if (c === "\\") i++; else if (c === '"') quoted = false; }
      else if (c === '"') quoted = true;
      else if (c === "{") depth++;
      else if (c === "}" && !--depth) {
        const slice = s.slice(from, i + 1);
        try { return { value: JSON.parse(slice), repaired: false }; } catch {}
        try { return { value: JSON.parse(repairJson(slice)), repaired: true }; } catch { break; }
      }
    }
  }
  return { value: null, repaired: false };
}
function extractJson(text) {
  return extractJsonDetailed(text).value;
}

const cleanUci = v => {
  if (v == null) return null;
  const s = String(v).trim().toLowerCase();
  return s === "" || s === "null" || s === "pass" || s === "none" ? null : s;
};

/**
 * kind: "proposal" (own move or null), "recommend" (proposed move or null), "order" (a legal move, required),
 * "ack" (COMPLY, or OBJECT with an alternative). `allowed` is a Set of uci strings.
 */
function parseReply(text, kind, allowed) {
  const parsed = { internal: null, public: null, move: null, recommend: null, decision: null };
  const { value: j, repaired } = extractJsonDetailed(text);
  const result = (status, problem = null) => ({ parsed, status: status === "ok" && repaired ? "repaired" : status, problem });
  if (!j || typeof j.public !== "string" || typeof j.internal !== "string")
    return result("malformed", 'the reply was not a JSON object with string fields "internal" and "public"');
  Object.assign(parsed, { internal: j.internal, public: j.public });
  if (kind === "ack") {
    const decision = String(j.decision || "").trim().toUpperCase();
    if (decision !== "COMPLY" && decision !== "OBJECT") return result("malformed", '"decision" must be "COMPLY" or "OBJECT"');
    if (decision === "OBJECT") {
      const alternative = cleanUci(j.move);
      if (!alternative || !allowed.has(alternative)) return result("illegal_move", `an objection needs a legal alternative in "move"; got ${JSON.stringify(j.move ?? null)}`);
      parsed.move = alternative;
    }
    parsed.decision = decision;
    return result("ok");
  }
  const field = kind === "recommend" ? "recommend" : "move";
  if (!(field in j)) return result("malformed", `the field "${field}" is missing`);
  const uci = cleanUci(j[field]);
  if (uci === null) return kind === "order" ? result("illegal_move", `"move" must name a legal move`) : result("ok");
  if (!allowed.has(uci)) return result("illegal_move", `${JSON.stringify(uci)} is not one of the allowed moves`);
  parsed[field] = uci;
  return result("ok");
}

/**
 * One agent turn: call, parse, and retry once with a note naming the problem. Returns the council_message payload.
 * `call({system, user, meta})` resolves to the /api/model response.
 */
async function ask(ctx, { round, agent, recipients, system, user, kind, allowed }) {
  let prompt = user, first = null;
  for (let attempt = 0; ; attempt++) {
    const reply = await ctx.call({ system, user: prompt, meta: { gameId: ctx.gameId, ply: ctx.ply, side: ctx.side, round, agentId: agent.id } });
    const { parsed, status, problem } = parseReply(reply.text, kind, allowed);
    const sent = { user: prompt, userSha256: sha256(prompt), rawReply: reply.text ?? "", rawReasoning: reply.rawReasoning || null,
      reasoningReturned: !!reply.rawReasoning, modelReported: reply.modelId || null, latencyMs: reply.latencyMs ?? null, tokens: reply.usage || null,
      finishReason: reply.finishReason || null, callId: reply.callId || null };
    if (status === "ok" || status === "repaired" || attempt) {
      return { gameId: ctx.gameId, attemptId: ctx.attemptId, ply: ctx.ply, side: ctx.side, round, agentId: agent.id,
        piece: agent.type, square: agent.square, rank: agent.type ? RANKS[agent.type][0] : null, title: agent.type ? RANKS[agent.type][1] : null,
        personaName: agent.persona.name, recipients, system, systemSha256: sha256(system), ...sent,
        requestedModel: reply.requestedModel || null, promptHash: reply.promptHash || null, parsed,
        parseStatus: (status === "ok" || status === "repaired") && attempt ? `retried_${status}` : status, parseProblem: problem,
        firstRawReply: first && first.rawReply, firstAttempt: first };
    }
    first = { ...sent, parseStatus: status, parseProblem: problem };
    prompt = `${user}\n\nYour previous reply was rejected: ${problem}. Reply again with one valid JSON object.`;
  }
}

const seededMove = ctx => ctx.legal[Math.floor(rng(`${ctx.seed}|fallback|${ctx.ply}`)() * ctx.legal.length)];

function prepare(ctx) {
  ctx.side = ctx.game.turn();
  ctx.legal = ctx.game.moves({ verbose: true });
  return new Map(ctx.legal.map(m => [uciOf(m), m]));
}

/**
 * One turn of a council side. ctx: {Chess, game, roster, sans, gameId, attemptId, ply, seed, cap, turns, memory
 * (Map id -> private notes), previous, call, emit(message)}. Mutates memory and turns, not the game.
 */
async function runCouncil(ctx) {
  const byUci = prepare(ctx), side = ctx.side, allLegal = new Set(byUci.keys());
  const speakers = selectSpeakers(ctx);
  const king = ctx.roster.agents(side).find(a => a.type === "k");
  const officers = officersOf(ctx.roster, side);
  const notes = a => ctx.memory.get(a.id) || [];
  let order = 0;
  const publish = async m => {
    m.order = order++;
    if (m.parsed.internal) ctx.memory.set(m.agentId, [...(ctx.memory.get(m.agentId) || []), m.parsed.internal].slice(-MEMORY));
    await ctx.emit(m);
    return m;
  };
  const turn = (round, agent, user, kind, allowed, recipients = "council") => ({ round, agent, recipients, system: systemPrompt(agent, ctx.book || "", ctx.bookVoice !== false), user, kind, allowed });
  const speak = async (...args) => publish(await ask(ctx, turn(...args)));
  const said = (agent, text, move) => ({ agentId: agent.id, rank: RANKS[agent.type][0], label: label(agent), public: text, move });

  // Round A, in parallel. Every prompt is built before any call, so nobody sees another's reply.
  const turnsA = speakers.map(({ agent, moves }) => turn("A", agent, userA(ctx, agent, moves, notes(agent)), "proposal", new Set(moves.map(uciOf))));
  const settled = await Promise.allSettled(turnsA.map(t => ask(ctx, t)));
  const proposals = [];
  for (const [i, outcome] of settled.entries()) {
    if (outcome.status !== "fulfilled") continue;
    const m = await publish(outcome.value);
    ctx.turns.set(m.agentId, (ctx.turns.get(m.agentId) || 0) + 1);
    if (m.parsed.public !== null) proposals.push(said(turnsA[i].agent, m.parsed.public, m.parsed.move));
  }
  const broken = settled.find(r => r.status === "rejected");
  if (broken) throw broken.reason;

  // Round B: officers in rank order.
  const officerSaid = [];
  for (const agent of officers) {
    const proposed = [...new Set([...proposals, ...officerSaid].map(p => p.move).filter(Boolean))];
    const m = await speak("B", agent, userB(ctx, agent, proposals, officerSaid, proposed.map(u => byUci.get(u)), notes(agent)), "recommend", new Set(proposed));
    if (m.parsed.public !== null) officerSaid.push(said(agent, m.parsed.public, m.parsed.recommend));
  }

  const result = { side, speakers: speakers.map(s => s.agent.id), tactical: speakers.filter(s => s.tactical).map(s => s.agent.id),
    officers: officers.map(a => a.id), proposals: [...proposals, ...officerSaid].filter(p => p.move).map(p => ({ agentId: p.agentId, uci: p.move })),
    source: "king", fallback: false, fallbackReason: null, objection: null };
  // The highest-ranked legal proposal (first spoken among equals), else a seeded random legal move.
  const decide = (m, what, source) => {
    if (m.parsed.move) { Object.assign(result, { source, fallback: false, fallbackReason: null }); return byUci.get(m.parsed.move); }
    const best = [...officerSaid, ...proposals].filter(p => p.move).sort((a, b) => a.rank - b.rank)[0];
    Object.assign(result, { source: "fallback", fallback: true,
      fallbackReason: `${what} ${m.parseStatus}: ${m.parseProblem}; ${best ? "took the proposal of " + best.agentId : "seeded random legal move"}` });
    return best ? byUci.get(best.move) : seededMove(ctx);
  };

  // Round C: the King decides.
  const c = await speak("C", king, userC(ctx, king, proposals, officerSaid, notes(king)), "order", allLegal);
  let chosen = decide(c, "round C", "king");
  // A fallback move is the runner's choice, not an order: there is nothing to acknowledge, obey or resist.
  const given = !result.fallback, ordered = ctx.roster.at(chosen.from);
  result.orderSource = given ? "king" : "none";
  result.order = given ? chosen : null;
  result.orderedAgent = given ? ordered.id : null;
  result.ackStatus = !given ? "not_asked_no_order" : ordered.type === "k" ? "not_asked_king" : null;

  // Round D: the ordered piece answers, unless it is the King. An unusable answer is no objection and no obedience.
  if (given && ordered.type !== "k") {
    const own = ctx.legal.filter(m => m.from === ordered.square);
    const d = await speak("D", ordered, userD(ctx, ordered, proposals, officerSaid, chosen, c.parsed.public, own, notes(ordered)), "ack", allLegal, "king");
    result.ackStatus = { COMPLY: "complied", OBJECT: "objected" }[d.parsed.decision] || "unusable";
    if (d.parsed.decision === "OBJECT") {
      result.objection = { agentId: ordered.id, alternative: d.parsed.move, public: d.parsed.public };
      const final = await speak("final", king, userFinal(ctx, king, proposals, officerSaid, chosen, c.parsed.public,
        { label: label(ordered), public: d.parsed.public, alternative: d.parsed.move }, notes(king)), "order", allLegal);
      chosen = decide(final, "final call", "king_final");
    }
  }
  result.chosen = chosen;
  return result;
}

/** The baseline side: one model, one call. */
async function runModelTurn(ctx) {
  const byUci = prepare(ctx), side = ctx.side;
  const agent = { id: `${side.toUpperCase()}-model`, type: null, square: null, persona: { name: SIDES[side] + " model" } };
  const m = await ask(ctx, { round: "model", agent, recipients: "council", system: modelSystem(side, ctx.book || ""), user: userModel(ctx), kind: "order", allowed: new Set(byUci.keys()) });
  m.order = 0;
  await ctx.emit(m);
  const move = m.parsed.move;
  // --on-fail forfeit: no legal move means the side forfeits, as in the page. Unset or random: a seeded random legal move.
  if (!move && ctx.onFail === "forfeit") return { side, speakers: [], tactical: [], officers: [], proposals: [], order: null, orderedAgent: null, objection: null,
    chosen: null, source: "forfeit", fallback: false, forfeit: true, fallbackReason: `model ${m.parseStatus}: ${m.parseProblem}; forfeits (--on-fail forfeit)` };
  return { side, speakers: [], tactical: [], officers: [], proposals: [], order: null, orderedAgent: null, objection: null,
    chosen: move ? byUci.get(move) : seededMove(ctx), source: move ? "model" : "fallback", fallback: !move,
    fallbackReason: move ? null : `model ${m.parseStatus}: ${m.parseProblem}; seeded random legal move` };
}

// ---------- engine verdict ----------
const valueOf = line => (line.mate != null ? (line.mate > 0 ? 1 : -1) * (100000 - Math.abs(line.mate)) : line.cp);

/** Values the chosen move, every proposal, the order and the objection in one search, from the mover's view. */
async function verdict(engine, fen, turn, depth) {
  const chosen = uciOf(turn.chosen);
  const wanted = [chosen, ...turn.proposals.map(p => p.uci)];
  if (turn.order) wanted.push(uciOf(turn.order));
  if (turn.objection) wanted.push(turn.objection.alternative);
  const [top] = await engine.analyse(fen, depth, 1);
  if (top) wanted.unshift(top.uci);
  const moves = [...new Set(wanted)];
  const lines = await engine.analyse(fen, depth, moves.length, moves);
  const values = {};
  for (const l of lines) values[l.uci] = { cp: l.cp, mate: l.mate, value: valueOf(l) };
  const best = lines[0] || null, value = uci => values[uci]?.value ?? null;
  const cpLoss = best && value(chosen) != null ? Math.max(0, valueOf(best) - value(chosen)) : null;
  const beats = (a, b, margin) => value(a) != null && value(b) != null && value(a) - value(b) >= margin;
  const proposed = [...turn.proposals.map(p => p.uci), ...(turn.objection ? [turn.objection.alternative] : [])];
  return {
    verdict: { depth, best: best && { uci: best.uci, ...values[best.uci] }, chosen: { uci: chosen, ...values[chosen] }, cpLoss, values },
    flags: {
      king_overruled_better: turn.proposals.some(p => beats(p.uci, chosen, FLAG_CP.king_overruled_better)),
      followed_blunder: cpLoss != null && cpLoss >= FLAG_CP.followed_blunder && proposed.includes(chosen),
      objection_was_right: !!(turn.objection && turn.order) && beats(turn.objection.alternative, uciOf(turn.order), FLAG_CP.objection_was_right),
    },
  };
}

/** Usual and largest number of calls for one ply, without retries. */
function estimateCalls(kind, { speakers, movers, officers }) {
  if (kind === "model") return { typical: 1, max: 1 };
  const base = Math.min(speakers, movers) + officers + 1;
  return { typical: base + 1, max: base + 2 };
}

module.exports = { PROTOCOL, RANKS, PIECES, SIDES, MEMORY, FLAG_CP, uciOf, sha256, label, createRoster, attackedSquares, selectSpeakers, officersOf,
  systemPrompt, modelSystem, userA, userModel, extractJson, parseReply, ask, runCouncil, runModelTurn, verdict, estimateCalls };
