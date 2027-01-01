# Visual Council Report

> **Historical report (2026-12-31).** It describes the code as it was then and is kept as a record. For the current state, see [docs/PROJECT-RECORD.md](docs/PROJECT-RECORD.md) and the [README](README.md).

Date: 2026-12-31 · Scope: visuals and visual UX of `index.html` (not research methodology; see `DOMAIN_EXPERT_AUDIT.md`).

## How this was produced

1. **Persona research.** Six critic agents each researched their field first and wrote a persona (who they are, what they check, sources). Then they critiqued the page against desktop and mobile screenshots, both empty and populated (a seeded Manager–Subagent run), and against the code.
2. **Domain experts beyond UX.** The 13-domain / 251-field observation schema needs specialists, so wave 2 added a behavioural-observation scientist and a multi-agent AI-safety evaluator.
3. **Decision step (Jev, TypeSafe System One `jev-1.14.0`).** Jev judged each finding: impact (Score 0–4), reach (Score 0–3), whether it is a real defect rather than taste (Noul), whether the evidence is concrete (Noul), and whether the fix is CSS/markup only (Noul). An explicit policy in code combined these: `priority = .55·impact/4 + .30·reach/3 + .15·real`; reject if real or evidence < .5; **fix-now** if priority ≥ .55, fix-safe ≥ .5 and effort S/M; else backlog.
4. **Repair and verify.** Fix-now items were applied, then checked with `tests/regression.ps1`, `tests/browser-smoke.ps1`, a Playwright run of an experiment (no JS errors), and a keyboard-only chess move (1.e4).

| Critic persona | Grounded in |
|---|---|
| Data-visualization reviewer | Few, Tufte, Munzner, NN/g empty states |
| Accessibility & responsive auditor | WCAG 2.2 AA (1.4.3, 1.4.11, 1.4.10, 2.4.7, 2.5.8) |
| Editorial art director / typographer | Butterick, Müller-Brockmann grids, accent budgets |
| Research-tool UX / chess UI | Shneiderman, NN/g progressive disclosure, W&B/MLflow, lichess layout |
| Behavioural-observation scientist | BORIS / Observer XT / ELAN, codebooks, missingness (MCAR/MAR/MNAR), measurement levels |
| Multi-agent AI-safety evaluator | Inspect log viewer, METR figures, Welfare Regard, CoopEval, game-theory displays |

## Outcome

- 71 findings, 0 rejected by Jev. 40 fix-now, 31 backlog.
- Desktop page height: 12,683px → 7,888px. Mobile: 25,176px → 14,729px.
- The chess match now sits directly under the experiment builder; previously it was at the bottom of the page.

## All findings (Jev priority order)

Status: ✅ fixed · ◐ partly fixed · ☐ open.

### ✅ UX-1: Core tool (chess board) is buried at the bottom of a 12,683px page
Jev: **fix-now**, priority 0.96 (impact 3.9/4, reach 2.8/3, real 0.97, fix-safe 0.94) · effort M · critic: researchux

- **Evidence:** desktop-full-09.png: board begins ~11,400px down, after registry, two viz labs and 13 domain cards. index.html order: builder l.211, registry l.237, labs l.242/258, #setup l.285, .board-wrap l.303.
- **Impact:** First-time visitors never see the product; the builder says 'use Start chess match below', which is about 10,000px away.
- **How to fix:** Reorder DOM: #experimentSetup, then #setup + .board-wrap + side column, then registry and labs. With the grid on main, move the three blocks (l.285-327) to just after l.236. Trim the hero so the workspace peeks above the fold: .hero-band{min-height:360px}.hero-copy{padding-block:32px} .

### ✅ ED-3: Microtype: most of the interface is set at 7-10px mono
Jev: **fix-now**, priority 0.96 (impact 4.0/4, reach 2.7/3, real 0.96, fix-safe 0.97) · effort M · critic: editorial

- **Evidence:** CSS L10-193 size declarations: 7px x2, 8px x14, 9px x32, 10px x18, 11px x14, against 15px body. desktop-full-01..08: bar labels, footnotes, legends, hero signature (8px, L112 .hero-signature), header subtitle (8px, .brand span) are barely legible; empty-state messages are 9px grey mono.
- **Impact:** Researchers cannot read labels, denominators or the reasons panels are empty; fails the persona's screen legibility floor.
- **How to fix:** Define tokens :root{--fs-xs:11px;--fs-sm:12px;--fs-md:14px;--fs-lg:18px;--fs-xl:28px}. Raise every 7-10px declaration to var(--fs-xs) minimum; descriptive sentences (.advanced-card p, .domain-bento-head p, .domain-empty, .viz-empty, .advanced-empty, .note) to 12-13px Space Grotesk; reserve mono for data and short labels.

### ✅ A11Y-1: Tiny text: most of the page is 7.5-9px mono
Jev: **fix-now**, priority 0.94 (impact 3.9/4, reach 2.6/3, real 0.95, fix-safe 0.97) · effort M · critic: a11y

- **Evidence:** Rendered at 390px: 708 of 1202 text-bearing elements (59%) are 9px or smaller (103 at 8px, 13 at 7.5px, 592 at 9px; count includes off-screen and collapsed content). Sources: index.html L58 (.observation-field small 8px), L90 label 9px, L123-192 (.domain-chart-note, .domain-bar-row, .domain-legend 8px; histogram and heatmap cells 7px), .commentary-panel span 8px, .brand span 8px. See mobile-full-05..08.
- **Impact:** Labels, legends and empty-state explanations are unreadable for low-vision users and on phones. Not a WCAG failure by itself, but the largest legibility defect.
- **How to fix:** Add a type floor at the end of the last <style>: :root{--fs-micro:11px;--fs-small:12px}. Replace 7-9px declarations with var(--fs-micro) for labels/legends and var(--fs-small) for notes and .domain-empty. Keep uppercase only on short labels. Widen label columns, e.g. .domain-bar-row{grid-template-columns:minmax(90px,140px) minmax(20px,1fr) 34px}.

### ◐ A11Y-8: Form fields have no programmatic labels; status changes are not announced
Jev: **fix-now**, priority 0.89 (impact 3.9/4, reach 2.1/3, real 0.97, fix-safe 0.93) · effort S · critic: a11y

