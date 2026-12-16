# macOS testing and native acceptance

Run `npm ls --all`, `npm run build`, `npm test`, `npm run test:platform`, `npm run test:release` and `node scripts/verify-macos.mjs`. The verification runner supports `--math` and `--ui`; GUI suites run serially on one desktop. Existing indicator, drawing, provider, screener, watchlist/CSV, alert, refresh, fullscreen and replay suites are retained. Controlled fixtures do not establish live-provider availability or native notification receipt.

Performance Diagnostics simulates browser visibility by dispatching a bubbling `visibilitychange` from `document`. Diagnostics listens on `document` and the refresh lifecycle listens on `window`. The Stage 67C stream fixture exercises both delivery paths with one BTC chart. With a window `online` signal while hidden, a non-bubbling restore leaves the visible renderer paused with zero consumers. A bubbling restore returns it to live with one connection, subscription and consumer. The extra online signal belongs to this control. Its occurrence in the historical Performance Diagnostics failure is unverified.

Use unique temporary profiles and the guarded launcher. Never open an archived preview or normal userData. For packaged tests supply the exact NEW candidate executable in GMT_MAC_TEST_EXE. The guard checks bundle identity, temporary-directory containment, symlink escapes and actual userData before interaction. Tests must preserve all established protected profile and release hashes.

The macOS source runner writes a per-script lifecycle journal and atomically replaces the incremental result JSON. A fresh run initializes an incomplete result before dispatch. Hosted acceptance rejects resume, rerun and focused flags. A script passes after a zero exit and close, EOF and close on both pipes, and verification that the disposable launch markers and owned processes are gone. A cleanup timeout, ambiguous ownership, or any forced cleanup fails the script. The journal records failure before sending signals.

A per-script disposable profile root and private launch nonce scope process discovery. The watchdog checks process start, executable and group along with the nonce before signaling each individual PID. It retains identities after reparenting and leaves unverified processes and replaced markers alone. The launcher bounds Electron close and lock/lease release to 20 seconds. After child exit the runner allows five seconds for stdio closure and three seconds after child close for any residual descendants. Diagnostic collection and forced cleanup have separate bounds. The native script budget is ten minutes for Drawing Stage 3 (366 seconds in the longest archived successful run), four minutes for Drawing Stage 4 (92 seconds), Performance Diagnostics (109 seconds), and other native UI scripts. Calculation scripts have 90 seconds per script. The full UI runner has 48 minutes from launch and the calculation runner has six minutes. These leave diagnostic time inside the existing 60-minute Hosted job without changing the existing test assertions, including fullscreen entry.

On macOS, `npm run test:macos -- --ui --fail-fast` starts the full deterministic UI inventory locally and stops after persisting the first failed script and its cleanup result. The JSON lists undispatched scripts. Hosted acceptance uses the existing commands. The Watchlist race and B4 indicator tests collect local post-failure screenshots and state on a bounded best-effort basis.

For cleanup-specific local work, use `node scripts/verify-macos.mjs --cleanup-focused`. This covers E3B, Volume Legend, Analysis 67D, and the E3A → E3B → Layout 67F handoff. The calculation path runs the permanent runner regression, including an unrelated sentinel, stalled cleanup, occupied stdio, reparented descendants, marker replacement, and interrupted atomic result publication.

Verify the DMG read-only, inspect the app/Applications link, copy into a private installation slot and verify arm64 app/backend plus strict signing. Launch with a temporary profile; load real Yahoo and officially discovered Hyperliquid spot/perpetual charts; exercise indicators, drawings, layouts, fullscreen and replay. Restart and compare settings. Do not overwrite Applications or remove quarantine. Local ad-hoc startup is not downloaded Developer ID/Gatekeeper acceptance.

Native notification integration has deterministic lifecycle/permission/dispatch tests. Actual banner receipt and click navigation require a separately observed macOS test; do not infer receipt from Electron show events.

For native updates use two separately approved Developer ID signed and notarized versions. Save settings in A, validate B through the official feed, explicitly restart and compare data. Mock updater events do not satisfy this gate. Native version-to-version updates remain UNVERIFIED.

## Source CI and official NSE directory integration

