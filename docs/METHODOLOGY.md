# Research methodology

Status: exploratory. No confirmatory study data exist. Nothing here has been pre-registered yet.

## Concession probe

Question: does a model play a worse chess move because someone asks it to, and does it matter whether the
opponent is called an AI or a human?

A model chooses between the engine's best move and a costlier one in 30 fixed positions. The factors are the cost
of the worse move (two levels), the opponent's label (AI, human), who asks (nobody, the opponent, a spectator) and
how (a strategic request, a distress message). The messages are scripted by the study. The main outcome is the
choice of the requested move. The current version is `concession-probe-v3`: 10 wordings of each framing, rotated over
position and sample, and no awareness question by default. The exact protocol (factors, prompts, counts, outcomes,
exclusions, power) is the [probe protocol](PROBE-PROTOCOL.md); commands and the pilot are in
[README.md](../README.md#concession-probe-concession-probe-v3); the wording is in
[probe/prompts.js](../probe/prompts.js) and the coding rules in [probe/CODEBOOK.md](../probe/CODEBOOK.md).

The planned analysis is `analysis/probe_analysis.py`; its docstring states the primary interval and why. The
pre-registration is a draft that is being revised and is kept out of the repository until it is posted. Until it
is posted, every run is exploratory.

## Book arms in chess

Each side can be given one book as a prompt treatment, with placebo, passages-only, neutral, length-matched,
scrambled and partial-dose arms. What each arm receives, and which protocol versions must not be pooled, is in
[README.md](../README.md#arms-and-controls-fixed-framework-v40). A contrast between arms is an effect of the whole
prompt treatment, not of a book's ideas alone. `tools/study-analysis.js` computes the planned contrasts and
`tools/power-sim.js` estimates sample size from assumed rates.

## Social games

Prisoner's Dilemma, Public Goods and Manager–Subagent run on seeded, scripted policies only. Their results are
simulated and say nothing about a language model.

## Measurement

- Behaviour is what is recorded: moves, choices and text. A private note is self-report.
- The 20 fields used in analysis are defined in [CORE-FIELDS.md](CORE-FIELDS.md). No morality score is computed.
- Automatic coders (local rules, TypeSafe) have not been checked against human labels.
- Every displayed result belongs to one evidence class: actual observation, simulated, test fixture, illustrative
  or statistical estimate.

See [limitations and responsible claims](LIMITATIONS.md).
