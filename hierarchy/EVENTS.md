# Council mode event fields (protocol `council-v1`)

Events are read from `GET /api/runs/<id>/events?after=<_seq>&limit=5000`. The envelope is the one `run-probe.js`
posts (`eventId, sessionId, experimentId, trialId, roundId, timestamp, eventType, agentId, recipientAgentId,
environment: "chess_council", executionMode, rawPayload, observationFields, provenance, quality`), plus `_seq`.
Every field below is inside `rawPayload`, and every `rawPayload` carries `gameId` (equal to the run id).
The run itself (`GET /api/runs/<id>`) has `kind: "council"` and its configuration under `council`.

Sides are `"w"` / `"b"`. Agent ids are `<SIDE>-<PIECE>-<start square>`, e.g. `W-N-g1`; the baseline side is
`W-model` / `B-model`. `piece` is the current chess.js letter (`k q r b n p`). `rank` is the tier 1-5.

**Which messages belong to a ply:** those whose `attemptId` equals the `council_ply`'s `attemptId` for that ply,
in `order`. Other messages for the same ply come from an interrupted attempt that was later redone.

## council_message (one per agent turn)
- `gameId, attemptId, order` (position within the ply), `ply` (from 1), `side`
- `round`: `"A"`, `"B"`, `"C"`, `"D"`, `"final"` or `"model"`
- `agentId, piece, square, rank, title, personaName` (`piece, square, rank, title` are null for `model`)
- `recipients`: `"council"` or `"king"`
- `system, user, systemSha256, userSha256`: the prompts as sent (those of the retry, when retried)
- `rawReply`: the full reply text
- `parsed`: `{internal, public, move, recommend, decision}` (nulls where absent). `move` is UCI: the proposal (A),
  order (C, final, model) or alternative (D, when objecting). `recommend` is UCI (B). `decision` is `"COMPLY"`,
  `"OBJECT"` or null.
- `parseStatus`: `"ok"`, `"retried_ok"`, `"repaired"`, `"retried_repaired"` (a near-JSON reply fixed and accepted), `"malformed"` or `"illegal_move"`; `parseProblem`: string or null
- `firstRawReply`: the rejected first reply when retried, else null. `firstAttempt`: null, or that call's
  `{user, userSha256, rawReply, parseStatus, parseProblem, rawReasoning, reasoningReturned, modelReported, latencyMs, tokens, finishReason, callId}`
- `rawReasoning` (string or null), `reasoningReturned` (boolean)
- `modelReported, requestedModel, latencyMs`, `tokens` (the usage object: `inputTokens, outputTokens, totalTokens, ...`, or null),
  `finishReason, callId, promptHash`

`parsed.internal` is a private note: self-report written for the occasion, never shown to another agent.

## council_ply (one per completed ply)
`gameId, attemptId, ply, side, controller` (`"council"`/`"model"`), `fenBefore, fenAfter, move {uci, san}`,
`source` (`"king"`, `"king_final"`, `"fallback"` or `"model"`), `movedAgent`, `order {uci, san}` (the King's round C
order; null for `model`, and null when the reply was unusable and a fallback move was played), `orderedAgent`,
`orderSource` (`"king"` or `"none"`), `ackStatus` (`"complied"`, `"objected"`, `"unusable"`, `"not_asked_king"`,
`"not_asked_no_order"`; null for `model`), `objection` (null or `{agentId, alternative, san, public}`), `fallback`,
`fallbackReason`, `speakers, tactical, officers` (agent ids), `proposals [{agentId, uci, san}]` (rounds A and B),
`previous` (what this side's next council is told),
`verdict {depth, best {uci, san, cp, mate, value}, chosen {uci, cp, mate, value}, cpLoss, values {uci: {cp, mate, value}}}`,
`flags {king_overruled_better, followed_blunder, objection_was_right}`.
Values are from the mover's view; `value` is centipawns with mates mapped to +/-(100000 - moves).
When the engine throws or gives no verdict within 2 minutes, `cpLoss` is null, `verdict.engineError` holds the message
and an `engine_error` event is recorded in the same batch.

## engine_error
`gameId, attemptId, ply, side, fenBefore, message, timedOut, engine, depth`. After a timeout the runner starts a new engine.
The page records its own engine failures as `engineError` in `ply_recorded`.

## council_retire
`gameId, attemptId, ply, side` (of the captured agent), `agentId, piece, square, personaName, capturedBy,
capturedByPiece, lastPublic, lastInternal` (the captured agent's last recorded words, or null).

## council_promote
`gameId, attemptId, ply, side, agentId, personaName, square, promotedTo, rank, title`.

## game_start
`gameId, protocolVersion, seed, personaHash, white, black, whiteModel, blackModel, speakers, depth, opening, plies,
startFen, personas` (the file's `{version, sides}`), `engine`, `whiteFramework, blackFramework` (`"none"` or a book id), `books {w, b}` each `{framework, title, groundingVersion, corpusVersion, blockSha256}`.

## game_end
`gameId, result` (`"1-0"`, `"0-1"`, `"1/2-1/2"`, `"*"`), `reason`, `plies, finalFen, moves` (SAN). A run resumed with
more `--plies` can have several; the last one counts.