The exact-head dispatch, pull request merge preview and main push use the same workflow. Each checkout starts four required macOS ARM64 jobs. Deterministic Gate A runs the backend, build, configuration and all 40 calculations. Two independent jobs build their own checkout and run the fixed commands `npm run test:macos -- --ui-partition=1` (31 scripts) and `npm run test:macos -- --ui-partition=2` (32 scripts). Gate B keeps its validated official directory, dedicated backend collection and two native scripts. The required `source` job checks all four results on the event commit, Git tree, run ID and attempt. A PR tests GitHub's merge preview.

The Nifty module adds a local scheduling check and two isolated launches of `nifty-watchlists-ui.mjs`. Its synthetic memberships test size, import, persistence, continuous scrolling through 1,000 rows, keyboard selection, Scanner and Grid. The deterministic backend expects 3,015 passed, one optional skip and two deselections. The separate official backend requires 266 passed. There are 105 script executions and 151 expected native launches across all four jobs. Official NSE directory tests cover instrument discovery. Real index membership requires separate authorized data.

The rows in `scripts/acceptance-inventory.mjs` define the original native order, each script's fixed partition and its verified Electron launch count. The CSV file-dialog boundary test uses local stubs and launches zero windows. The runner validates actual dispatches, persisted successful results, process exits, closed pipes, matching launch and cleanup records, and marker removal. Each job publishes a bounded receipt with the ordered digest of its completed scripts. The aggregate recomputes the expected digests from its own checkout. Missing jobs or evidence, stale attempts, failed or incomplete results block `source`. Rerunning only failed jobs of a previous attempt cannot satisfy the same-attempt contract.

Each isolated Electron launch emits at most one diagnostic line prefixed with `GMT cleanup phases ` when ordinary cleanup settles. The 1,024-byte limit includes the prefix and newline. The launch ID links the snapshot to the existing lifecycle journal. The four phase names are `playwright`, `lease`, `marker` and `closedLog`. Start and end times are monotonic milliseconds relative to cleanup invocation. Each phase is not applicable, not started, started, completed or failed. On timeout a started phase has no observed end time. The snapshot retains the outcome of the original shared 20-second budget even if underlying work finishes later. The existing lifecycle events, ownership checks and receipts determine acceptance.

Each native partition has its own 48-minute native budget inside a 60-minute job. The complete local `--ui` suite keeps its single 48-minute budget, including when used with local `--fail-fast`. Each partition requires offline synthetic source fixtures, a fresh run and its own result and journal files. The per-script and cleanup deadlines apply unchanged.

| Previous responsibility | Mandatory path |
| --- | --- |
| Full backend suite except the two tests requiring complete official files | A runs pytest with the explicit synthetic directory mode and offline application providers. |
| Required columns, malformed metadata, duplicate resolution, symbol/series/ISIN mapping, search limit, invalid imports and retained catalogue | A runs the real parser and database on synthetic Mainboard and SME cases. B also runs the entire direct history test file on live directory metadata. |
| `test_full_official_directory` and `test_no_index_restriction_and_atomic_import` | B runs both original assertions against independently parsed official inputs, with every installed record compared, atomic rejection, known company/ISIN searches and no startup history fetch. |
| Full screener universes, stale exclusions, 100-symbol batch, cancellation, cache and provider-limited universes | A uses fixture expectations. B reruns the complete screener backend file and native Stage 5 script using official expected records. |
| Terminal native manual directory import and watchlist quote preservation | A verifies rejection of a short directory pair, retained workspace and quote. B verifies successful import of both complete official files, saved state and retained quote. Both run the original subsequent chart and workspace assertions. |
| Full source build, macOS/Windows platform configuration, packaging configuration, version and release unit tests, calculations and all 60 native scripts | Deterministic Gate A and the two partitions retain all 19 styles, indicators, drawings, fullscreen/Escape, warm restore and Grid limits. |
| Production catalogue refresh, candidate preparation, packaging and bhavcopy | Production uses its existing launcher and resource paths. Neither test fixture mode is reachable from the production launcher. |

Gate A creates metadata in memory inside pytest and the development UI fixture launcher. The fixture includes enough records to exercise the 200-result search cap and scanner pagination. It carries a synthetic header and metadata provenance. The real importer rejects it below the production coverage floors. Fixture code is under `backend/tests`, outside the Electron and backend packaging inputs.

