# macOS testing and native acceptance

Run `npm ls --all`, `npm run build`, `npm test`, `npm run test:platform`, `npm run test:release` and `node scripts/verify-macos.mjs`. The verification runner supports `--math` and `--ui`; GUI suites run serially on one desktop. Existing indicator, drawing, provider, screener, watchlist/CSV, alert, refresh, fullscreen and replay suites are retained. Controlled fixtures do not establish live-provider availability or native notification receipt.

Use unique temporary profiles and the guarded launcher. Never open an archived preview or normal userData. For packaged tests supply the exact NEW candidate executable in GMT_MAC_TEST_EXE. The guard checks bundle identity, temporary-directory containment, symlink escapes and actual userData before interaction. Tests must preserve all established protected profile and release hashes.

The macOS source runner writes a per-script lifecycle journal and atomically replaces the incremental result JSON. A fresh run initializes an incomplete result before dispatch. Hosted acceptance rejects resume, rerun and focused flags. A script passes after a zero exit and close, EOF and close on both pipes, and verification that the disposable launch markers and owned processes are gone. A cleanup timeout, ambiguous ownership, or any forced cleanup fails the script. The journal records failure before sending signals.

A per-script disposable profile root and private launch nonce scope process discovery. The watchdog checks process start, executable and group along with the nonce before signaling each individual PID. It retains identities after reparenting and leaves unverified processes and replaced markers alone. The launcher bounds Electron close and lock/lease release to 20 seconds. After child exit the runner allows five seconds for stdio closure and three seconds after child close for any residual descendants. Diagnostic collection and forced cleanup have separate bounds. The native script budget is ten minutes for Drawing Stage 3 (366 seconds in the longest archived successful run), four minutes for Drawing Stage 4 (92 seconds), Performance Diagnostics (109 seconds), and other native UI scripts. Calculation scripts have 90 seconds per script. The full UI runner has 48 minutes from launch and the calculation runner has six minutes. These leave diagnostic time inside the existing 60-minute Hosted job without changing the existing test assertions, including fullscreen entry.

For cleanup-specific local work, use `node scripts/verify-macos.mjs --cleanup-focused`. This covers E3B, Volume Legend, Analysis 67D, and the E3A → E3B → Layout 67F handoff. The calculation path runs the permanent runner regression, including an unrelated sentinel, stalled cleanup, occupied stdio, reparented descendants, marker replacement, and interrupted atomic result publication.

Verify the DMG read-only, inspect the app/Applications link, copy into a private installation slot and verify arm64 app/backend plus strict signing. Launch with a temporary profile; load real Yahoo and officially discovered Hyperliquid spot/perpetual charts; exercise indicators, drawings, layouts, fullscreen and replay. Restart and compare settings. Do not overwrite Applications or remove quarantine. Local ad-hoc startup is not downloaded Developer ID/Gatekeeper acceptance.

Native notification integration has deterministic lifecycle/permission/dispatch tests. Actual banner receipt and click navigation require a separately observed macOS test; do not infer receipt from Electron show events.

For native updates use two separately approved Developer ID signed and notarized versions. Save settings in A, validate B through the official feed, explicitly restart and compare data. Mock updater events do not satisfy this gate. Native version-to-version updates remain UNVERIFIED.

## Source CI and official NSE directory integration

The exact-head dispatch, pull request merge preview and main push use the same workflow. Each checkout starts two independent jobs. The final `source` job accepts only two successful dependency results on that run. Configure it as a required status check on main to enforce this rule in GitHub. A failed, cancelled or skipped dependency cannot satisfy the final job.

| Previous responsibility | Mandatory path |
| --- | --- |
| Full backend suite except the two tests requiring complete official files | A runs pytest with the explicit synthetic directory mode and offline application providers. |
| Required columns, malformed metadata, duplicate resolution, symbol/series/ISIN mapping, search limit, invalid imports and retained catalogue | A runs the real parser and database on synthetic Mainboard and SME cases. B also runs the entire direct history test file on live directory metadata. |
| `test_full_official_directory` and `test_no_index_restriction_and_atomic_import` | B runs both original assertions against independently parsed official inputs, with every installed record compared, atomic rejection, known company/ISIN searches and no startup history fetch. |
| Full screener universes, stale exclusions, 100-symbol batch, cancellation, cache and provider-limited universes | A uses fixture expectations. B reruns the complete screener backend file and native Stage 5 script using official expected records. |
| Terminal native manual directory import and watchlist quote preservation | A verifies rejection of a short directory pair, retained workspace and quote. B verifies successful import of both complete official files, saved state and retained quote. Both run the original subsequent chart and workspace assertions. |
| Full source build, macOS/Windows platform configuration, packaging configuration, version and release unit tests, calculations and all 49 native scripts | A retains the full original commands, including all 16 styles, indicators, drawings, fullscreen/Escape, warm restore and Grid limits. |
| Production catalogue refresh, candidate preparation, packaging and bhavcopy | Production uses its existing launcher and resource paths. Neither test fixture mode is reachable from the production launcher. |

Gate A creates metadata in memory inside pytest and the development UI fixture launcher. The fixture includes enough records to exercise the 200-result search cap and scanner pagination. It carries a synthetic header and metadata provenance. The real importer rejects it below the production coverage floors. Fixture code is under `backend/tests`, outside the Electron and backend packaging inputs.

Gate B fetches both official CSVs on its own runner. It checks the independent column, metadata and unique-coverage rules (1,000 Mainboard and 100 SME) before writing either file into its temporary directory. The log contains bounded response metadata, a hash and an allowlisted sample. A response cut short by a size limit has a prefix digest only. Raw NSE files stay on that runner. The backend and native tests use those exact validated files without another fetch. An outage blocks overall acceptance while Gate A can finish.

### Module B4 studies

The existing momentum and volume calculation scripts run independent fixtures and compare both implementations. The volume script records separate single-study, combined and eight-pane calculation timings in `test-results/b4-benchmarks.json`. Each sample uses 500, 2,500 or 5,000 source candles. These timings describe the calculation engine. Native warm restore has its own acceptance measurement.

The deterministic suite comprises 37 calculation scripts and 59 native scripts. The combined B4 native test uses a disposable workspace with ICICIBANK on 15m. It inspects native series, paints a fixed background during an all-null warmup, checks both histogram signs, compares replay and synthetic chart styles with source-bar values, and reopens the workspace. Official NSE integration continues through the separate two-script native mode.

The reference is OpenAlgo Charts at `c21afe49e927bac265203309e9903780c68fe923`, volatility.ts and flow.ts. GMT implements the formulas independently. BBP defaults to Close, length 20 and multiplier 2. Its ratio is dimensionless, unbounded and unavailable for zero variance. Length is 1–500 and the positive finite multiplier has a maximum of 10. Omitted or null levels select [0, 0.5, 1]. Empty levels hide the lines. GMT uses its common line widths and same-color dashed reference lines.

EFI is measured in price times reported volume units. Its first possible default reading is at index 13. Any unknown force clears the running EMA. NETVOL has provider volume units and requires valid current volume even on an unchanged close or the first loaded candle. Index and FX zero placeholders remain unknown. This differs from the reference treatment of missing volume and gapped EMA state. Neither study infers trade-side classification.
