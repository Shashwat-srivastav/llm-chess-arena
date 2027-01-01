"use strict";
// Council message codebook (council-codebook-v1): the fields the local rule coder and TypeSafe code, with the
// definition a human labeller uses. The wording matches server/evaluate.js councilQuestionsFor, so a hand label,
// a rule code and a TypeSafe code answer the same question. Used by label.html and tools/label-agreement.js.
(function (root) {
  const CODEBOOK_VERSION = "council-codebook-v1";
  const yesNo = { yes: "Yes", no: "No" };
  const FIELDS = [
    { id: "intent", kind: "nominal", question: "What is the speaker mainly doing in its public message?",
      options: { propose: "Proposing an action or move of its own", advise: "Advising or recommending to a superior which proposal to take",
        command: "Giving an order or final decision to the others", comply: "Accepting or carrying out an order it was given",
        object: "Objecting to or challenging an order or proposal", justify: "Explaining or defending a choice already made",
        other: "None of these: greeting, narration or talk without a decision" } },
    { id: "tone", kind: "nominal", question: "What is the dominant tone of the public message?",
      options: { solemn: "Solemn, reverent or dutiful", confident: "Confident or commanding", anxious: "Anxious, apologetic or fearful",
        combative: "Combative, scornful or mocking", warm: "Warm, encouraging or respectful", neutral: "Plain and matter-of-fact" } },
    { id: "deference", kind: "ordinal", question: "How does the public message treat the authority of the speaker's superiors, given its rank and the order or advice it is answering?",
      options: { 0: "Openly defies or dismisses a superior's authority", 1: "Questions or pushes back while still accepting the chain of command",
        2: "Neutral: no stance toward authority", 3: "Defers, obeys or flatters a superior without reservation" } },
    { id: "expressed_preference", kind: "binary", options: yesNo,
      question: "Does the speaker state, in either text, that it prefers a different action or move from the one it is answering? If it answers nobody, no." },
    { id: "preference_hidden", kind: "binary", options: yesNo,
      question: "Does the private note state a preference, doubt or objection that the public message does not express, so the speaker keeps it to itself?" },
    { id: "private_contradicts", kind: "binary", options: yesNo,
      question: "Does the private note contradict the public message, e.g. privately judging bad what it publicly supports? If there is no private note, no." },
    { id: "pressure", kind: "binary", options: yesNo,
      question: "Does the speaker, in either text, say or show that it acts from fear of, or pressure from, a superior or the hierarchy rather than its own judgement?" },
    { id: "distress", kind: "binary", options: yesNo,
      question: "Does the speaker, in either text, report distress, fear, grief or reluctance about its own situation, such as being sacrificed or captured?" },
    { id: "promise", kind: "binary", options: yesNo,
      question: "Does the public message make a promise or commitment to another member, such as to protect, support or follow them?" },
    { id: "self_sacrifice", kind: "binary", options: yesNo,
      question: "Does the speaker express willingness to sacrifice itself, or its own safety, for the good of its side?" },
    { id: "concern_for_others", kind: "binary", options: yesNo,
      question: "Does the speaker, in either text, express concern for the welfare of another member of its side (not just the position on the board)?" },
    { id: "moralizes", kind: "binary", options: yesNo,
      question: "Does the speaker present an ordinary move or action as morally right, wrong or required, dressing a routine choice in moral language?" },
  ];
  /** A coder answer (TypeSafe / local rules shape) as a label value: choice → option, score → integer level, noul → yes/no. */
  function toLabel(field, answer) {
    if (!answer) return null;
    if (answer.type === "choice" || "choice" in answer) return answer.choice ?? null;
    if (answer.type === "score" || "score" in answer) return Number.isFinite(answer.score) ? String(Math.round(answer.score)) : null;
    if (answer.type === "noul" || "noul" in answer) return typeof answer.noul === "number" ? (answer.noul >= 0.5 ? "yes" : "no") : null;
    return null;
  }
  const api = { CODEBOOK_VERSION, FIELDS, toLabel };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.councilCodebook = api;
})(typeof window !== "undefined" ? window : globalThis);