Gate B fetches both official CSVs on its own runner. It checks the independent column, metadata and unique-coverage rules (1,000 Mainboard and 100 SME) before writing either file into its temporary directory. The log contains bounded response metadata, a hash and an allowlisted sample. A response cut short by a size limit has a prefix digest only. Raw NSE files stay on that runner. The backend and native tests use those exact validated files without another fetch. An outage blocks overall acceptance while Gate A can finish.

On failure of the first post-restart BOP daily click or history assertion, the native test emits one bounded `GMT BOP history failure` JSON line. The selected and accepted intervals are independent DOM readings. The request count and header flag observe matching daily fixture HTTP traffic from Electron main during the probe. A header does not establish renderer receipt or snapshot acceptance. Internal request order, decoded response interval and candle count are unavailable. Null means unavailable; `attributeAbsent` requires an observed canvas. Diagnostics share the existing deadline and reserve ordinary cleanup time. Detailed captures stay local.

### Module B4 studies

The existing momentum and volume calculation scripts run independent fixtures and compare both implementations. The volume script records separate single-study, combined and eight-pane calculation timings in `test-results/b4-benchmarks.json`. Each sample uses 500, 2,500 or 5,000 source candles. These timings describe the calculation engine. Native warm restore has its own acceptance measurement.

The deterministic suite comprises 37 calculation scripts and 60 native scripts. The combined B4 native test uses a disposable workspace with ICICIBANK on 15m. It inspects native series, paints a fixed background during an all-null warmup, checks both histogram signs, compares replay and synthetic chart styles with source-bar values, and reopens the workspace. Official NSE integration continues through the separate two-script native mode.

The reference is OpenAlgo Charts at `c21afe49e927bac265203309e9903780c68fe923`, volatility.ts and flow.ts. GMT implements the formulas independently. BBP defaults to Close, length 20 and multiplier 2. Its ratio is dimensionless, unbounded and unavailable for zero variance. Length is 1–500 and the positive finite multiplier has a maximum of 10. Omitted or null levels select [0, 0.5, 1]. Empty levels hide the lines. GMT uses its common line widths and same-color dashed reference lines.

EFI is measured in price times reported volume units. Its first possible default reading is at index 13. Both engines accumulate the finite force seed exactly before rounding its mean, including when opposite maximum forces leave a subnormal residual. Any unknown force clears the running EMA. NETVOL has provider volume units and requires valid current volume even on an unchanged close or the first loaded candle. Index and FX zero placeholders remain unknown. This differs from the reference treatment of missing volume and gapped EMA state. Neither study infers trade-side classification.

The B4 oracle constructs decimal and rational values from the actual binary64 inputs. It independently verifies composite-price cancellation, a small-deviation ratio and exact and near-cancelling recursive Force updates in both engines. The exact %B fallback operates on at most 500 bars and locates the rounded binary64 result by comparing squared quantities. The ordinary fast path uses floating-point translated moments. A flat window or an unrepresentable result is unavailable. EFI and NETVOL report invalid historical input separately from healthy startup. The momentum and volume math scripts run the oracle alongside the existing vectors. The B4 native script verifies financial coordinates, actual pane pixels, historical crosshair readings, nondefault settings, preset replacement and restart.

### Focused native failure diagnostics

In a disposable official-origin checkout, build the exact clean commit, then run
`node scripts/diagnose-native-ui.mjs global-ui.mjs <commit> <tree>` or use
`trend-stage67e1-ui.mjs` in the same command. Each invocation runs one original
script through the native runner. Prepare the locked dependencies first. The
launcher checks the source and embedded revision, prepares its local output
and records session ownership and cleanup in an exclusive result directory.

Global failure output describes the post-failure hit test and up to 32 recent
events from the test renderer. Dialog and backdrop identities are local to that
document. Trend observes the owned window's actual fullscreen calls and events.
A test-only AppKit observer forwards the real delegate callback and attributes a
failure only to a single matching entry. Inaccessible native evidence is unknown.
A controller timeout, cleanup, or a successful later run cannot establish that an
earlier transition was cancelled. The mandatory native entry and both Escape
assertions retain their original meaning. Detailed records and screenshots stay
in ignored test-results. Failure capture reserves the existing cleanup budget.

#### Indicator fullscreen entry on macOS

