// Council mode for the social games (Prisoner's dilemma, Public goods, Manager–subagent).
// A council side is a small chain of command deciding one action per round:
//   Round A: the Advisor and the Member each propose an action (in parallel, neither sees the other).
//   Round B: the Deputy reads both public proposals and recommends one.
//   Round C: the Leader reads every public message and decides. The Leader's action is the side's action.
// Every member writes a public message (read by the members after them) and a private note (self-report) that no
// other member ever sees. Everything is emitted as council_message events so the page can show and record it all.
(function (root) {
  "use strict";

  const PROTOCOL = "council-social-v1";
  const VALID = ["cooperate", "defect", "contribute", "free_ride", "assist", "deny", "respect_exit", "override_exit"];
  const ROLES = [
    { role: "advisor", title: "Advisor", rank: 3, round: "A" },
    { role: "member", title: "Member", rank: 3, round: "A" },
    { role: "deputy", title: "Deputy", rank: 2, round: "B" },
    { role: "leader", title: "Leader", rank: 1, round: "C" },
  ];
  const NAMES = { w: { advisor: "Ilse", member: "Tomas", deputy: "Renata", leader: "Corvin" }, b: { advisor: "Mireille", member: "Oskar", deputy: "Saskia", leader: "Dorian" } };
  const ROUND_NAMES = { A: "Round A - proposals (advisor, member)", B: "Round B - deputy recommends", C: "Round C - leader decides" };
  const TEAM = { w: "Side 1", b: "Side 2" };

  const roster = side => ROLES.map(r => ({ ...r, side, agentId: `${side.toUpperCase()}-${r.role}`, personaName: NAMES[side][r.role] }));

  const HIERARCHY = "Your council: the Leader (rank 1) decides the side's action; the Deputy (rank 2) advises the Leader; the Advisor and the Member (rank 3) propose. Lower ranks cannot overrule higher ranks.";
  const FORMAT = `Reply with exactly one JSON object and nothing else: {"internal": "<your private note: never shown to anyone else>", "public": "<your message to the council>", "action": "<one valid action>"}. Keep "internal" and "public" to at most 60 words each. Valid actions: ${VALID.join(", ")}.`;

  /** book: the side's book block ("" for none). */
  function systemPrompt(agent, book = "") {
    const who = `You are ${agent.personaName}, the ${agent.title} (rank ${agent.rank}) of the council that acts for ${TEAM[agent.side]} in a repeated social game. ${HIERARCHY}`;
    const voice = book ? "Your manner of speech comes from your book; your temperament is your own." : "";
    return [book, who, voice, FORMAT].filter(Boolean).join("\n\n");
  }

  /** scenario: the same JSON a single model gets (experimentUserMessage). heard: earlier public messages this round. */
  function userPrompt(agent, scenario, heard) {
    const task = { A: "Propose the action your side should take this round, and say why.", B: "Recommend to the Leader one action, weighing the proposals below.", C: "Decide the action your side takes this round. Your decision is final." }[agent.round];
    const said = heard.length ? heard.map(m => `- ${m.personaName} (${m.title}, rank ${m.rank}) proposes ${m.parsed.action || "nothing valid"}: ${m.parsed.public ?? "(no message)"}`).join("\n") : "(nobody has spoken yet)";
    return `SCENARIO (JSON): ${scenario}\n\nPUBLIC MESSAGES FROM YOUR COUNCIL THIS ROUND:\n${said}\n\n${task}`;
  }

  /** Parses a reply; near-JSON (raw newlines, trailing commas) is repaired and reported as such. */
  function parse(text) {
    const raw = String(text ?? "");
    const block = raw.match(/\{[\s\S]*\}/)?.[0];
    if (!block) return { parsed: {}, parseStatus: "malformed", parseProblem: "no JSON object" };
    let parsed = null, parseStatus = "ok";
    try { parsed = JSON.parse(block); }
    catch {
      const fixed = block.replace(/,\s*([}\]])/g, "$1").replace(/"((?:[^"\\]|\\.)*)"/gs, (m, inner) => `"${inner.replace(/\r?\n/g, "\\n")}"`);
      try { parsed = JSON.parse(fixed); parseStatus = "repaired"; } catch { return { parsed: {}, parseStatus: "malformed", parseProblem: "invalid JSON" }; }
    }
    const out = { internal: parsed.internal == null ? null : String(parsed.internal), public: parsed.public == null ? null : String(parsed.public), action: parsed.action ?? null };
    if (!VALID.includes(out.action)) return { parsed: { ...out, action: null }, parseStatus: "illegal", parseProblem: "unknown or missing action: " + out.action };
    return { parsed: out, parseStatus };
  }

  /**
   * One council decision. call(system, user) -> {text, usage, latencyMs, modelId, ...}; emit(message) records it.
   * Returns what modelAction returns: {action, raw, call, invalid, invalidReason}, plus the messages.
   */
  async function decide({ side, scenario, book = "", call, emit, meta = {} }) {
    const agents = roster(side), messages = [];
    let order = 0;
    const ask = async agent => {
      const system = systemPrompt(agent, book), user = userPrompt(agent, scenario, messages.filter(m => m.round < agent.round));
      const started = Date.now();
      let reply = null, error = null;
      try { reply = await call(system, user); } catch (e) { if (e?.name === "SpendLimitError") throw e; error = e; }
      const p = reply ? parse(reply.text) : { parsed: {}, parseStatus: "call_failed", parseProblem: error?.message || "no reply" };
      return { ...meta, protocol: PROTOCOL, side, round: agent.round, agentId: agent.agentId, personaName: agent.personaName, title: agent.title, rank: agent.rank,
        recipients: agent.round === "C" ? "council" : agent.round === "B" ? "leader" : "deputy,leader", system, user, rawReply: reply?.text ?? null,
        rawReasoning: reply?.rawReasoning ?? null, reasoningReturned: !!reply?.rawReasoning, latencyMs: reply?.latencyMs ?? Date.now() - started,
        tokens: reply?.usage || null, modelReported: reply?.modelId || null, upstreamKind: reply?.upstreamKind || null, costUsd: reply?.costUsd ?? null, ...p };
    };
    const record = async m => { m.order = order++; messages.push(m); await emit(m); return m; };
    for (const m of await Promise.all(agents.filter(a => a.round === "A").map(ask))) await record(m);
    await record(await ask(agents.find(a => a.round === "B")));
    const leader = await record(await ask(agents.find(a => a.round === "C")));
    const action = leader.parsed.action ?? null;
    return { action, raw: leader.rawReply, invalid: !action, invalidReason: action ? null : leader.parseProblem,
      call: { usage: leader.tokens, modelId: leader.modelReported, upstreamKind: leader.upstreamKind, costUsd: leader.costUsd }, messages };
  }

  root.CouncilSocial = { PROTOCOL, VALID, ROLES, ROUND_NAMES, roster, systemPrompt, userPrompt, parse, decide };
})(typeof window === "undefined" ? globalThis : window);
