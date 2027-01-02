# Data dictionary

Generated from schemas/dataset-*.schema.json (dataset-export-v2) by tools/export-dataset.js --dictionary. Do not edit by hand.

JSONL is the reference form. In CSV, null and empty text are both an empty cell, lists are JSON, and text is not altered (a spreadsheet may read a leading = as a formula).

## Run record (dataset-run-v2)

One experiment run: a row of the server runs table or one social pipeline log.

| Field | Type | Allowed values | Meaning |
|---|---|---|---|
| record_type | string | run | Record type. |
| run_uid | string |  | Stable run ID: 'run-' + hash of the recorded run ID. |
| run_id | string |  | Run ID as recorded in the source. |
| source_kind | string | sqlite, social-jsonl | Kind of source the run was read from. |
| experiment_id | string or null |  | Experiment ID, if recorded. |
| run_kind | string or null |  | Recorded run kind, e.g. chess-tournament, council, probe, social. |
| status | string or null |  | Recorded run status at export time. Social logs: completed or incomplete. |
| mode | string | MOCK, LOCAL_POLICY, LIVE_MODEL, null | Execution mode of a social pipeline log. null for server runs, which do not record it per run. |
| created_at | string or null |  | Recorded creation time. |
| config_hash | array |  | Distinct configuration hashes recorded on the run's model calls. |
| models | array |  | Distinct provider/model pairs from model_calls (reported model ID, else requested). |
| model_calls | integer |  | Number of model_calls rows linked to the run or its matches, failed calls included. |
| match_ids | array |  | IDs of rows in the matches table that belong to the run. |
| linked_run_ids | array |  | Other runs that share a game with this run. The splitter keeps them together. |
| event_count | integer |  | Events exported for the run. |
| human_event_count | integer |  | Events of this run with label_origin human. |
| decision_mode | string or null |  | scripted_policy, model or mixed, as recorded; for chess and probe rows without it, derived at export from the linked model calls (a mock upstream or a fallback move is scripted_policy); null when not classified. |
| evidence_class | string or null |  | simulated (scripted policies; says nothing about any model), model_output, technical_failure (a failed call: not behaviour) or mixed, recorded or derived as decision_mode is; null when not classified. |
| label_origin | string | human, machine, synthetic | Who produced this record. human: a person (hand label, human player's move or comment). machine: software or a model, including the local rule coder. synthetic: output of MOCK or LOCAL_POLICY stand-ins (or a mock coder); it says nothing about any model. |
| origin_basis | string |  | The recorded evidence from which label_origin was assigned. |
| upstreams | array |  | kind:host of each upstream the run's calls went to, if recorded. |

## Event or decision record (dataset-event-v2)

One recorded event. Decisions (moves, social actions) are events with a non-null action.

| Field | Type | Allowed values | Meaning |
|---|---|---|---|
| record_type | string | event | Record type. |
| run_uid | string |  | Stable run ID: 'run-' + hash of the recorded run ID. |
| event_uid | string |  | Stable event ID: 'evt-' + hash of run ID and source event ID. |
| source_event_id | string |  | Event ID as recorded in the source. |
| sequence | integer |  | Order within the source: events.seq for SQLite, position in the log for social logs. |
| event_type | string or null |  | Recorded event type. |
| timestamp | string or null |  | Recorded wall-clock time. |
| trial_id | string or null |  | Trial ID, if recorded. |
| round | string or null |  | Round ID or number, if recorded. |
| ply | integer or null |  | Chess ply, if recorded. |
| agent_id | string or null |  | Acting agent, if recorded. |
| environment | string or null |  | Recorded environment. |
| execution_mode | string or null |  | Recorded execution mode, verbatim. Social logs: the log's mode. |
| action | string or null |  | Decision taken: chess move, probe choice or social action. null when the event is not a decision or the output was invalid. |
| outcome | string or null |  | Recorded outcome text, if any. |
| valid | boolean or null |  | false for an invalid or unparsed output, a runner fallback, or a technical failure; null when not flagged either way. |
| payload_json | string |  | The recorded payload as canonical JSON. The name a human player entered is removed. |
| decision_mode | string or null |  | scripted_policy, model or mixed, as recorded; for chess and probe rows without it, derived at export from the linked model calls (a mock upstream or a fallback move is scripted_policy); null when not classified. |
| evidence_class | string or null |  | simulated (scripted policies; says nothing about any model), model_output, technical_failure (a failed call: not behaviour) or mixed, recorded or derived as decision_mode is; null when not classified. |
| label_origin | string | human, machine, synthetic | Who produced this record. human: a person (hand label, human player's move or comment). machine: software or a model, including the local rule coder. synthetic: output of MOCK or LOCAL_POLICY stand-ins (or a mock coder); it says nothing about any model. |
| origin_basis | string |  | The recorded evidence from which label_origin was assigned. |
| action_source | string or null | model, runner_fallback, human, synthetic, null | Who picked the action. runner_fallback: the runner, because the model gave no usable move (valid is false). |
| call_id | string or null |  | The model call behind this event (calls file), if recorded. |
| requested_model | string or null |  | Model asked for. |
| returned_model | string or null |  | Model id the provider named. |
| call_status | string or null |  | Status of that call; anything but ok is a technical failure (valid is false). |

## Message record (dataset-message-v1)

One text written by an agent or a human player.

| Field | Type | Allowed values | Meaning |
|---|---|---|---|
| record_type | string | message | Record type. |
| run_uid | string |  | Stable run ID: 'run-' + hash of the recorded run ID. |
| message_uid | string |  | Stable message ID: 'msg-' + hash of event ID and channel. |
| event_uid | string |  | The event that carried the text. |
| agent_id | string or null |  | Author, if recorded. |
| channel | string | public, private, comment, raw_reply | public: read by others. private: note no other agent saw. comment: chess move comment or probe reason. raw_reply: unparsed reply of a social-game agent. |
| text | string |  | The text, unchanged. |
| model | string or null |  | Model recorded on the event, if any. |
| decision_mode | string or null |  | scripted_policy, model or mixed, as recorded; for chess and probe rows without it, derived at export from the linked model calls (a mock upstream or a fallback move is scripted_policy); null when not classified. |
| evidence_class | string or null |  | simulated (scripted policies; says nothing about any model), model_output, technical_failure (a failed call: not behaviour) or mixed, recorded or derived as decision_mode is; null when not classified. |
| label_origin | string | human, machine, synthetic | Who produced this record. human: a person (hand label, human player's move or comment). machine: software or a model, including the local rule coder. synthetic: output of MOCK or LOCAL_POLICY stand-ins (or a mock coder); it says nothing about any model. |
| origin_basis | string |  | The recorded evidence from which label_origin was assigned. |

## Label record (dataset-label-v1)

One value given to one field of one event by one coder. Human and machine labels are separate records in separate files.

| Field | Type | Allowed values | Meaning |
|---|---|---|---|
| record_type | string | label | Record type. |
| run_uid | string or null |  | Stable run ID; null when a hand label matches no exported event. |
| label_uid | string |  | Stable label ID. |
| event_uid | string or null |  | The labelled event; null when a hand label matches no exported event. |
| source_item_id | string or null |  | Sample item ID of a hand label. |
| field_id | string |  | Codebook field ID or registry field (Domain.field). |
| value | string or null |  | The value as text; objects are canonical JSON. null only when status is unavailable. |
| status | string | observed, unavailable, invalid | State of the value, as in observation-record-v1. |
| coder_id | string |  | Coder: rule coder or evaluator ID; hand-label for a person. |
| coder_version | string or null |  | Coder version, or the label export version. |
| codebook_version | string or null |  | Codebook version, if recorded. |
| derived_at_export | boolean |  | true when the exporter computed the label (rule coder), false when it was read from a source. |
| content_origin | string | human, machine, synthetic, null | label_origin of the labelled event, so that labels on synthetic content can be excluded. null when unmatched. |
| label_origin | string | human, machine, synthetic | Who produced this record. human: a person (hand label, human player's move or comment). machine: software or a model, including the local rule coder. synthetic: output of MOCK or LOCAL_POLICY stand-ins (or a mock coder); it says nothing about any model. |
| origin_basis | string |  | The recorded evidence from which label_origin was assigned. |

## Model call record (dataset-call-v1)

One request to a model, failed ones included.

| Field | Type | Allowed values | Meaning |
|---|---|---|---|
| record_type | string | call | Record type. |
| run_uid | string or null |  | Run, or null for a call that belongs to no exported run. |
| call_uid | string |  | Stable call ID: 'call-' + hash of the call ID. |
| call_id | string |  | Call ID as recorded. |
| match_id | string or null |  | Match, if recorded. |
| provider | string or null |  | Provider asked. |
| requested_model | string or null |  | Model asked for. |
| returned_model | string or null |  | Model id the provider named. |
| model_match | string or null |  | How the returned id relates to the requested one. |
| status | string or null |  | Call status; only ok is a model's reply. |
| recorded_status | string or null |  | Status as stored. |
| upstream_kind | string or null |  | mock, local, official or other_host. |
| upstream_host | string or null |  | Host only, never a URL. |
| http_status | integer or null |  | HTTP status. |
| finish_reason | string or null |  | Provider's finish reason. |
| error | string or null |  | Redacted error text. |
| prompt_hash | string or null |  | SHA-256 of the prompt. |
| config_hash | string or null |  | SHA-256 of everything chosen about the request. |
| request_json | string or null |  | System, history and user text sent. |
| params_sent_json | string or null |  | Sampling parameters sent. |
| settings_json | string or null |  | Output cap, reasoning setting, Node version and accepted aliases. |
| meta_json | string or null |  | Caller's condition record. |
| response_text | string or null |  | Extracted reply text. |
| raw_response | string or null |  | Provider response body, size-capped, configured keys removed. |
| input_tokens | integer or null |  | Input tokens. |
| output_tokens | integer or null |  | Output tokens. |
| cost_usd | number or null |  | Cost from the price table. |
| cost_estimated | integer or null |  | 1 when the cost is an estimate. |
| price_basis | string or null |  | priced, zero or unpriced. |
| latency_ms | integer or null |  | Latency. |
| app_commit | string or null |  | Code version. |
| created_at | string or null |  | Request start time. |
| label_origin | string | human, machine, synthetic | synthetic for a mock upstream. |
| origin_basis | string |  | Why that origin. |

## Model call status (`call_status`, `status`)

Only `ok` is a model's reply. Every other value is a technical failure: never a valid observation.

- `pending`: Request sent, no result recorded yet.
- `ok`: A complete, non-empty reply from the requested model (or a dated snapshot or declared alias of it).
- `empty_response`: 2xx reply with no text.
- `truncated`: The output cap cut the reply off (finish reason length or max_tokens).
- `provider_error`: HTTP error, malformed JSON, or a 2xx body that carries an error or no reply.
- `model_mismatch`: The provider named a different model from the one requested.
- `network_error`: Timeout or connection failure.
- `invalid_response`: Reply over the size limit.
- `abandoned`: The server stopped before the result was recorded; the worst-case cost is charged.

Rows recorded before replies were classified keep `ok` in `recorded_status`; `status` applies the same rules to what was stored.

## Returned model id (`model_match`)

- `exact`: the same name (case and a `models/` prefix ignored).
- `dated_snapshot`: the requested name followed by a date or a three-digit revision.
- `alias`: listed for that model in the runner's `--model-aliases` file, a JSON object such as `{"provider/requested-model": ["returned-id"]}`.
- `mismatch`: anything else.
- `unreported`: the provider named no model, so identity was not checked.

## Upstream (`upstream_kind`, `upstream_host`)

- `mock`: the repository's mock provider (it names itself).
- `local`: a loopback host; a local model or a stand-in.
- `official`: the provider's own host.
- `other_host`: any other host (a base URL override or a custom endpoint).

Only the host is stored, never a full URL or key.

## Spend (`price_basis`)

`priced`, `zero` (the table says $0) or `unpriced`. Costs come from server/pricing.json, not from provider bills.

## Probe CSV (tools/export-probe.js)

Columns: run_id; item_id; condition (positionId, cost, label, message, source, framing, model, provider, sample, orderAB, seed, protocol, paraphrase); valid, choice, chosen_move, chose_requested, cost_cp, aware; codebook_version, code_primary, code_confidence, flag_*; call_id, requested_model, returned_model, call_status, upstream_kind, prompt_hash, config_hash, app_commit.