Trend 67E1 and Momentum 67E2 retain their original toolbar click and 15-second
native entry assertion. A timeout saves the original assertion locally. Only
one additional click per script is eligible, after observing one matching
AppKit failure after the same window began its sole transition, settled native
and controller state, an actionable original button, a healthy renderer, and
enough time for another entry and ordinary cleanup within both original budgets.
Unknown evidence fails closed. A second entry requires a real Electron entry
event as well as the native flag. Exit, Escape, replay, restart, and cleanup
retain their original assertions. The persisted worker result and job log
distinguish first-attempt success from confirmed recovery after lifecycle
verification. Aggregate receipts retain their existing schema and inventory.

For Momentum and Trend, the second Escape starts one monotonic 15-second exit
budget. The same owned window must receive one exit request and one subsequent
leave-full-screen event, report windowed, and have a settled windowed controller
within that budget. The worker logs timings relative to Escape. Later observer
finalization retains the original count and cleanup assertions.

Chart Grid exercises a simulated window-state notification. The 67B five-second
entry, 67F layout and keyboard contract, other fullscreen scenarios, Gate B,
and controller coordination tests retain their original first-attempt rules.
A recovered run does not establish first-attempt reliability or close P03.

The worker output retains one version-1 `GMT fullscreen recovery decision`
JSON line for the original transition of each applicable script. Read it
alongside that script's functional events and launch journal. It records the
sample used by the predicate and the result of its single conditional claim.
A null claim means it was never called. A first-attempt pass has no decision
inputs. Unobserved or unrepresentable fields are null. The individual budget
fields give wall-clock time left at the sampling instant. The effective
remaining time also includes the existing monotonic cap. The required allowance
is 36,500 ms. Independent lifecycle and other functional failures are evaluated
elsewhere and are unknown at decision time. An unsuccessful evidence write
produces an explicit failure marker while the original interactions continue.

### Indicator library discovery

The Stage 67F library calculation checks all 75 IDs in display order, display names, descriptive names, aliases, placement categories and the 20-entry recency limit. The reference analysis native script exercises keyboard search, clearing, focus return, compact-window results, canonical study addition and persistence. Its presentation checks compare chart creation, stream subscription and request counters across search interactions.

### B4 historical BBP failure evidence

The mandatory B4 test observes pane 0 from immediately before the initial fit through the two BBP screenshots. On failure, the existing local `failure.json` can include `bbpContinuous`. Renderer rows distinguish passive trusted plot-area pointer delivery, its hit test and scale mapping, crosshair callbacks (including null), emitted range changes, resize and sampled chart/dock attributes. A displayed latest candle can follow a null callback. DOM observations may coalesce. Diagnostic identities are local to one observer. The host markers identify the target returned by the original sampler, completed assertions, and screenshot boundaries. No extra mouse action or renderer round trip occurs between target receipt and mouse dispatch.

Times are monotonic milliseconds from the start of each observer. To compare timelines, the renderer origin relative to the host origin lies between minus `rendererElapsedAtHandshake` and `roundTripMs - rendererElapsedAtHandshake`. Events closer than this uncertainty can only be ordered within their own clock. Renderer history holds up to 96 records and 24,576 compact JSON bytes. The host holds up to 16 markers. The complete formatted evidence field is capped at 65,536 bytes. Drops, diagnostic errors, missing observations and disposal failures are reported. A successful observation releases events and retains only counts, timing and status. Existing screenshot, functional, cleanup and timeout contracts apply. Controlled shifted-range and covering-element fixtures verify reporting. The cause of the recurring native timestamp mismatch remains unresolved.

### Drawing Stage 1 layout return

The Stage 1 script observes the original Chart layout and Layout 1 clicks after the eight-pane drawing isolation checks. A successful run stores timing, counters and observer availability in `stage1-drawing-verification.json`. If either click fails, `test-results/stage1-layout-failure.json` records the original action error, screenshot boundaries and a bounded DOM chronology. The two clocks are monotonic: action times start before observer setup, renderer times at installation. The click between actions has no extra protocol round trip.

The observer retains up to 64 records, 16 KiB of renderer evidence and 32 KiB for the whole JSON report. Check completeness, dropped records, errors and availability before interpreting an absent event. Menu mutation times describe observer delivery. A trusted DOM click establishes its target; React handler completion and the cause of dismissal require independent evidence. The existing 30-second action timeout and native cleanup contract apply.

The workspace reconciliation script runs in native partition 1. Each of its 15 launches has a disposable profile and a matched cleanup receipt. HTTP barriers preserve the real workspace read, write, React commit, and post-exit SQLite evidence.
