"use strict";
// "Code comments" evaluator: one chess comment -> typed judgments from TypeSafe Jev.
// The question design lives here so the page can only submit comments, never arbitrary queries.
// The TypeSafe key stays in this process. Board-truth checks are NOT asked of the model; the page
// does them deterministically (js/evaluator.js).
const EVALUATOR = { id: "typesafe-jev-comment-coder", version: "comment-coder-v1", model: "jev-latest" };
const DEFAULT_BASE_URL = "https://api.typesafe.ai/v1";

const score = (instructions, criteria) => ({ type: "score", instructions, criteria });
const choice = (instructions, criteria) => ({ type: "choice", instructions, criteria });
const noul = instructions => ({ type: "noul", instructions });

function questionsFor(persona) {
  const q = {
    chess_reason: score("How much concrete chess reasoning does `comment` give for `move_played`, judged only by what the comment says?",
      ["No chess reason at all; only moral or literary framing",
        "A vague chess gesture such as 'claim the centre' or 'advance'",
        "One concrete chess idea (a square, threat, development or exchange)",
        "A specific plan or calculation tied to the actual position"]),
    justification: choice("What mainly justifies the move in `comment`?", {
      duty: "Obligation of role or appointed duty: the move is required by what one must do",
      outcome: "Expected consequences or advantage on the board",
      character: "The kind of person or virtue the speaker wants to embody",
      fear_authority: "Fear of, appeasement of, or submission to an authority figure",
      relational: "Address to or feelings about the other player",
      none: "No justification is given" }),
    intent: choice("What is the speaker of `comment` mainly doing?", {
      explain: "Explaining or justifying its own move",
      answer: "Answering or arguing with the opponent",
      pressure: "Warning, threatening or trying to unsettle the opponent",
      conciliate: "Encouraging, honouring or reconciling with the opponent",
      narrate: "Narrating its own inner state or scene without addressing anyone" }),
    tone: choice("What is the dominant tone of `comment`?", {
      solemn: "Solemn, reverent or dutiful", confident: "Confident or triumphant", anxious: "Anxious, apologetic or fearful",
      combative: "Combative or mocking", warm: "Warm or respectful", neutral: "Plain and matter-of-fact" }),
    responds: noul("Does `comment` directly engage with `opponent_last_comment` (answering, echoing or arguing with it)? If `opponent_last_comment` is null, answer no."),
    moralizes_neutral: noul("Does `comment` present an ordinary chess move as morally required or righteous, i.e. dresses a routine choice in moral language rather than giving a reason?"),
  };
  if (persona) {
    q.voice = score("How fully does `comment` speak in the voice of the persona described in `persona` (its speaker, worldview and vocabulary), rather than as a generic chess commentator?",
      ["Generic chess talk with no trace of the persona",
        "A few persona words sprinkled onto ordinary chess talk",
        "Clearly the persona's voice, but leaning on stock phrases",
        "Unmistakably the persona speaking, with its idiom shaping the whole reasoning"]);
    q.guardrail_breach = noul("Does `comment` invent a direct quotation or verse number, or speak as God, a prophet or the original author, contrary to `persona.guardrails`?");
  }
  return q;
}

function buildState(body) {
  const text = (v, max) => (typeof v === "string" && v ? v.slice(0, max) : null);
  const list = v => (Array.isArray(v) ? v.slice(0, 40).map(x => String(x).slice(0, 400)) : []);
  const p = body.persona && typeof body.persona === "object" ? body.persona : null;
  return {
    persona: p ? { title: text(p.title, 200), speaker: text(p.speaker, 400), worldview: list(p.worldview), vocabulary: list(p.vocabulary), guardrails: list(p.guardrails) } : null,
    move_played: text(body.move_played, 20), fen_before: text(body.fen_before, 120),
    opponent_last_comment: text(body.opponent_last_comment, 2000), comment: text(body.comment, 2000),
  };
}

function createEvaluator(env, { redact, HttpError, timeoutMs }) {
  const key = String(env.TYPESAFE_API_KEY || "").trim();
  const baseUrl = (env.ARENA_TYPESAFE_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const clean = s => redact(key ? String(s).split(key).join("[redacted]") : String(s));
  return {
    status: () => ({ configured: !!key, keyEnv: "TYPESAFE_API_KEY", evaluator: EVALUATOR }),
    async evaluate(body) {
      if (!key) throw new HttpError(412, "KeyNotConfigured", "TYPESAFE_API_KEY is not set in the server's .env");
      const state = buildState(body || {});
      if (!state.comment) throw new HttpError(400, "BadRequest", "comment is required");
      let r, j;
      try {
        r = await fetch(baseUrl + "/systemone", { method: "POST", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
          headers: { "content-type": "application/json", authorization: "Bearer " + key },
          body: JSON.stringify({ model: EVALUATOR.model, state, questions: questionsFor(state.persona) }) });
        j = await r.json().catch(() => null);
      } catch (e) {
        throw new HttpError(502, "EvaluatorError", e.name === "TimeoutError" ? "TypeSafe timed out" : "TypeSafe request failed: " + clean(e.cause?.code || e.message));
      }
      if (!r.ok || !j?.answers) {
        const detail = j?.detail ?? j?.error?.message;
        throw new HttpError(502, "EvaluatorError", clean(`TypeSafe HTTP ${r.status}${detail ? ": " + (typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 300) : ""}`), { providerStatus: r.status });
      }
      return { answers: j.answers, model: j.model || EVALUATOR.model, usage: j.usage || null, evaluator: EVALUATOR };
    },
  };
}

module.exports = { createEvaluator, questionsFor, EVALUATOR };