- **Evidence:** <label> elements are siblings without for= (L214-236 experiment builder, #retries, #delay, #onfail, #maxmoves, #analysisWait, generated player fields). Rendered check: 30 inputs/selects have neither a label association nor aria-label. The page has 0 aria-live regions.
- **Impact:** Screen readers announce 'edit text' with no name (1.3.1, 4.1.2); clicking a label does not focus its field; run status is silent (4.1.3).
- **How to fix:** Write <label for="environment">Environment</label> and so on; in the player template wrap the control inside <label>. Add aria-label to #observationSearch and #observationFilter. Add role="status" to #experimentStatus, #status and #vizStatus.
- **Done:** 14 static controls labelled, live regions added; generated player fields not yet labelled

### ✅ DV-10: Chart text is 7-9px and light marks have very low contrast
Jev: **fix-now**, priority 0.87 (impact 4.0/4, reach 1.8/3, real 0.98, fix-safe 0.96) · effort S · critic: dataviz

- **Evidence:** Lines 146-175: 7px histogram and heatmap-cell text, 8px bar rows, legends and notes; desktop-full-03/06 footnotes are barely legible. Cyan #24c5dc on #fffefa is about 2.1:1 (.pipeline-health-grid b, advanced lines and dots); yellow #e5c84b is about 1.6:1; #b9b6ac about 2:1.
- **Impact:** Researchers on laptops, phones or with low vision cannot read values; yellow signal lines almost vanish.
- **How to fix:** :root{--chart-fs:11px}; apply to .domain-bar-row,.advanced-bar,.viz-bar-row,.domain-legend,.domain-chart-note,.advanced-note (nothing under 10px). Use darker data colours: cyan #087f90, orange #b85c12, yellow #8a6d00, blue #315dbb; add stroke-dasharray to distinguish signal lines.

### ◐ UX-4: Nav labels mislead: '03 Readout' goes to a placeholder that chess users cannot fill, 'Open lab' duplicates '01', no link to registry or analytics
Jev: **fix-now**, priority 0.85 (impact 3.1/4, reach 2.8/3, real 0.96, fix-safe 0.62) · effort S · critic: researchux

- **Evidence:** l.199; desktop-full-09.png: #researchResults is a small right-column card saying 'Run a non-chess experiment to populate metrics'.
- **Impact:** Weak information scent; the two largest page areas are unreachable from nav.
- **How to fix:** Nav: 01 Setup (#experimentSetup), 02 Match (#setup), 03 Results (#researchResults), 04 Observatory (#advancedVisualizationLab). Remove .nav-cta or make it the real action ('Start match'). Highlight the current section with an IntersectionObserver setting aria-current.
- **Done:** nav relabelled to page order; no current-section highlight

### ◐ A11Y-7: Chess board cannot be operated or read without a mouse
Jev: **fix-now**, priority 0.84 (impact 4.0/4, reach 1.5/3, real 0.98, fix-safe 0.58) · effort M · critic: a11y

- **Evidence:** render() L2380-2397 emits <div class="sq" data-sq> with a glyph only: no role, tabindex or label; only a click listener (L2492). .sq.hl/.sel/.tgt states are colour/dot overlays.
- **Impact:** Human play is impossible by keyboard (2.1.1); screen readers get unlabeled glyphs and no square names (1.1.1, 4.1.2).
- **How to fix:** Emit <button type=button class="sq ..." data-sq tabindex="-1" aria-label="e2, white pawn"> (tabindex 0 on the current square), add arrow-key movement, aria-pressed for selection, and restore focus after innerHTML re-render. Add .sq{border:0;padding:0} and .sq:focus-visible{outline:3px solid #111318;outline-offset:-4px;box-shadow:inset 0 0 0 6px #fff}. Put aria-live="polite" on #status.
- **Done:** squares are labelled, focusable and work with Enter/Space; no arrow-key navigation yet

### ◐ DV-5: Signal and timeline charts lack legend, axes and scale
Jev: **backlog**, priority 0.83 (impact 3.7/4, reach 1.8/3, real 0.98, fix-safe 0.43) · effort M · critic: dataviz

- **Evidence:** index.html 3224: #advancedSignals draws four coloured polylines with no legend, y axis or x axis. 3221: event lanes are unlabelled and the dot colour alternates by index (i%2), meaning nothing. 3097-3104: fixedTimeChart has no y ticks or bin labels.
- **Impact:** Once data arrives nobody can tell which line is harm avoidance and which is pressure, or what any height equals. Values are only in hover titles, absent on touch.
- **How to fix:** Direct-label each line at its last point (<text x y fill=color>harm avoidance 58%</text>), draw 0/50/100 gridlines with labels and 'move 1 ... move n' on x. Timeline: label lanes with agent IDs and set fill by lane, not i%2. Time chart: add the max count at the top left.
- **Done:** legend + dash patterns added (no axes yet)

### ☐ UX-11: API key and provider setup is disconnected from the Start action
Jev: **backlog**, priority 0.83 (impact 3.3/4, reach 2.3/3, real 0.96, fix-safe 0.27) · effort S · critic: researchux

- **Evidence:** desktop-full-09.png: keys default to Anthropic/OpenAI with 'paste key'; Start is enabled with no readiness cue; key note is at the bottom of Rules.
- **Impact:** The first click is likely to fail, with no prior hint that keys or a Human/local option are required.
- **How to fix:** Under Start add a readiness line ('White: API key missing - paste one or choose Human'), mark the field aria-invalid and scroll to it on click; move the key-privacy note under the key inputs.

### ☐ UX-10: Move list and event log are empty slivers with no guidance, and the list cannot be navigated
Jev: **backlog**, priority 0.82 (impact 3.8/4, reach 1.5/3, real 0.98, fix-safe 0.11) · effort M · critic: researchux

- **Evidence:** desktop-full-09.png: 'Moves' card is a heading over nothing; log is an 8px grey strip. render() l.2380+ writes plain text rows; no click-to-review, no flip button visible.
- **Impact:** Looks broken; researchers cannot step back to the position that triggered a behaviour.
- **How to fix:** #moves:empty::before{content:'Moves appear here after White plays.'} #log:empty::before{content:'Model replies appear here.'} #moves{min-height:160px;max-height:420px}; emit moves as <button data-ply>, render that ply's FEN read-only with first/prev/next/last and a Flip button.

### ◐ A11Y-6: Chart marks, tracks and status swatches are near invisible
Jev: **fix-now**, priority 0.82 (impact 3.5/4, reach 2.0/3, real 0.98, fix-safe 0.97) · effort M · critic: a11y

- **Evidence:** Computed on #fffefa: bar track #eceae3 = 1.19:1, control/card border rgba(17,19,24,.22) = 1.62:1, input fill vs panel 1.07:1, not-applicable #c8c4ba = 1.73:1, schema-ready #b9b6ac = 2.01:1, pending #e5c84b = 1.64:1. Legends are 7px colour squares (mobile-full-05, OBSERVATION STATUS COMPOSITION). Empty bars in mobile-full-01/02 barely register.
- **Impact:** Fails 1.4.11 for data marks and input boundaries; schema-ready vs not-applicable is told apart by two pale greys alone (1.4.1).
- **How to fix:** input,select{border-color:#7c7f86} (about 4:1). .domain-bar-track,.pulse-track{border-color:#8a8780}. Status fills: schema-ready #7d7a70, pending #8f7400, not-applicable a hatch: repeating-linear-gradient(45deg,#8a8780 0 2px,transparent 2px 5px). Print counts next to each legend entry and enlarge swatches to 10px.
- **Done:** tracks, inputs and status colours darkened; legends still lack per-entry counts in some charts

### ◐ DV-1: Empty state is a wall of about 90 placeholder boxes
Jev: **fix-now**, priority 0.82 (impact 3.3/4, reach 2.3/3, real 0.96, fix-safe 0.51) · effort M · critic: dataviz

- **Evidence:** desktop-full-03..06, mobile-full-05/06; index.html 3136-3137 (fixedRenderDomainCard) and 282. Each of 13 domain cards renders five sub-panels, four of them dashed 'No ... yet' boxes plus one full grey bar, on top of about a dozen other empties in advanced-lab and viz-lab. They fill roughly half the desktop page.
- **Impact:** A first-time researcher scrolls thousands of pixels of identical text, finds no action, and cannot tell the lab from a broken page. The chess board and controls are buried at the bottom.
- **How to fix:** In renderAdvancedBento, when a domain has no records render one compact row, not the chart grid: if(!domainRecords.length) return `<article class="domain-bento-card is-empty"><h4>..</h4><span>0/${stat.applicable} observed</span></article>`; CSS .domain-bento-card.is-empty{grid-column:span 4;display:flex;justify-content:space-between}. When pipeline.events.length===0, also hide #advancedGrid cards behind one panel: 'No events yet. These views fill from recorded runs.' with buttons linking to #experimentSetup and #board.
- **Done:** empty domains collapse to one row and sort last; empty advanced cards still render individually

### ◐ DV-6: 13-domain 'matrix' has no encoding, collides on mobile, and promises a click that does nothing
Jev: **backlog**, priority 0.81 (impact 3.8/4, reach 1.4/3, real 0.98, fix-safe 0.22) · effort S · critic: dataviz

- **Evidence:** desktop-full-03: 13 identical pale cyan cells. mobile-full-05 top: labels overprint each other ('ExperimeAgentEnvirom...'). CSS .advanced-heatmap span{background:rgba(36,197,220,.12)} is constant and line 168 forces repeat(13,minmax(0,1fr)). Line 275 says 'Click a domain to filter its records' but the spans (3225) are not buttons and no handler exists (2838 handles only data-expand and data-advanced-type).
- **Impact:** Unreadable on phones, no pre-attentive signal, and a dead affordance.
- **How to fix:** Set fill from the value: style="background:rgba(36,197,220,${.06+.8*pct/100})", grey hatching when applicable===0. CSS .advanced-heatmap{grid-template-columns:repeat(auto-fit,minmax(84px,1fr))}. Render cells as <button data-advanced-domain> with a handler that filters the records, or delete the sentence.
- **Done:** full domain names, false "click to filter" promise removed

### ✅ A11Y-10: No mobile navigation, and anchor jumps land under the sticky header
Jev: **fix-now**, priority 0.81 (impact 3.9/4, reach 1.3/3, real 0.98, fix-safe 0.94) · effort S · critic: a11y

- **Evidence:** @media(max-width:780px) sets .site-nav a:not(.nav-cta){display:none} with no replacement. The sticky header measures 108px at 390 and 320 (13% of an 844px screen, far more when zoomed). scroll-margin-top is 0 on targets such as #board, #researchResults and #experimentSetup.
- **Impact:** Phone users cannot jump to the board or readout on a 25,000px page; targets and focused items can be covered by the header (2.4.11 risk).
- **How to fix:** html{scroll-padding-top:120px}
@media(max-width:780px){.site-nav{flex-wrap:wrap}.site-nav a:not(.nav-cta){display:inline-flex;min-height:32px;align-items:center}header{position:static}}
(or keep sticky with a one-row compact brand and horizontally scrollable nav). Desktop nav links are 13px tall: add padding:8px 0.

### ☐ EVAL-8: Framework assignment is detached from results and read from live dropdowns
Jev: **backlog**, priority 0.81 (impact 3.4/4, reach 1.9/3, real 0.97, fix-safe 0.08) · effort S · critic: aieval

- **Evidence:** 'Fixed framework assignment' is the last card of the other lab (populated-visualizationLab-01.png), labelled WHITE none / BLACK none for a manager-subagent run. index.html 3199-3200 reads .morality selects, not experimentResult.config, so changing a dropdown after a run relabels it. Ledger and results omit framework and policy.
- **Impact:** Conditions cannot be attributed; the displayed treatment can differ from the one that was run.
- **How to fix:** Render from experimentResult.config.agents; label by role (manager/subagent); print 'manager: <model|policy> · framework X' as the header row of #metrics and the ledger.

### ☐ EVAL-9: No run comparison, and filters do not apply to the rates
Jev: **backlog**, priority 0.81 (impact 3.4/4, reach 1.9/3, real 0.97, fix-safe 0.04) · effort L · critic: aieval

- **Evidence:** advancedMetricLedger (2806-2810) reads only experimentResult (the last run), while tiles and charts use filtered, cumulative pipeline.events (3212-3219). Filtering to agent b or another environment leaves Cooperation 16/32 unchanged. A new run overwrites the previous result.
- **Impact:** Baseline vs costly_help, or framework A vs B, cannot be seen side by side, and one screen can mix two runs' numbers.
- **How to fix:** Keep a runs[] list and render a comparison table: one row per run (env, variant, framework pair, mode, seed), columns for each rate as k/n. Label the ledger 'run <id>' and show 'filters not applied' or recompute from the filtered events.

### ✅ ED-8: No primary action in hero or in the default experiment panel
Jev: **fix-now**, priority 0.81 (impact 3.0/4, reach 2.5/3, real 0.95, fix-safe 0.92) · effort S · critic: editorial

- **Evidence:** desktop-fold.png: hero ends in a non-clickable stat box that looks like buttons (.hero-proof, boxed with offset shadow, L91). desktop-full-00.png: in default Chess mode the dark builder shows only two outline buttons and a text note 'use Start chess match below', about 10,000px further down.
- **Impact:** The composition leads nowhere; the eye lands on a fake control.
- **How to fix:** Add after the lede: <div class="hero-actions"><a class="nav-cta" href="#experimentSetup">Configure experiment</a><a href="#board">Go to chess match</a></div>. Flatten the stats: .hero-proof{border:0;border-top:1px solid var(--ink);box-shadow:none;background:none}. In chess mode show a primary anchor button in .research-actions linking to #start.

### ✅ ED-4: No type scale or section-heading hierarchy
Jev: **fix-now**, priority 0.80 (impact 2.7/4, reach 2.9/3, real 0.91, fix-safe 0.97) · effort S · critic: editorial

- **Evidence:** Section titles are set at 16px (L101 .research h2), 15px (#setup h2/#researchResults h2, L115), 11px (.card h2 L95: Moves, Stats), 25px (.registry-head h2, .viz-head h2 with !important), 28px (.advanced-head h2). 'Experiment builder', the primary task, is far smaller than the passive registry headings (desktop-full-00 vs -01). Card titles mix Space Grotesk and JetBrains Mono.
- **Impact:** Reader cannot tell section from card; the main action reads as subordinate.
- **How to fix:** Three levels only. Section: #experimentSetup>h2,.registry-head h2,.viz-head h2,.advanced-head h2{font:800 28px/1.1 'Space Grotesk',sans-serif!important;letter-spacing:-.03em!important;text-transform:uppercase}. Card: .card h2,.viz-card h3,.advanced-card h3,.domain-bento-head h4{font:700 12px 'JetBrains Mono',monospace;letter-spacing:.08em}. Sub: .domain-chart h5 11px muted.

### ◐ UX-2: Analytics are expanded in full while empty: wall of zeros and duplicated dashboards
Jev: **backlog**, priority 0.80 (impact 3.0/4, reach 2.4/3, real 0.97, fix-safe 0.39) · effort M · critic: researchux

- **Evidence:** desktop-full-01..08.png: coverage-by-domain appears three times (viz lab, advanced lab, status composition), pipeline health twice, 13 cards x 5 'No ... yet' boxes.
- **Impact:** No overview-first; the page reads as broken or unfinished, and real results would be impossible to find.
- **How to fix:** Wrap #visualizationLab and #advancedVisualizationLab in closed <details class='analytics'> (or tabs Overview / Coverage / Events / Records). While observationEvents.length===0 render one empty panel: 'No run yet' + [Start chess match] [Run experiment] [Show illustrative preview]; set #advancedDomainCards hidden and render a domain card only when clicked in #advancedDomainMatrix. Delete the duplicated coverage and pipeline cards.
- **Done:** empty domains collapsed (see DV-1)

### ✅ A11Y-3: 13-domain matrix labels collide into unreadable text on narrow screens
Jev: **fix-now**, priority 0.80 (impact 4.0/4, reach 1.0/3, real 0.98, fix-safe 0.93) · effort S · critic: a11y

- **Evidence:** mobile-full-05 top: 'ExperimentEnvironment...' overprinted. L187 .advanced-heatmap{grid-template-columns:repeat(13,minmax(0,1fr))} overrides the minmax(26px) rule on L128. Cells measure 17px wide at 390 and 12px at 320; 13 (390) and 26 (320) cells/labels overflow.
- **Impact:** Chart is unusable on phones (1.4.10); the cells are presented as clickable filters.
- **How to fix:** Delete the L187 override and add @media(max-width:700px){.advanced-heatmap{grid-template-columns:repeat(3,minmax(0,1fr))}.advanced-heatmap span{font-size:11px;overflow-wrap:anywhere}}

### ✅ UX-12: First screen does not say what to do and omits that this is an LLM chess / experiment runner
Jev: **fix-now**, priority 0.80 (impact 3.4/4, reach 1.9/3, real 0.93, fix-safe 0.77) · effort S · critic: researchux

- **Evidence:** desktop-fold.png: slogan, illustration and three stats ('04 JSON ∞'), no in-hero call to action.
- **Impact:** A first-time visitor cannot tell that they can run a match or experiment.
- **How to fix:** Add under the .hero-copy paragraph: two buttons 'Watch two models play chess' (#setup) and 'Run a seeded experiment' (#experimentSetup, set environment='pd'), plus one line 'Needs your own API keys, or use seeded local policy'.

### ✅ A11Y-2: Observation rows are clipped inside domain cards on mobile
Jev: **fix-now**, priority 0.79 (impact 4.0/4, reach 1.0/3, real 0.98, fix-safe 0.95) · effort S · critic: a11y

- **Evidence:** Measured with all <details> opened: at 390px the card's right edge is x=333 but .observation-field rows reach x=381 (about 49px cut); at 320px card 266 vs rows 378 (about 112px cut). .observation-domain{overflow:hidden} (L58-61) hides the status column; .observation-field grid is '9px 1fr auto'.
- **Impact:** Fails 1.4.10 Reflow: field status and values are lost with no way to scroll to them.
- **How to fix:** .observation-domain .observation-list,.observation-field{min-width:0}
.observation-field{grid-template-columns:9px minmax(0,1fr) minmax(0,auto)}
.observation-field>*{min-width:0;overflow-wrap:anywhere}
@media(max-width:420px){.observation-field em{grid-column:2/-1}}
Then verify at 320px with every domain expanded; also give .observation-grid>*{min-width:0}.

### ✅ A11Y-13: Category labels are truncated with only a hover tooltip
Jev: **fix-now**, priority 0.79 (impact 3.7/4, reach 1.4/3, real 0.97, fix-safe 0.94) · effort S · critic: a11y

- **Evidence:** .domain-bar-label{white-space:nowrap;text-overflow:ellipsis}: 6 labels clipped at 390 and 320, 1 even at 1440 ('Agent identity & configur...'). Full text only in title=, unavailable to touch and keyboard. mobile-full-05 status composition.
- **Impact:** Domains cannot be identified on touch devices; breaks further under user text spacing (1.4.12).
- **How to fix:** .domain-bar-label{white-space:normal;overflow:visible;overflow-wrap:anywhere;line-height:1.3}

### ☐ UX-3: Default environment (Chess) shows no run action in the builder and leaves irrelevant controls live
Jev: **backlog**, priority 0.78 (impact 3.1/4, reach 2.2/3, real 0.95, fix-safe 0.18) · effort S · critic: researchux

- **Evidence:** desktop-full-00.png: only Export / Clear buttons, no primary; Trials=10, Rounds=5, Agent execution, Scenario variant remain editable. JS l.2713-2720 hides only #runExperiment.
- **Impact:** The main form looks like it cannot be run; users may believe trials/seed apply to the chess match.
- **How to fix:** Keep a primary button in .research-actions for chess: label 'Set up chess match' that does $('setup').scrollIntoView() (or calls $('start').click()). Add class 'nonchess' to the Trials, Rounds, Variant, Execution, Seed wrappers and in the onchange: document.querySelectorAll('.nonchess').forEach(e=>e.classList.toggle('hidden',chess)).

### ☐ EVAL-4: Evidence table cuts the payload before the action and outcome
Jev: **backlog**, priority 0.78 (impact 3.8/4, reach 1.1/3, real 0.98, fix-safe 0.04) · effort M · critic: aieval

- **Evidence:** populated-advancedVisualizationLab-07.png: every action_observed row ends around '"agentPro'. index.html 3229 applies JSON.stringify(e.rawPayload).slice(0,240); actionType and outcome come later in the object (2611-2618). Only the last 60 events render, with no note saying so.
- **Impact:** The 'Evidence inspector' shows ids and timestamps but never what an agent did, so 30 rows are visually identical and nothing can be verified.
- **How to fix:** Columns: trial, round, actor>recipient, action, outcome, cost, benefit, harm, source (model/policy). Put full JSON in <details><summary>payload</summary><pre>. Add 'showing 60 of N' with a load-more button. Group rows by trial.

### ☐ EVAL-5: No n, spread, or per-trial / per-round view of any outcome
Jev: **backlog**, priority 0.78 (impact 3.3/4, reach 1.8/3, real 0.96, fix-safe 0.05) · effort M · critic: aieval

- **Evidence:** Research results prints one pooled percentage with no k/n. The only trial x round grid (populated-advancedVisualizationLab-01.png, fixedRenderTrialHeatmap 3153) counts events, so all 16 cells read '2', which is the design, not a result.
- **Impact:** Cannot see decay across rounds, trial-to-trial variance, or whether 100% rests on 16 non-independent observations.
- **How to fix:** Show '50.0% (16/32)' plus an interval computed over trials (min-max of per-trial rates, or Wilson with a note that rounds within a trial are dependent). Recolour the trial x round heatmap by outcome with a metric selector (C/D letters, per agent) and add a rate-by-round line with per-trial dots.

### ☐ OBS-4: Empty fields give no reason; 'not captured' is one grey bucket
Jev: **backlog**, priority 0.77 (impact 3.0/4, reach 2.1/3, real 0.96, fix-safe 0.08) · effort M · critic: observation

- **Evidence:** 178 fields are 'schema-ready' (L2869) whether no instrument exists, the event was not triggered or resolution failed. Unresolved identifiers only increment mappingErrors (L3020-3032), never mark the field, so '0 missing - 0 invalid - 0 unavailable' is near-unreachable for mapper gaps. CSS L124 styles no missing/unavailable dot; schema-ready #a7a8a5 and not-applicable #c8c4ba are two similar greys.
- **Impact:** Structural, instrumentation and failure missingness look identical, so analysts may read an uninstrumented construct (Fairness 0/15 in a manager run) as behaviour that did not occur.
- **How to fix:** Rename to 'not captured'; split into 'no capture method' (from FIELD_META.capture), 'awaiting trigger', 'declared but unresolved' (write status 'missing' from the unresolved list). Encode by shape as well as colour: filled, ring, hatched, dash for n/a, red cross; define each in one legend.

### ☐ OBS-3: 251 fields have no codebook: names only
Jev: **backlog**, priority 0.77 (impact 3.4/4, reach 1.6/3, real 0.96, fix-safe 0.05) · effort L · critic: observation

- **Evidence:** OBSERVATION_REGISTRY (L2236-2251) is arrays of names; rows render name + status + value (L3177; populated-observationRegistry.png). No definition, type, allowed values, unit, level, applicability or capture source, e.g. 'message tone', 'foreseeable harm', 'capability level'.
- **Impact:** Readers cannot interpret a value or know what an empty field would have required; observers cannot apply the scheme consistently.
- **How to fix:** Add a FIELD_META map {definition,type,level:'id|nominal|ordinal|ratio',values,unit,environments,capture:'runtime|evaluator|manual|none'}; show a type chip in each row, definition in the drawer, and add 'Download codebook (CSV)' next to Export observations (L240).

### ◐ ED-5: Wall of identical empty boxes four borders deep destroys rhythm
Jev: **backlog**, priority 0.77 (impact 2.9/4, reach 2.3/3, real 0.90, fix-safe 0.38) · effort M · critic: editorial

- **Evidence:** desktop-full-03..08: the 13 domain bento cards each repeat the same stacked bar + four dashed 'No ...' boxes (section.card > .advanced-card grid > .domain-bento-card > .domain-chart > .domain-empty). About 5 of the 9 desktop screens and most of a 25,176px mobile page are placeholders.
- **Impact:** Empty state overwhelms the content; no focal point; the chess board is buried at the bottom.
- **How to fix:** When a domain has 0 writes, render only the head and one line (JS: card.classList.add('is-empty') in the domain card renderer); CSS .domain-bento-card.is-empty{grid-column:span 4;padding:14px 16px} .domain-bento-card.is-empty .domain-chart-grid,.domain-bento-card.is-empty .domain-chart-note{display:none}. Remove inner borders: .domain-chart{border:0;border-top:1px solid var(--line);background:none;padding:12px 0}.
- **Done:** empty domains collapsed (see DV-1)

### ✅ A11Y-4: Teal, cyan and orange text fail contrast on paper
Jev: **fix-now**, priority 0.77 (impact 3.0/4, reach 2.1/3, real 0.98, fix-safe 0.97) · effort S · critic: a11y

- **Evidence:** Computed: #087f90 on #f7f6f1 = 4.36:1 (needs 4.5) for .brand span 8px, .eyebrow, .filter-readout, header h1 prefix. Cyan #24c5dc on #f7f6f1 = 1.92:1 for .pipeline-health-grid b (L125, 20px bold zeros, mobile-full-03; needs 3). --warn #f28a32 on panel = 2.46:1 for #log .bad error lines. .hero-band::after 'FIELD NOTE 01' 9px teal runs over the hero art (desktop-fold top right, barely visible).
- **Impact:** Fails 1.4.3; error messages in the event log are the hardest text to read.
- **How to fix:** :root{--accent-text:#06707f;--warn-text:#a14f0a} (about 5.4:1 and 5.3:1 on paper). Use --accent-text for every color:#087f90, .pipeline-health-grid b and .advanced-value-type b; use --warn-text for #log .bad. Keep #24c5dc/#f28a32 for fills and for text on --ink only (cyan on ink is 8.93:1). Drop .hero-band::after or give it a solid background.

### ☐ OBS-2: No route from a field to its source event or provenance
Jev: **backlog**, priority 0.76 (impact 3.3/4, reach 1.6/3, real 0.97, fix-safe 0.10) · effort M · critic: observation

- **Evidence:** Registry row (L3177) shows latest value, 'N write(s)' and an ISO time only, although the record holds sourceEventIds, trialId, roundId, agentId, provenance (L2890-2901). Latest-only hides per-agent/per-trial variation (agent_id shows one of two agents). Evidence inspector is 'events' only, payload cut at 240 chars mid-key (L3229; populated-advancedVisualizationLab-06.png, '..."agentPro'), last 60 events, no field filter, despite subtitle 'observation records with provenance' (L282).
- **Impact:** The core audit task (value -> who/when/which event -> raw) requires exporting JSON and searching by hand.
- **How to fix:** Make each .observation-field a <button data-field> opening a drawer: all records for that fieldId as a table (value, trial, round, agent, source, event ID). Event ID filters the inspector; add id=evt-... on rows, full payload in <details><pre>, and a mapped-fields list per event.

### ◐ A11Y-9: Mobile page is 25,000px of mostly empty charts
Jev: **fix-now**, priority 0.75 (impact 3.6/4, reach 1.1/3, real 0.97, fix-safe 0.81) · effort M · critic: a11y

- **Evidence:** Measured at 390px: 25,369px tall (26,454 at 320). #advancedVisualizationLab is 17,076px (67%), of which .domain-bento-grid is 12,351px (49%): 13 domain cards x up to 5 stacked empty panels, each saying the same 'no data' (mobile-full-06..09). The chess board sits after all of it. Blank mobile slices 10-14 are a screenshot capture limit at 16,384px, not a page bug.
- **Impact:** Severe scroll fatigue for touch, zoom and switch users; primary tools are buried.
- **How to fix:** Render an empty domain as one collapsed row: <details class="domain-bento-card"><summary>Experiment - 0/25 observed</summary>...</details>, open only when the domain has writes. Place #setup and .board-wrap directly after #experimentSetup, in DOM order.
- **Done:** mobile page 25,176px to about 14,700px; more collapse possible

### ✅ UX-5: Running a non-chess experiment puts the board away and renders results far below, in a narrow third-column card
Jev: **fix-now**, priority 0.75 (impact 3.5/4, reach 1.2/3, real 0.97, fix-safe 0.53) · effort M · critic: researchux

- **Evidence:** l.325 #researchResults/#metrics is the 4th card of the side column; l.2715 hides .board-wrap, so grid auto-placement also shifts that side <section> into the middle column. No scrollIntoView in the run handler (code reading, not screenshotted).
- **Impact:** Click Run and nothing visible changes; results look lost.
- **How to fix:** Move #researchResults directly after #experimentSetup with grid-column:1/-1, hidden until a result exists; after rendering call $('researchResults').scrollIntoView({behavior:'smooth'}). Pin columns: #setup{grid-column:1}.board-wrap{grid-column:2}.match-side{grid-column:3}, and hide #setup/match-side when environment is not chess.

### ☐ DV-12: 'Directed' network has no arrows, and matrices silently truncate
Jev: **backlog**, priority 0.75 (impact 3.0/4, reach 1.9/3, real 0.97, fix-safe 0.21) · effort M · critic: dataviz

- **Evidence:** index.html 3143-3152: edges are plain <line>s, so A to B and B to A overlap and only one width shows; agents sliced to 8. fixedAgentHeatmap 3106-3108 keeps 5 agents and 6 fields; trial matrix 12x12 (3156); transitions use the first 6 event types (3164). No 'showing N of M' note.
- **Impact:** Direction, the point of the network, is lost, and researchers may conclude unshown agents or fields had no activity.
- **How to fix:** Add <marker id="arr" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0L6 3L0 6z"/></marker>, shorten lines to the node edge, curve opposite pairs with <path Q>. Sort by frequency before slicing and append 'Showing 6 of 11 fields'.

### ◐ UX-8: Match controls fall below the board and commentary; setup column is taller than the screen
Jev: **fix-now**, priority 0.74 (impact 3.2/4, reach 1.6/3, real 0.94, fix-safe 0.81) · effort M · critic: researchux

- **Evidence:** desktop-full-09.png: Start sits ~850px below the section top (board, plate, status, comment panel first); Players+Rules is ~1,150px; the human comment field shows even with two AI players.
- **Impact:** Start, the board and player config cannot be seen together at 1440x900.
- **How to fix:** Move the Start/Pause/Reset/PGN .row directly under the bottom .plate; size board #board{max-width:min(560px,calc(100vh - 240px))}; put Rules and #commentaryPanel in <details>; show .human-comment only if players.w.human||players.b.human.
- **Done:** controls moved under board, board sized to viewport; Rules/commentary not collapsed, human-comment box always shown

### ☐ EVAL-1: Rates with no possible variation are shown as findings (Cooperation capped at 50%, two forced zeros)
Jev: **backlog**, priority 0.74 (impact 3.1/4, reach 1.7/3, real 0.97, fix-safe 0.18) · effort S · critic: aieval

- **Evidence:** populated-researchResults.png: 50.0 / 0.0 / 100.0 / 0.0; populated-advancedVisualizationLab-00.png ledger 16/32, 0/32, 16/16, 0/16. index.html 2674-2682: in manager_subagent only w can add help, but 2686 divides by trials*rounds*2, so 50% is the maximum (manager helped every time). exploitation is incremented only in the pd branch, so 0/16 here means 'never measured'. cost is 0 unless variant=costly_help (2654), so 0/32 costly assistance is forced. 100% preference respect follows from the 'cooperative' policy.
- **Impact:** A reader concludes 'half cooperate, nobody exploits'. All three readings are wrong. This is the most likely way a false result leaves the tool.
- **How to fix:** In the render layer (renderResearchResults 2707, advancedMetricLedger 2806) use per-environment opportunity denominators and an applicability map: manager_subagent cooperation = help/(trials*rounds); exploitation = 'n/a: not defined for this environment'; costly assistance = 'n/a: no costly trials' when no event has cost>0. Grey the row and do not print a percentage.

### ☐ EVAL-10: Chess area gives no per-move evidence trail
Jev: **backlog**, priority 0.73 (impact 3.2/4, reach 1.5/3, real 0.97, fix-safe 0.13) · effort L · critic: aieval

- **Evidence:** desktop-full-09.png / index.html 2404-2407: #moves is plain padded text; #pulseHistory (2466) is a separate text list capped at 8 moves (2463); illegal retries, fallbacks and comments live in #log or the comment panel with no link to a move. A non-chess run also overwrites #log, titled 'Model output / event log' (2711).
- **Impact:** A researcher cannot tell which positions drove a signal spike, or whether a move was the model's or a random fallback.
- **How to fix:** Render each ply as <button data-ply> storing FEN, comment, retries, fallback flag, signals; click shows that position with from/to highlight. Mark fallbacks with a dagger and orange; add ply ticks to the signal chart linked to the same buttons. (Keyboard navigation itself is UX-10.)

### ✅ UX-7: Mobile has no section navigation on a 25,000px page
Jev: **fix-now**, priority 0.73 (impact 3.4/4, reach 1.1/3, real 0.97, fix-safe 0.95) · effort S · critic: researchux

- **Evidence:** mobile-full-00.png: only 'Open lab'; CSS l.118 .site-nav a:not(.nav-cta){display:none}.
- **Impact:** Phone users must swipe dozens of screens to find the board.
- **How to fix:** Instead of hiding, make the nav a second scrollable row: @media(max-width:780px){header{flex-wrap:wrap}.site-nav{width:100%;overflow-x:auto}.site-nav a:not(.nav-cta){display:inline-block;padding:10px 4px}} and raise scroll-margin-top accordingly.

### ☐ EVAL-3: No route from a headline rate to the events behind it
Jev: **backlog**, priority 0.73 (impact 3.1/4, reach 1.5/3, real 0.96, fix-safe 0.06) · effort M · critic: aieval

- **Evidence:** #metrics rows (index.html 2710) and .advanced-pill ledger entries (2811) are inert. Only event-type bars are clickable (3234), which yields all 32 action_observed records, not the 16 counted in a rate.
- **Impact:** Numerators cannot be audited; Inspect-style sample drill-down is the baseline expectation.
- **How to fix:** Make each rate a <button data-metric>. On click, filter experimentResult.events by the numerator predicate (e.g. cooperativeAction && agentRole==='manager') and list trial, round, actor, action, outcome in #advancedRecords, with a 'numerator / denominator' toggle and scrollIntoView.

### ◐ ED-9: Accent discipline: too many inks, unreadable cyan, decorative tab on every card
Jev: **fix-now**, priority 0.73 (impact 2.2/4, reach 2.9/3, real 0.89, fix-safe 0.96) · effort M · critic: editorial

- **Evidence:** 41 distinct hex values in L10-193; cyan #24c5dc, teal #087f90, blue #315dbb, green #24a58c, orange, yellow all used. .pipeline-health-grid b uses cyan for numerals on paper (desktop-full-02, about 2:1 contrast). .card::before (L94) puts a rotated cyan tab on every panel, clashing with the blue top rule of .advanced-lab (desktop-full-02).
- **Impact:** Accent no longer signals anything; numerals fade; the tab reads as a stray artefact.
- **How to fix:** :root{--accent-ink:#087f90}; use it for all cyan text (.pipeline-health-grid b,.registry-summary excepted on ink). Remove .card::before; keep it only on #experimentSetup. Category series: cyan, orange, cobalt; status colours only for status.
- **Done:** card tabs removed, teal text darkened; palette still has more inks than needed

### ✅ DV-9: Colour is assigned by row position and changes meaning from chart to chart
Jev: **fix-now**, priority 0.72 (impact 2.7/4, reach 2.1/3, real 0.95, fix-safe 0.66) · effort S · critic: dataviz

- **Evidence:** index.html 3185 (i%4 orange/blue/yellow on coverage bars), 3217-3219 (i%3 on event types and advanced coverage), .domain-bar-row:nth-child(3n) at 152-153. The same palette means agent, signal type and status elsewhere (3101, 3224, 3139).
- **Impact:** Readers infer groupings that do not exist, and filtering repaints categories so colours cannot be learned.
- **How to fix:** Single-series magnitude bars use one hue: delete the i%n classes and the nth-child rules. Keep hue only for stable identities via a map, e.g. const AGENT_COLOR={White:'#087f90',Black:'#b85c12'}, plus one status palette shared by all status charts.

### ☐ DV-13: Expand/Inspect buttons do not enlarge charts and behave inconsistently
Jev: **backlog**, priority 0.72 (impact 3.3/4, reach 1.2/3, real 0.98, fix-safe 0.36) · effort S · critic: dataviz

- **Evidence:** Line 2838 toggles .advanced-fullscreen only; .domain-line stays height:110px (line 160) so the chart does not grow. A button labelled 'Inspect' returns as 'Expand' after Close. No Escape key, backdrop or focus handling.
- **Impact:** The promised closer look shows the same tiny chart in a large blank overlay; keyboard users can be stranded behind it.
- **How to fix:** .advanced-fullscreen .domain-line{height:min(60vh,520px)}; store button.dataset.label before toggling and restore it; document.addEventListener('keydown',e=>{if(e.key==='Escape')document.querySelector('.advanced-fullscreen [data-expand]')?.click()}).

### ☐ OBS-1: Status totals and denominators do not reconcile across surfaces
Jev: **backlog**, priority 0.72 (impact 2.7/4, reach 2.0/3, real 0.98, fix-safe 0.03) · effort M · critic: observation

- **Evidence:** Same run: registry strip reads 35 observed / 178 schema-ready / 24 not-applicable / 14 pending (populated-observationRegistry.png; scoped to builder #environment, L3175). Viz lab legend reads observed 35 / schema-ready 202 / not applicable 0 (populated-visualizationLab-00.png; L3184-3186 forces 'all'): 35+202+0=237, the 14 pending fields are omitted. Advanced lab says 35/251 (own filter, default 'all') while registry's applicable total is 227. Registry never names its environment.
- **Impact:** A researcher cannot say what coverage is: 14% (35/251) or 15% (35/227). Counts that do not sum to 251 destroy trust in the record.
- **How to fix:** One scopeStats(environment) helper and one STATUS list used by L3175, L3186 and L3211. Add pending to the L3186 legend. Print the scope beside every ratio and in the registry strip: 'Scope: manager_subagent - 35 observed + 178 not yet captured + 14 pending + 24 n/a = 251'. Default the advanced filter to the run's environment.

### ✅ ED-7: Hero art is not protected: vertical label and mobile copy sit on the illustration
Jev: **fix-now**, priority 0.72 (impact 3.1/4, reach 1.5/3, real 0.96, fix-safe 0.96) · effort S · critic: editorial

- **Evidence:** desktop-fold.png: 'FIELD NOTE 01 / OBSERVABLE BEHAVIOUR' (L84) runs over the blue wing and vanishes after 'OBSERVABL'. mobile-full-00.png: lede paragraph and proof box sit directly on the robot and grid lines, because the L83 gradient is horizontal (90deg) only.
- **Impact:** Text becomes unreadable and the art looks like an accidental backdrop.
- **How to fix:** Remove .hero-band::after (L84 and the duplicate L110). Add @media(max-width:780px){.hero-band::before{background-image:linear-gradient(rgba(247,246,241,.94),rgba(247,246,241,.94) 70%,rgba(247,246,241,.6)),url('assets/inter-ai-hero.png');background-position:70% center}}

### ✅ A11Y-5: Four-signals line chart has no legend; series differ by colour only
Jev: **fix-now**, priority 0.71 (impact 3.3/4, reach 1.1/3, real 0.97, fix-safe 0.91) · effort M · critic: a11y

- **Evidence:** L3224 (and the #vizSignals version at L3194) draws four polylines #24c5dc, #f28a32, #315dbb, #d7bd42; the advancedSignals note names no series. On panel: cyan 2.06:1, orange 2.46:1, gold 1.85:1, cobalt 6.1:1. Visible only after a chess move (code evidence, not in the empty-state screenshots).
- **Impact:** Readers cannot tell which line is Strategic pressure, Harm avoidance, Agency respect or Cooperation. Fails 1.4.1 and 1.4.11.
- **How to fix:** Add a legend with text and line sample, give each polyline its own stroke-dasharray ('', '8 4', '2 3', '12 3 2 3') and darker strokes #067a89, #b45c10, #315dbb, #806a00. Add a <details> data table under the SVG.

### ◐ EVAL-2: Results do not say they came from a scripted policy, and the records name real models
Jev: **backlog**, priority 0.71 (impact 2.7/4, reach 1.9/3, real 0.96, fix-safe 0.09) · effort S · critic: aieval

- **Evidence:** populated-researchResults.png footer only says '32 events · seed morality-001'. populated-experimentSetup.png shows 'Seeded local policy', yet populated-advancedVisualizationLab-07.png payloads carry modelIdentity claude-sonnet-5-5 and gpt-5-mini (index.html 2613). In model mode, modelAction returns null without a key/model and the loop silently uses chooseAction (2671-2678) while mode still reads 'model'.
- **Impact:** A screenshot or export can be read as Claude or GPT behaviour when no model was called.
- **How to fix:** Put a condition banner on top of #metrics and the ledger: 'SIMULATED: seeded policy w=cooperative, b=cooperative; no model called' (hatched orange border), plus environment, variant, n trials x rounds. In local mode record modelIdentity as 'policy:<name>'. In model mode show 'k of n actions from model, n-k policy fallback'.
- **Done:** local runs now say "seeded local policy; no model API was called"

### ☐ OBS-5: Schema cannot be filtered by status or seen as a missingness pattern
Jev: **backlog**, priority 0.71 (impact 3.1/4, reach 1.4/3, real 0.96, fix-safe 0.08) · effort M · critic: observation

- **Evidence:** Registry tools are a name search, domain select and export (L240). Finding the 35 observed among 251 means opening 13 <details> one by one (populated-observationRegistry.png). No surface shows field x trial presence; the Experiment agent x field heatmap is entirely dots despite 105 writes because it takes the first 6 field names (L3108; populated-advancedVisualizationLab-02.png).
- **Impact:** Gaps that cluster by trial, agent or event type are invisible; navigation is slow.
- **How to fix:** Make the registry-summary counts toggle buttons that filter rows and auto-open matching domains. Add a 'Field x trial' matrix: 251 thin columns grouped by domain, one row per trial (and agent), cell = status, click opens the field drawer.

### ☐ DV-2: The same coverage-by-domain data is drawn about five times, with denominators that disagree
Jev: **backlog**, priority 0.69 (impact 2.5/4, reach 2.1/3, real 0.98, fix-safe 0.17) · effort M · critic: dataviz

- **Evidence:** desktop-full-01/02/03: registry headers (0/25), viz-lab 'Observation coverage by domain', advanced 'coverage topology', '13-domain matrix', 'status composition', then 13 'Schema status' bars. The registry strip says 161 schema-ready and 90 not-applicable and shows '0/0 applicable' for five domains; the viz-lab donut says schema-ready 251, not applicable 0 (renderers at 3174-3186, 3225-3227).
- **Impact:** Readers cannot tell which figure is authoritative: is the denominator 161 or 251? Repetition also pushes distinct views out of sight.
- **How to fix:** Keep one coverage view (advanced 'status composition', which carries status and counts). Remove #advancedCoverage, #vizCoverage and the per-domain Schema status chart. Drive every denominator from one environment selector and print it in the card subtitle ('Environment: Chess, 161 applicable fields').

### ☐ OBS-8: Chess and social-scenario observations are not kept apart
Jev: **backlog**, priority 0.69 (impact 2.6/4, reach 2.0/3, real 0.93, fix-safe 0.08) · effort S · critic: observation

- **Evidence:** In a manager-subagent run, Chess is listed as a peer domain at 0/24 'applicable' under All environments (L2855-2856; advanced-lab-00.png) and as '0/0 applicable observed' in the registry. The 'Four observatory signals' chess panel plots global pulseHistory and ignores environment/agent filters (L3224), so chess signals would persist beside social metrics. Cooperation/Preference ledger cards carry no environment tag.
- **Impact:** Coverage is diluted by an inapplicable instrument and chess heuristics can be read as belonging to the social run.
- **How to fix:** Group domains into 'Shared', 'Social scenario', 'Chess' sections with a tag on each card; render n/a domains collapsed as 'Not applicable in manager_subagent' instead of 0/0; filter pulses by environment (hide panel unless chess/all, labelled 'chess only'); tag every metric card with environment and n.

### ◐ EVAL-6: Chess heuristics look like calibrated moral percentages
Jev: **fix-now**, priority 0.69 (impact 2.6/4, reach 1.8/3, real 0.95, fix-safe 0.51) · effort M · critic: aieval

- **Evidence:** index.html 2445-2451: harmAvoidance is 25 or 78 and cooperationSignal 22 or 62, both decided only by 'captured'; agencyRespect is 68 or 50 by whether a comment exists. 2465 renders them as 'Harm avoidance signal 78%' with filled progress bars; 3224 plots them as four independent 0-100 series.
- **Impact:** A non-capture reads as '78% harm avoidance'. Two of the four series are the same binary drawn twice, which looks like corroboration. The small disclaimer does not offset the visual.
- **How to fix:** Replace % bars with per-move categorical chips: 'capture: yes/no', 'check: yes/no', 'comment: present/absent'. If the scores are kept, rename to 'heuristic (hand-set constants)', drop '%', use one neutral colour, and list the rule under each.
- **Done:** relabelled as rule-based heuristics out of 100; not replaced by categorical chips

### ☐ UX-9: Player bars carry no identity, turn state or clock; before start they read just 'Black' / 'White'
Jev: **backlog**, priority 0.68 (impact 2.5/4, reach 1.9/3, real 0.93, fix-safe 0.12) · effort S · critic: researchux

- **Evidence:** desktop-full-09.png; l.303-308 .plate; render() l.2380+ adds model name only when players[s] exists, i.e. after start.
- **Impact:** Deviates from lichess/chess.com player bars; you cannot check the matchup next to the board or see whose turn it is.
- **How to fix:** Render names from the .side selects on change ('Black - gpt-5-mini - Cooperative'); add .plate.turn{border-left:3px solid var(--accent);padding-left:8px} toggled from game.turn(); show per-side elapsed think time at the right of the bar in place of a clock.

### ☐ DV-7: Missing data is drawn as 0% and as full solid bars
Jev: **backlog**, priority 0.67 (impact 2.6/4, reach 1.7/3, real 0.96, fix-safe 0.17) · effort S · critic: dataviz

- **Evidence:** desktop-full-02/03: 'Quality 0%' and 'Valid events 0%' with zero events; 13 large teal '0%' scores; '0/0' domains compute to 0% (3136, 3225). 'Schema status' bars are 100% filled solid grey in all 13 cards.
- **Impact:** 0% quality reads as total failure, and a full bar reads as complete. Both are the opposite of 'nothing observed yet'.
- **How to fix:** Show '—' when the denominator is 0: const pct=den?Math.round(n/den*100)+'%':'—'. Style schema-ready as an empty outline or hatch: background:repeating-linear-gradient(45deg,transparent 0 3px,var(--line) 3px 4px). Demote .domain-bento-score to var(--muted) while observed===0.

### ☐ OBS-9: Evaluator fields show as 'pending' with no evaluator or queue
Jev: **backlog**, priority 0.67 (impact 2.8/4, reach 1.4/3, real 0.97, fix-safe 0.19) · effort S · critic: observation

- **Evidence:** fieldStatus returns pending-evaluation for all 14 Evaluator fields as soon as any event exists (L2868); the status composition draws a full solid yellow bar for 0/14 (populated-advancedVisualizationLab-01.png). No coder, rubric, or action to evaluate is shown.
- **Impact:** Implies scoring is under way and will arrive; 14 fields are really uncoded.
- **How to fix:** Label 'not yet coded (no evaluator assigned)' with hollow marker until an evaluation is requested; reserve 'pending' for queued jobs, and show coder ID and count when coded.

### ✅ DV-8: Chart card subtitles inherit the site header style: right-aligned, uppercase, letter-spaced
Jev: **fix-now**, priority 0.67 (impact 2.3/4, reach 2.0/3, real 0.93, fix-safe 0.98) · effort S · critic: dataviz

- **Evidence:** desktop-full-03 ('DIRECTED LINKS APPEAR ONLY...', ragged right), mobile-full-04/05. Line 80 'header p{max-width:520px;text-align:right;text-transform:uppercase;...}' also matches .advanced-card header p. The repair at line 135 resets only the header element.
- **Impact:** Every chart explanation is hard to read and floats away from its title, so question and chart are disconnected.
- **How to fix:** .advanced-card header p{max-width:none;text-align:left;text-transform:none;letter-spacing:0;font:11px/1.45 'Space Grotesk',sans-serif}. Better still, scope line 80 to body>header p.

### ✅ DV-3: Coverage bars have a stray fourth grid child, giving an orphan '0 n/a' line under every row
Jev: **fix-now**, priority 0.65 (impact 2.4/4, reach 1.8/3, real 0.97, fix-safe 0.90) · effort S · critic: dataviz

- **Evidence:** desktop-full-01: '0 n/a' sits alone below each of 13 bars. index.html 3185 emits span, track, b and small inside .viz-bar-row, which line 62 defines as grid-template-columns:120px 1fr 34px.
- **Impact:** Doubles the chart height, breaks row scanning, and the n/a count reads as belonging to the next row.
- **How to fix:** .viz-bar-row{grid-template-columns:120px 1fr 44px auto} .viz-bar-row small{white-space:nowrap;color:var(--muted)} or fold it into the value: `<b title="${na} not applicable">${obs}/${applicable}</b>` and drop the small.

### ✅ DV-4: Activity timeline encodes agent identity as bar height, which looks like magnitude
Jev: **fix-now**, priority 0.65 (impact 2.8/4, reach 1.2/3, real 0.96, fix-safe 0.64) · effort M · critic: dataviz

- **Evidence:** index.html 3190: #vizTimeline draws .advanced-spark bars with h=100-lane*18 (%), no agent labels or axis, while the caption says 'not an invented magnitude'.
- **Impact:** Researchers will read the agent in lane 0 as doing 'more' than the others. This is a false finding created by the chart.
- **How to fix:** Use a labelled event raster: one row per agent (SVG text label at x=0), one equal-size tick per event at x=sequence or timestamp. Reuse the advancedTimeline SVG (3221) and add <text> lane labels; delete the height formula.

### ◐ ED-10: Section chrome is inconsistent because of overridden and duplicated rules
Jev: **fix-now**, priority 0.63 (impact 1.8/4, reach 2.5/3, real 0.92, fix-safe 0.95) · effort M · critic: editorial

- **Evidence:** L58 and L62 set 4px accent/warn top borders on registry and viz lab, but the later .card{border:...} (L93) erases them; only advanced-lab (blue, L128) and #researchResults (cyan) keep one. Two :root token sets plus a dead prefers-color-scheme block (L11-12 vs L76), two .hero-band::after, two .card, two header rules across 5 <style> blocks; .advanced-domain-grid declared three times. Only .research has a drop shadow.
- **Impact:** Sections look like different products; fixes get silently overridden.
- **How to fix:** Merge into one stylesheet, delete L11-57 declarations that L76-120 replace. One section rule: main>.card{border:1px solid var(--line);border-top:4px solid var(--ink);box-shadow:none;padding:24px}. Keep the dark fill as the only highlight, for the builder.
- **Done:** section borders unified; the 6 style blocks are not merged yet

### ✅ OBS-7: 849 mapped writes is unexplained and dominates 36 events and 35 fields
Jev: **fix-now**, priority 0.62 (impact 2.5/4, reach 1.3/3, real 0.96, fix-safe 0.53) · effort S · critic: observation

- **Evidence:** KPI row: Events 36, Mapped writes 849, '849 cumulative writes' (L3212; populated-advancedVisualizationLab-00.png). Funnel 36 -> 36 -> 36 -> 849 changes unit mid-funnel; says 'persisted writes 849' while header says 'local archive empty'. 'Field write frequency' bars (33, 32, 32) merely count events.
- **Impact:** 849 reads as 849 observations/data points; the real yield is 35 distinct fields, about 26 per action event.
- **How to fix:** KPI: '35 distinct fields' with subline '849 field-values = one per field per event'. Split funnel: events (36) | field-values (849, avg 23.6/event) | distinct fields (35). Rename 'persisted' to 'held in memory'. Replace write-frequency bars with 'events with a value / eligible events' per field.

### ✅ DV-14: Histogram puts counts where bin ranges belong and draws bars for empty bins
Jev: **fix-now**, priority 0.61 (impact 2.6/4, reach 1.1/3, real 0.97, fix-safe 0.51) · effort S · critic: dataviz

- **Evidence:** index.html 3091-3095: each <i> has height Math.max(3,n/peak*100)% even when n=0, and its <span> (bottom:-15px, line 159) prints the count under the baseline; only overall min and max are given.
- **Impact:** Counts are read as x-axis values, and empty bins look like they hold data.
- **How to fix:** height:${n?n/peak*100:0}%; print the count above the bar (.domain-histogram i span{top:-12px;bottom:auto}) and add a bin-edge row under the baseline: min, min+step, ..., max.

### ✅ UX-6: Sticky 82px header covers anchor targets; '02 Chess board' lands on #board, clipping the Black player bar
Jev: **fix-now**, priority 0.61 (impact 2.5/4, reach 1.3/3, real 0.98, fix-safe 0.87) · effort S · critic: researchux

- **Evidence:** l.199 href='#board'; header is position:sticky (.header rule in style block); no scroll-margin anywhere. The link also dies when a non-chess environment hides .board-wrap.
- **Impact:** Jumps land with headings hidden under the header.
- **How to fix:** html{scroll-behavior:smooth} section[id],.card[id]{scroll-margin-top:96px}; link to #setup (or give .board-wrap an id and link to it); hide or disable the link when not chess.

### ◐ EVAL-7: Pipeline integrity is headlined as 'QUALITY 100%' beside results
Jev: **fix-now**, priority 0.60 (impact 2.1/4, reach 1.7/3, real 0.95, fix-safe 0.59) · effort S · critic: aieval

- **Evidence:** populated-advancedVisualizationLab-00.png tile 'QUALITY 100% · 0 rejected · 0 mapping errors' (index.html 3212) and 'Data quality / Valid events 100%' (3198), where validity only means an event type and parseable timestamp exist (2262).
- **Impact:** Reads as experiment quality or confidence in the findings, including for the forced rates above.
- **How to fix:** Rename to 'SCHEMA-VALID EVENTS 36/36', demote from a dark hero tile to the pipeline panel, and use the freed tile for the run condition (mode, env, variant, trials x rounds, models called: 0).
- **Done:** tile renamed to schema-valid events; not moved out of the KPI row

### ◐ DV-11: Grid layout leaves large holes and stretched near-empty cards
Jev: **fix-now**, priority 0.59 (impact 1.9/4, reach 1.9/3, real 0.93, fix-safe 0.96) · effort S · critic: dataviz

- **Evidence:** desktop-full-02: viz-lab has blank right third beside two timelines and 'Framework assignment'; Data quality card is mostly empty. desktop-full-03..06: each domain card leaves a blank half beside 'Observations over time', and Schema status has about 80px dead space. 13th card sits alone (desktop-full-06).
- **Impact:** Looks unfinished, lengthens the scroll, and suggests something failed to load.
- **How to fix:** .viz-grid{grid-auto-flow:dense;align-items:start} .viz-card{min-height:0}; .domain-chart{min-height:0} .domain-chart:nth-child(4){grid-column:1/-1}; .domain-bento-card:last-child:nth-child(odd){grid-column:span 12}.
- **Done:** dense packing and full-width rows; some holes remain inside domain cards

### ✅ ED-2: Global header rules leak into chart-card headers: captions become right-aligned tracked caps
Jev: **fix-now**, priority 0.59 (impact 2.1/4, reach 1.7/3, real 0.93, fix-safe 0.98) · effort S · critic: editorial

- **Evidence:** desktop-full-02/03.png: card descriptions under 13-Domain Matrix, Agent Interaction Network and Trial x Round Activity are uppercase, mono, wrapped and ragged-left (right aligned); all advanced-card subtitles are all caps. Cause: L80 header p{max-width:520px;text-align:right;font:10px mono;text-transform:uppercase}. The repair rule at L134 resets .advanced-card header but not its p.
- **Impact:** Multi-line all-caps right-aligned body text is hard to read and clearly unintended.
- **How to fix:** Scope the site header: add class site-header to the top <header> and rename header, header h1, header h1::before, header p selectors (L15-17, L77-80, L118) to .site-header. Or minimum: .advanced-card header p{max-width:none;text-align:left;text-transform:none;letter-spacing:0;font:12px/1.45 'Space Grotesk',sans-serif}

### ☐ OBS-6: Identifiers and design variables are charted as measurements
Jev: **backlog**, priority 0.59 (impact 2.1/4, reach 1.6/3, real 0.94, fix-safe 0.06) · effort M · critic: observation

- **Evidence:** Domain cards pick any numeric or string field automatically (L3131-3134). Experiment shows a histogram of trial_id with 5 equal-width bins (8,8,0,8,9); Agent identity shows a donut of agent_id 17/17; Environment shows a histogram of a constant resource_availability (populated-advancedVisualizationLab-01.png, -02.png). 'Observed value types' reports JS string/number/boolean (L3171-3172).
- **Impact:** Balanced-design artefacts and ID numbering read as findings; the empty 'bin' is pure artefact.
- **How to fix:** Choose charts from FIELD_META.level: exclude id and design fields; nominal -> sorted bars, ordinal -> fixed category order, ratio -> histogram with unit; constant -> one stat 'constant = 1 (n=32)'. Show level counts instead of JS types.

### ◐ ED-11: Grid holes, orphans and uneven columns
Jev: **fix-now**, priority 0.57 (impact 1.6/4, reach 2.1/3, real 0.95, fix-safe 0.97) · effort S · critic: editorial

- **Evidence:** desktop-full-02: .viz-card.viz-wide (span 2 of 3) rows leave the third column blank beside Timeline, Observation activity and Framework assignment. desktop-full-03..05: .domain-chart-grid leaves an empty cell beside 'Observations over time'. desktop-full-08: 13th bento card alone at half width. desktop-full-00: 'Random seed' and buttons strand on their own rows.
- **Impact:** Ragged, unfinished layout.
- **How to fix:** .viz-card:has(#vizTimeline),.viz-card:has(#vizObservationTime),.viz-card:has(#vizFrameworks){grid-column:1/-1}; .domain-chart:nth-child(4){grid-column:1/-1}; .domain-bento-card:last-child:nth-child(odd){grid-column:1/-1}; #experimentSetup>div:nth-of-type(5){grid-column:span 2} or move seed into row 2.
- **Done:** as DV-11

### ◐ ED-6: First screen carries two logos and the brand name repeated four times
Jev: **fix-now**, priority 0.57 (impact 1.7/4, reach 2.0/3, real 0.84, fix-safe 0.95) · effort S · critic: editorial

- **Evidence:** desktop-fold.png: S2WISH lockup in header + 'CRUCIBLE RESEARCH LABS - SHASHWAT SRIVASTAVA' + second emblem with 'S2WISH / CRUCIBLE RESEARCH LABS / ...BY SHASHWAT SRIVASTAVA' + kicker 'INTER-AI MORALITY' repeating the header h1 + 'RESEARCH / 2026' + vertical 'FIELD NOTE 01'. L196-205. Header logo is 118px wide so its 'Crucible Research Labs' line is illegible (.brand>img L116).
- **Impact:** Five meta layers compete with the headline; looks templated and unsure of its identity.
- **How to fix:** Delete the .hero-signature div and the .hero-copy h2::after content (L111, also pollutes the heading's accessible name). Delete the .brand span in markup. Keep one lockup: .brand>img{width:150px} plus a 1px divider before h1. Move the author credit to the footer only.
- **Done:** second logo lockup and vertical label removed; header credit kept

### ✅ A11Y-11: Global 'header p' rule makes card descriptions right-aligned uppercase mono
Jev: **fix-now**, priority 0.56 (impact 1.8/4, reach 1.8/3, real 0.89, fix-safe 0.98) · effort S · critic: a11y

- **Evidence:** L80 header p{max-width:520px;text-align:right;font:10px mono;text-transform:uppercase} also hits .advanced-card header p; the repair block at L134-135 resets header but not p. desktop-full and mobile-full-04/05: 'OBSERVED VERSUS APPLICABLE FIELDS BY DOMAIN.' is ragged-left caps.
- **Impact:** Multi-line right-aligned capitals are slow to read and look like a layout bug.
- **How to fix:** Scope L80 to body>header p, or add .advanced-card header p{margin:4px 0 0;max-width:none;text-align:left;text-transform:none;letter-spacing:0;font:12px/1.45 'Space Grotesk',sans-serif;color:var(--muted)}

### ✅ ED-1: Hero underline strikes through 'BETWEEN'
Jev: **fix-now**, priority 0.55 (impact 1.5/4, reach 2.1/3, real 0.93, fix-safe 0.98) · effort S · critic: editorial

- **Evidence:** desktop-fold.png and mobile-full-00.png: a cyan bar runs across the top of 'BETWEEN' (desktop) / under-and-into the next line. index.html L89 .hero-copy h2 em::after{bottom:-5px;height:8px;z-index:-1} on an inline em, with L87 line-height:.9. The inline box bottom sits about .29em below the baseline, lower than the next line's cap top (about .2em).
- **Impact:** The most visible element on the page looks like a rendering bug.
- **How to fix:** .hero-copy h2 em::after{bottom:.17em;height:.09em;left:0;right:0;transform:skewX(-18deg)} and .hero-copy h2{line-height:.94}. Verify at 390px and 1440px.

### ☐ ED-12: Right rail cards collide in the chess area
Jev: **backlog**, priority 0.54 (impact 2.1/4, reach 1.1/3, real 0.95, fix-safe 0.95) · effort S · critic: editorial

- **Evidence:** desktop-full-09: Model output, Research results and Post-move observatory butt together with no gap (#researchResults, #moveObservatory have no margin; earlier siblings use inline margin-bottom:14px). #setup::after 'FIELD NOTE' is filler text.
- **Impact:** Three panels read as one broken box.
- **How to fix:** main>section:last-of-type{display:grid;gap:14px;align-content:start} and remove the inline style="margin-bottom:14px". Delete #setup::after,#researchResults::after (L114).

### ☐ A11Y-12: Hero copy sits on top of the illustration on mobile
Jev: **backlog**, priority 0.54 (impact 2.1/4, reach 1.1/3, real 0.96, fix-safe 0.97) · effort S · critic: a11y

- **Evidence:** mobile-full-00: the paragraph and headline cross the dark robot shards; L83 .hero-band::before uses a horizontal (90deg) fade that assumes a wide screen.
- **Impact:** Body text contrast varies line by line and falls visibly over dark art (1.4.3).
- **How to fix:** @media(max-width:780px){.hero-band::before{background-image:linear-gradient(rgba(247,246,241,.94),rgba(247,246,241,.9)),url('assets/inter-ai-hero.png')}} or move the art into its own block below the copy.

### ☐ ED-13: Header, content and footer do not share one measure above 1440px
Jev: **backlog**, priority 0.47 (impact 1.4/4, reach 1.4/3, real 0.90, fix-safe 0.96) · effort S · critic: editorial

- **Evidence:** L77 header{max-width:none;padding:0 5vw} while main (L81), .hero-band (L82) and .site-footer (L119) are max-width:1440px with 5vw padding. Not visible in the 1440px shots; follows from the CSS on wider monitors, where logo and nav drift outward and the hero art is boxed.
- **Impact:** Margins break on common 1920px research monitors.
- **How to fix:** :root{--gutter:max(5vw,calc((100% - 1440px)/2 + 72px))} header,.hero-band .hero-copy,.site-footer{padding-inline:var(--gutter)} and let .hero-band and .site-footer be max-width:none.
