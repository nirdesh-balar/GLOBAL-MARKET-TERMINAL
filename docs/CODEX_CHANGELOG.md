# Codex development log

## Nifty membership synchronization on a97ce83

The [membership guide](NIFTY_WATCHLISTS.md) documents maintainer review, source authorization, effective dates and silent application of pre-delivered updates. Index watchlists no longer require user CSV imports. The development branch has no approved constituent resource or active delivery channel. Focused macOS checks use only isolated fixtures. A profile-local authenticated inbox and SQLite membership journal support reviewed updates independently of release resources. The cumulative ten new backend tests raise the expected deterministic count to 3,044 passes, one optional skip and two deselections. The 105 scripts and 151 launches remain registered. Live coverage, full acceptance, release and Windows native verification remain pending.

## PR 43 workspace saves and normal shutdown

Quote reads resolve the selected watchlist off the event loop. An initialized
profile retains the stored index snapshot. Custom identities use a per-read
directory snapshot. Workspace PUT still validates each row and guards the
write with the stored watchlist revision.

On normal quit or window close, Electron requests a renderer flush inside the
existing three-second save budget. The renderer drains the shared queue and
checks the latest committed snapshot. A failed or timed-out acknowledgement
is reported as unconfirmed. Forced termination and power loss remain outside
this contract.

Isolated macOS ARM64 regressions cover concurrent refresh, stale generations,
revision conflicts, 1,324 custom entries, shutdown with pending debounce,
SQLite persistence and restart. The historical hosted timeout remains unexplained.

## Nifty exchange identity verification

Added exact matching for the three verified RR units and the directory-backed STLTECH BE listing. Offline tests cover imports, persistence, Scanner identity and rejection of conflicting data. No new constituent source or grant is enabled.

## Nifty review profile

Separated reversible list metadata from membership validation. Empty index lists show a pending status. The optional macOS development review uses a dedicated copy. Ordinary migration and publication checks remain strict. Native Windows validation remains pending.

## Nifty constituent delivery

Added permission-gated publication validation, offline initialization, migration with rollback and update scheduling. Automatic migration preserves numbered custom lists. No production constituent snapshot or endpoint has been approved. See [delivery and release verification](NIFTY_WATCHLISTS.md).

## Continuous Watchlists

Replaced sidebar pages with a virtual list and bounded visible-row quotes. Updated the reversible replacement preview and backup to include legacy Nifty 1 through Nifty 5. Scanner batches and Grid limits are unchanged.

## Local Nifty watchlists

Built on PR #42 head `7049f69641b7c9d5ab00383f8c3bee18ded87f42`. New profiles start with 15 empty index lists. Existing profiles retain their lists until confirmed migration. [Import and recovery](NIFTY_WATCHLISTS.md) describes the local-only reference cache. No index feed, snapshot, release approval or production profile migration is included. The deterministic and native fixtures do not verify live composition.

## Workspace reconciliation

Catalogue responses are applied only to the saved edit generation that requested them. A superseded read leaves the latest revision pending. The next health poll reconciles after a successful manual save or newer edit. Native fixtures cover autosave ordering, catalogue normalization, Watchlist revision and recovery after failed reads and writes.

## Module B6 · Drawing appearance and two-point extension presets

Drawing settings can save up to 32 named, same-tool presets per workspace for six line tools (Trend Line, Ray, Extended Line, Horizontal Line, Horizontal Ray and Vertical Line), four filled shapes (Rectangle, Circle, Ellipse and Triangle), Fibonacci Retracement and Trend-Based Fibonacci Extension. The settings dialog stages style, anchor and tool edits for these drawings. Apply commits one drawing undo step. Done also applies the draft. Cancel and Escape discard it. Lock, visibility and preset-library management retain immediate workspace semantics.

A two-point extension shortcut sets retracement ratios to 0, 1 and 1.618. It preserves the user's direction, extent and label choices. Saved Fibonacci presets can carry these choices, plus per-level styles. Loading a preset changes only the draft's compatible appearance fields. IDs, financial coordinates, instrument, pane, visibility and lock do not travel with a preset. Reset appearance restores the tool defaults. Drawing-file templates still contain coordinates and use their original import confirmation.

Workspace reads now omit inherited per-level styles for saved Fibonacci presets, as they do for drawings. This also restores presets previously stored with null style fields. Explicit overrides, including hidden levels, survive a reload.

The original B0 roadmap identifies the two-point extension as its recommended B6 item. GMT already implements Object Tree selection, settings, visibility, locking, deletion and drawing undo/redo. No new geometry or canonical drawing entry is needed. Unverified harmonic ratios, additional marker directions and wavefront geometry remain outside this change.

## Module B5 · Indicator library search

The library ranks exact IDs, display names and verified aliases ahead of prefixes and token matches. The original catalogue order breaks ties. Percent notation is searchable in Bollinger Bands %B and Williams %R. The clear button returns focus to the search field. Arrow keys move focus between enabled result actions, and Enter activates the focused button. Favorites and recent studies continue to store canonical kinds.

## Module B4 · Bollinger Bands %B, Elder Force Index and Net Volume

BBP uses the selected price source and population deviation. Each complete trailing window uses translated moments when well conditioned. For cancellation or extreme magnitudes it uses exact dyadic sums, variance and rounding comparisons. Composite prices preserve residuals from cancelling operands. A flat window has no reading. The native pane draws a separately configurable 0–1 background, including during warmup. Off-band values participate in autoscaling.

EFI uses current provider volume times the change in Close. Its EMA starts at the SMA of 13 consecutive valid force observations by default. The recursive update uses integer EMA weights and falls back to an exact weighted numerator for cancellation or overflow. An unavailable observation clears the seed. NETVOL signs current provider volume by the direction of Close, with zero at the first valid loaded bar. It uses one histogram color on both sides of zero. Both studies accept a valid previous price even when that bar's volume was unavailable.

The catalogue now has 74 computed indicators and separate Volume. Favorites can hold all 75 entries and default templates can hold all 74 computed kinds. Each new study supports the existing settings, chart visibility, inspection, preset and workspace paths.

## Module B2 · Envelope

- Added one price overlay with a fixed percentage channel around an SMA or SMA-seeded EMA. The catalogue contains 70 computed indicators and one separate Volume entry.
- Connected three independently styled lines and the channel fill to the shared settings, workspace, legend, Object Tree and Data Window.
- Registered independent numerical and disposable Electron regressions alongside the full B1 suites. The original registry snapshot remains the oracle for the 69 prior indicators.

## Module B1 · Indicator settings and anchored VWAP bands

- Added independent Python and renderer fixtures for RSI, CMO, Stochastic RSI, Historical Volatility and VWAP, including replay and correction cases.
- Extended the existing VWAP with three opt-in weighted population deviation band pairs. Kept the 69 catalogue IDs and separate Volume singleton.
- Omit absent optional settings when serializing legacy instances and workspaces. Existing exact Pine instance and Volume payload checks are preserved.
- Unified built-in, Volume, recipe and Pine instance settings under Inputs, Style and Visibility. Added validated workspace defaults and interval-specific display preferences.
- Registered chart settings coverage in the macOS numerical and native inventories. Updated existing UI checks to exercise their controls through the relevant tabs. Previous cleanup, drawing, focus and fullscreen evidence remains applicable. Windows x64 still requires native validation.


## 2026-12-07 · Combined chart inspection dock

The layers button opens Object Tree and Data Window as tabs in one fixed-width dock. Object Tree opens first. The current session remembers the selected tab when the dock closes. Both tabs follow the selected chart. Closing the dock restores the underlying view, including the active Order Flow feeds, selected tab and row limit. Arrow keys, Home and End select tabs. Escape closes the dock and returns focus to the rail.

## 2026-12-07 · Object Tree over Public Order Flow

On the original A10 tree, covering BTC Time & Sales released the Book and Trades feeds. Closing Object Tree restored the Order book tab and the default row limit of 50. The dock now keeps the requested Order Flow session mounted while Object Tree covers it. The covered panel renders no interactive content. Actual close and workspace exit still release the session. The mandatory object inspection regression covers the 250-row Tape view, stream ownership and disposal.

## 2026-12-07 · Active-chart Object Tree and Data Window

The Object Tree shares the right dock with the Watchlist, Data Window and Public Order Flow. It uses the active pane’s study instances, Volume controls and drawing history. Drawing actions retain the saved symbol/timeframe key, lock state and anchors. Closing the tree restores the previous dock view.

The Data Window reads the same candle and study outputs as the active chart’s legend. Historical inspection uses exact timestamps and replay uses the displayed prefix. Visible-range profiles have no per-candle reading. Chart Settings identifies the pane, instrument and interval and supports keyboard category navigation and focus restoration.

## 2026-12-06 · Grouped chart intervals and favorites

The main chart header groups the ten supported candle intervals by time unit. Stars control workspace-wide shortcuts. Changing a favorite preserves the selected pane and its candle interval. Older workspaces start with the original ten shortcuts, and an empty favorites list remains usable through the chooser.

## 2026-12-06 · Watchlist row reordering

Editable lists now let the first arrow click or reorder shortcut switch an automatic sort to Manual. The reorder transaction saves the displayed order and moves one eligible neighbor within the same expanded market section. Filtered, hidden and collapsed members retain their stored slots. Quote refresh preserves manual order. An unsuccessful mutation reloads the saved list before reporting the error.

## 2026-12-06 · Close-based Range Bars

Add Range Bars after Point & Figure in the Calculated menu. Each pane stores its own fixed range. Filled bars and dashed working outlines share the confirming source timestamp. Regression coverage includes reversals within an unfinished range, decimal boundaries, multiple completions, revisions, replay and workspace restart.

## 2026-12-06 · Fixed-box Point & Figure

Add the eighteenth chart style after Kagi. Completed closes add X or O marks on a decimal grid. Each pane saves its box size and reversal count. Numerical regressions cover same-column continuation, reversals, replay and revised candles. The chart menu and Stage 67F native checks cover settings, drawings, themes, restart and mixed layouts.

## 2026-12-05 · Fixed-reversal Kagi

Add Kagi after Renko in the Calculated menu. Each pane saves its own reversal amount. The provider-time series splits thickness at confirmed shoulder and waist crossings, drawing from reconciled candle closes. The chart-menu and Stage 67F checks exercise the new style alongside the existing inventory.

## 2026-12-05 · Benchmark history reconciliation

- Preserve revisions accepted while a history request is in flight, including the confirmed close immediately before a forming candle. Benchmark indicators and Main Charts share the renderer reconciliation rule. Fresh subsequent history can correct the same timestamps.
- During a Hyperliquid history fetch, preserve rows revised in the same cache entry before writing the response. Chart Grid continues to use bounded history requests and replay retains its captured candle prefix.

## 2026-12-05 · Batched candle revisions

- Preserve provider-time revisions across backend polling and the renderer’s 250 ms deliveries. Historical corrections invalidate tail-only chart and indicator updates.
- Hold Renko confirmation at an explicitly unfinished close. A missing live interval or a renderer batch exceeding 128 distinct timestamps waits for an existing history snapshot. Slow backend pollers receive a bounded in-memory snapshot after 64 distinct timestamps.

## 2026-12-05 · Fixed-size Renko

- Add provider-time Renko to the Calculated menu with a persisted per-pane brick size. Completed closes produce exact decimal thresholds and two-brick reversals.
- Cover thresholds, appends, replay, bounded work, provider-time inspection, drawings, workspace settings and disposal in deterministic source tests.

## 2026-12-04 · Volume Candles

- Add the fifteenth chart style after Hollow Candles. Its widths use a trailing 20-candle volume maximum. Unavailable volume retains OHLC ticks, and a reported zero retains a narrow body.
- Exercise replay, live revisions, DPI, drawing geometry, workspace persistence and the existing Volume overlay using offline fixtures.

## 2026-12-04 · HLC Area

- Add HLC Area to the Area menu. The High–Low range and Close line share one price series. Workspaces retain the selection across restart.
- Cover scale geometry, incremental updates, replay, disposal, indicator parity and historical Data Window readings.

## 2026-12-03 · Workspace save confirmation

- Associate the displayed save status with the immutable workspace snapshot that received the acknowledgement. Continue draining queued edits when an earlier write fails.

## 2026-12-03 · WebSocket close provenance

- Require a generation-specific suspend and a completed, locally initiated close handshake before skipping failure backoff. A prior peer close or a transport failure still enters backoff if the writer finishes before the reader delivers its error.
- Verify close ordering with real loopback WebSockets and check the calculated retry delay through suspension, including rate and access failures. Keep the existing native five-second Order Flow recovery assertion.

## 2026-12-03 · Order Flow resume after suspend

- Treat the active socket closed by application suspend as a lifecycle transition. Repeated suspend/resume had counted a normal socket EOF as a provider failure and accumulated exponential backoff before resubscribing. Keep normal connection spacing, the existing failure backoff and provider floors, and the tape interruption marker.
- Extend the Order Flow regression to verify fresh book and tape data, a new connection generation, one socket, preserved demand and no failure backoff across consecutive suspend/resume cycles. The existing native five-second assertion stays in force.

## 2026-12-02 · Drawing regression test isolation

- Start Stage 3 pointer drags and post-undo selections at the persisted financial anchor projected into the current price pane. A controlled viewport change reproduced a Comment handle miss at the old placement coordinate. The projected handle accepted the same pointer drag, undo and redo.
- Turn off automatic refresh through the fixture pane's Chart data and source UI before Stage 4 records its history baseline. A controlled lifecycle resume reproduced the extra automatic history request while the drawings reused the loaded candles. Keep the existing API-count assertions and the full fixture coverage.
- Keep the macOS controller's ten-second timeout and the native suite's fifteen-second entry deadline. A separate diagnostic can consider one deliberate retry after an observed AppKit cancellation and verified recovery. This does not change mandatory acceptance or the production fullscreen path.

## 2026-12-02 · Native fullscreen request coordination

- Send the toolbar's displayed entry or exit intent explicitly. Track completed macOS transitions separately from the early native fullscreen flag. A click while the green window button is entering a Space can no longer queue an exit from an Enter control.
- Route the macOS View menu and its existing accelerator through the fullscreen controller. Keep the native green window button, real Space transitions and the ten-second controller timeout. Explicit AppKit cancellations remain possible and require separate packaged acceptance.

## 2026-12-01 · Legend timestamp synchronization

- Render the chart's crosshair timestamp marker from the same candle as the indicator legend. Native pointer probes had found empty or previous-chart markers while the legend showed current values. Keep the timestamp, numerical values and color assertions on the trusted pointer path.

## 2026-12-01 · Hyperliquid stream candle coalescing

- Discard the queued revision of a candle when a newer revision commits directly. In the controlled fixture, replaying the queued revision had triggered an unnecessary REST reconciliation and replaced the newest stream volume with an older snapshot. The regression checks the event payload, retained volume and provider call count.

## 2026-12-01 · Chart Grid fullscreen keyboard recovery

- Route Escape while Chart Grid is open even when a native fullscreen transition returns focus to the document. The first Escape restores a maximized Grid card. The next leaves native fullscreen. Open symbol pickers, menus and dialogs retain their existing Escape handling.
- The Grid regression exercises both steps with focus moved off the toolbar and checks that the selected canvas persists. Native AppKit entry cancellation remains a separate open issue. Native fullscreen and the existing performance limits stay enabled.

## 2026-12-01 · PR #15 source stability recovery

- The post-merge source workflow reported a 3,026 ms eight-chart warm restore with zero extra historical provider calls. The host later reached its 60-minute job deadline during the Volume legend script. The original log ends during that script, before any checkpoint from inside it.
- Matched local runs before and after PR #15 showed the restored panes creating an empty canvas and replacing it when history arrived. The recovery keeps the canvas and applies the first set of candles once. The test retains the below-2,000 ms assertion and also checks for a single creation per restored pane.
- The Volume legend script now prints timestamped checkpoints, bounds workspace requests and shutdown, and releases held fixture writes during cleanup. Successful hide, show, remove and restart assertions remain in force.
- P03 intermittent AppKit fullscreen cancellation, the older 2,137 ms warm-restore outlier, WIN-CHARTGRID and WIN-ELECTRON44 remain open. This change still requires a separately approved run on hosted CI.

## 2026-11-30 · Multi-chart workspace controls

- Render the selected pane's date ranges, Go to, clock and price-scale controls once below the multi-chart workspace. Selecting a different pane switches the shared controls to that pane. The existing visible-date sync and independent candle intervals still apply.
- Keep the single-chart footer and pane expand and restore behavior. Remove the per-pane Alert and Indicators shortcuts. The main toolbar opens Indicators and More chart options opens the selected chart's price alert.

## 2026-11-29 · Marked chart controls and exact Symbol Search colors

- Remove the marked header, pane and footer buttons. Preserve Focus Mode and Fit chart to data under More chart options. Keep manual refresh and the pane's automatic-refresh preference in Chart data and source. Multi-chart panes retain their workspace maximize and restore toggle.
- Render opaque 28 px Symbol Search badges with white initials and the supplied reference colors. Instrument type and market metadata keep Indian indices and equities orange across filters. Retain native fullscreen, the active-chart PNG export, and the existing chart data paths.

## 2026-11-29 · Chart pane actions and Symbol Search badges

- Keep Auto Refresh in place. Show a single adjacent pane maximize and restore control in multi-chart layouts. Move manual candle refresh to the existing pane Data controls.
- Color Symbol Search badges using the existing instrument kind. Native fixture coverage checks the 1-, 2-, and 4-chart headers, exact layout restoration, category colors, and the existing refresh and search paths.

## 2026-11-28 · Stage 2A source identity and Volume restart checks

- Recognize the official GitHub HTTPS origin with or without a .git suffix, and retain the approved SSH spelling. Compare configured and effective origin URLs, verify the actual checkout commit and require a clean working tree for source revision metadata. The native diagnostics assertion still requires the exact CI checkout SHA.
- The original hosted Volume restart mismatch remains unexplained. In the traced local baseline, the backend acknowledged the hidden state before close and restored it after restart. The test now waits for the specific backend state before closing, records that state and verifies the renderer and backend after restarting.
- Open Grid from its workspace in the diagnostics test and load the Indian Stocks Watchlist from the source selector. The separate Grid test still covers opening Grid from the Watchlist menu.
- The native test holds one hide write before loopback delivery, checks the hidden histogram and the previously persisted visible state, then releases the write and verifies persisted and restored hidden state. Separate restarts verify show and remove. The delayed case checks preserved RSI/MACD and drawing data, independent sibling state and zero extra history requests. The strict restore limit and previously documented 2,137 ms observation remain in force.

## 2026-11-28 · Stage 2A CI stability correction

- The exact-head run for Draft PR #14 timed out at the AAPL Symbol Search assertion. Its snapshot showed the Stocks query loading over disabled index results. A disposable fixture reproduced this sequence with a populated Yahoo request queue. With synthetic pacing disabled, the same controlled requests completed inside the original five-second assertion. Hosted logs did not record queue timing, so the runner's exact cause remains unconfirmed.
- Pine Workspace uses the existing unpaced synthetic fixture and requires an enabled AAPL result from a completed search. Production request budgets and search timing are unchanged. Favorite and Watchlist actions are disabled for displayed rows while results are loading.
- The native search suite captures sanitized debounce, IPC, cancellation and rendered-result events. The default macOS runner includes the performance diagnostics sampler and native fixture, for 23 calculation/unit and 49 native UI scripts. The existing hosted workflow runs both lists on the checked-out source. The local 2,137 ms warm-restore outlier remains open and the strict 2,000 ms assertion remains in force.

## 2026-11-28 · Step 0 index scope correction

- Remove Index Details, constituent CSV import, and the associated renderer, IPC and backend storage paths. Older profiles can retain their unused membership records without a cleanup migration.
- Keep normal Symbol Search and Yahoo Finance index history for NIFTY 50, NIFTY BANK, NIFTY 500 and other supported indices. The G14 large-universe scope excludes the withdrawn constituent workflow.

## 2026-11-28 · Native pane drag and fullscreen stability

- Ignore mouse moves without the primary button during a native separator drag. Lightweight Charts 5 processes these moves as drag input once a separator is held. A controlled replay sent the feature RSI pane from 181 px to 30 px and the equivalent first separator on official main sent its dedicated Volume pane from 156 px to 30 px without resizing the chart container.
- Native regression assertions check pane direction, pointer displacement and header alignment before release. They also cover a native window resize, MACD, RSI near the 104 px saved minimum, and restart with retained study settings and a seeded drawing.
- Capture historical and latest legend readings from the same renderer commit as the intended mouse move. The first complete fix run saw all three overlays select a different valid candle after a second native pointer event. Keep exact timestamp, numeric and plot-color assertions, including latest-value fallback.
- The unchanged Stage 6.7-F test reproduced native fullscreen cancellation on official main `f443413b9f7741854b0eece57c7606dff1a11fc1` using macOS 27.2.1 and Electron 44.11.5. The request reached Electron while focused. The window resized into fullscreen and reverted before any `enter-full-screen` event. Focus was lost afterwards. The original 15-second fullscreen and Escape assertions remain in use.

## 2026-11-28 · Historical indicator readings after viewport changes

- Native crosshair checks now target a named historical candle using the settled price canvas and time scale. The previous percentage-based coordinate can hit blank chart space after panning and legitimately leave the legend at its latest-values fallback. Restore the original viewport and pixel ratio explicitly in the same emulation session. The regression checks the exact timestamp in the restored viewport and with a large right margin.
- Confirm native plot values and colors for EMA, VWMA, VWAP, RSI, each MACD output and Volume. Cover the latest reading, a historical candle and fallback across restart, resize, timeframe, symbol and active chart changes.

## 2026-11-27 · Transparent study legends and Volume controls

- Use neutral study names, muted input parameters, and plot-colored candle readings in transparent chart legends and study headers. Hover or keyboard focus exposes direct visibility, settings, and removal actions.
- Keep Volume on the main pane’s independent bottom scale. Preserve legacy pane preferences in stored data while using the current chart layout. RSI, MACD and other pane studies retain their independent scales and resize behavior.

## 2026-11-27 · Volume controls in the chart legend

- Place the main-chart Volume name, candle value, and controls in the upper-left study legend. Keep the bars on their existing scale at the bottom of the price pane. A dedicated Volume pane retains its own header.
- Preserve overlay legend order with a backward-compatible optional setting. Collapse hides the legend rows, hide keeps the Volume instance available to show again, and removal persists across restarts.
- Local Apple Silicon verification passed 2,507 Python tests with one optional database-copy skip and 22 numerical scripts. The complete native run passed 44 of 47 UI scripts. Same-source diagnostic checks passed the original Watchlist resize, Stage 1 drawing and streaming fullscreen assertions. The documented intermittent fullscreen and focus issue remains open.
- Normal eight-chart warm restore took 404 ms. Six Grid warm restores took 47.8–156.9 ms. Warm restores issued zero additional provider requests, and Grid peaked at eight charts and two concurrent new history requests. Native ICICIBANK 15m captures at 1440 × 834 matched across all 61,685 compared histogram pixels.

## 2026-11-27 · Volume placement and single legend

- Add Volume from the indicator library only. Use a dedicated overlay scale at the bottom of the price pane by default, or move the instance to a resizable study pane. Native pane swaps preserve unrelated series and saved heights.
- Remove the chart toolbar Volume toggle and the duplicate upper Volume readout. Keep one Volume label and its controls with the rendered series. Keep Watchlist refresh feedback.
- Migrate saved Volume settings to version 2 with backward-compatible dedicated placement. New charts begin without Volume. Hidden and removed instances retain their distinct behavior after restart.
- On the same macOS arm64 application source, 2,507 Python tests passed with one optional database-copy skip, and 22 numerical scripts passed. The full native run and focused follow-ups verified all 46 UI scripts and the supplemental workspace check. Normal eight-chart warm restore took 350 ms. Six Grid warm restorations took 67.4–191.2 ms with zero provider requests, up to eight charts and two concurrent new histories.
- The first fullscreen assertion saw focus loss and no native enter event. The lifecycle follow-up passed fullscreen and Escape with the original 15-second assertion. The intermittent Electron/macOS focus issue remains open.

## 2026-11-27 · Volume indicator and chart toolbar

- Move workspace saving to the chart overflow and TradingView attribution to Application settings → About and licenses. The existing NOTICE, automatic local saving, and Watchlist quote timestamp remain in use.
- Manage the existing native Volume histogram through Technicals and Active indicators. Store visibility, colors and pane position per chart. Preserve the legacy volume flag and pane dimensions, and retain an explicit removal across restarts.
- Show the active Volume value without the timestamp in the ordinary legend. The Data Window and crosshair retain the timestamp, and Volume changes reuse loaded candles.
- Local macOS arm64 verification passed 2,502 Python tests with one optional database-copy skip, 22 numerical scripts, 45 UI scripts across the complete run and focused checks, and the supplemental workspace test. Normal eight-chart warm restore took 400 ms. Six Chart Grid warm restores took 47.3–158.0 ms with zero provider requests, at most eight charts and two concurrent new histories.
- The initial fullscreen check recorded a show/hide cycle and focus loss during the existing 15-second assertion. A focused follow-up passed fullscreen and Escape with the original assertions. The documented intermittent Electron/macOS focus issue remains open.

## 2026-11-27 · Chart readability and footer cleanup

- Remove the application status bar and the Watchlist symbol summary and directory count. Keep the Watchlist quote timestamp and interval on its compact refresh line. Save feedback remains on the toolbar control and save errors remain visible.
- Place the TradingView link in the chart toolbar and the application header for other workspaces. Preserve the repository attribution notice.
- Use 13 px OHLC, symbol, timeframe, and canvas axis labels on the main chart. Indicator values and chart controls use 12 px at normal widths. Keep saved study heights consistent with the chart widget’s even-pixel geometry.

## 2026-11-27 · Chart menu, index access and data labels

- Share a themed, grouped chart style menu between the main toolbar and chart panes. All 13 existing styles retain their stored identities and render from already loaded candles.
- Open index constituents from the selected chart's Data controls. Symbol Search continues to find Indian and global indices through its normal categories.
- Keep source names, retrieval timestamps and freshness disclosures in Data details and diagnostics. Keep the footer focused on save status and TradingView attribution. [Reference workflow](REFERENCE_ANALYSIS_WORKSPACE.md)

## 2026-11-27 · Reference UI corrections and index membership

- Compact Symbol Search and Index Search into single-row category strips. Give Indicators full-width single-line navigation while retaining the existing categories, presets and typed study editor.
- Remove Chart Compare and the duplicate main-toolbar timeframe selector. Preserve the independent percentage-price scale, chart settings and layout state when opening older profiles.
- Open NIFTY 50 by its canonical Yahoo Finance index identity. Add a searchable, locally imported constituent table with separate membership and cached quote provenance. [Reference workflow](REFERENCE_ANALYSIS_WORKSPACE.md)

## 2026-11-26 · Reference analysis workspace

- Reuse canonical symbol search for index lookup and bounded percent comparisons. Add grouped intervals, 13 genuine chart presentations, a crosshair Data Window and verified daily Yahoo dividend badges.
- Extend the indicator manager with Favorites, Recently Used and typed local study revisions. Reuse the existing local alerts engine for completed-candle crossings. [Video audit and review scope](REFERENCE_ANALYSIS_WORKSPACE.md)

## 2026-11-26 · Watchlist quote refresh ownership

- Fence each Watchlist refresh by client, selection generation and request sequence. The backend accepts a snapshot only after the corresponding list and timeframe have been registered. Polls also carry the expected job ID. Closing or replacing a selection retires its generation and cancels only its work.
- Keep quote values by canonical instrument and timeframe in a bounded memory cache shared across selections. Show the last valid value with its existing provenance and stale status. Retain provider backoff, shared request budgets and startup opt-out.
- On Phase 3 post-merge run `45817781307`, Stage 6.6 found zero ready rows after Stocks → US → Crypto → Stocks. A controlled Mac reproduction on `f1d2f106` showed a late Crypto POST displacing the new Stocks job even with all eight prices still cached. The hosted log lacks request ordering. Stage 6.6 now requires the intended completed job and checks all eight canonical rows and rendered prices. The controlled Electron regression also delivers old starts, cancellation and status after a newer selection.

## 2026-11-24 · Phase 3 search and profile recovery

- Give each symbol search one chart or Watchlist destination. Closing it clears that destination, and a pending Watchlist write cannot close a later search.
- Repair legacy instrument metadata from the workspace read inside the Watchlist transaction. Preserve revision checks, explicitly deleted lists, and atomic recovery of unsupported Chart Grid settings.

## 2026-11-24 · Watchlist readability and management
- Increase Watchlist type and use sticky, horizontally scrollable column headings at narrow widths. List management lives in the name picker.
- Rename, copy, and confirm deletion for every ordinary list. Copies retain the source memberships and per-list grouping and visibility preferences. Flagged views can be copied to independent lists and keep their flag assignments.
- Initialize legacy default lists once. Preserve explicit deletions and the empty state across restart, without touching charts, drawings, alerts or the directory.

## 2026-11-24 · Compact Watchlist
- Use a keyboard-operated list picker and move list controls into the header overflow. The Watchlist plus opens the existing provider search in add mode and uses canonical duplicate protection.
- Keep compact price rows, optional volume and a collapsed instrument summary. Changes in displayed prices animate with reduced-motion support. The summary reads already loaded data.
- Preserve flat ordering by default. Group-by-market and its collapsed sections save per list. Orange is independent of Yellow. Existing list IDs, memberships, flag aliases and provider limits remain compatible.

## 2026-11-24 · Indicator legend and chart clock
- The per-chart indicator list shows provider-independent calculated values at the crosshair or at the latest displayed candle. Its collapse state, individual visibility, and native study pane collapse are independent. Hidden studies remain available to restore in the list.
- The timezone button displays the machine wall clock and current offset. Visible charts share one timer. Candle countdowns use validated Hyperliquid close timestamps or fresh Yahoo daily/native intraday session bounds. Closed, stale, unsupported, and replay data have no countdown. No new provider request is made to run either clock.

## 2026-11-24 · Study pane resizing
- Track the native pane elements from Lightweight Charts 5.2.1, so study headers stay with their panes during a held separator drag. Resize events update header coordinates without rerendering the chart.
- Keep native separator resizing and persist heights only for expanded studies whose divider actually changed. Remove the separate Height controls. Preserve per-chart heights through layout and viewport changes.

## 2026-11-24 · Chart toolbar cleanup
- The main toolbar keeps the visible timeframe buttons and an icon-only Indicators button. Analytical alerts remain available through the Alerts workspace, chart cursor and multi-chart pane controls.
- The single-chart toolbar keeps Auto Refresh, Refresh, Volume and Maximize/Restore. Multi-chart panes keep independent instrument, timeframe, chart type, indicator and alert controls.
- Charts and Advanced Chart Grid use Lightweight Charts 5.2.1's `layout.attributionLogo: false`. The clickable status-bar TradingView attribution and the upstream NOTICE and license remain available.

## 2026-11-24 · Phase 3 live public Order Flow
- Add an analysis dock for the active verified Hyperliquid instrument. The same validated book supplies best bid and ask, absolute and midpoint percentage spread, cumulative depth and top-five-per-side imbalance. The tape shows observed public prints with the provider side code.
- Share the existing public socket and signed-off provider identity model. Regular chart, watchlist and alert demand takes priority. Closing or leaving the dock releases its interests. The tape is bounded to 1,000 prints or 30 minutes, and gaps survive reconnection within the session. Order Flow stores no additional profile data and makes no historical candle requests.
- The native fixture is included in the complete macOS UI suite. For additional real-provider checks, use `node scripts/order-flow-ui.mjs --live` after the source build on Apple Silicon. Each run creates a temporary profile.


## 2026-11-23 · Private rc.8 Mac installation

- Installed the approved `1.1.0-rc.8` ARM64 candidate at `/Applications/GLOBAL MARKET TERMINAL.app` from `a63a96cbff1b72c7cbc2e710cf3cab93d68689e2`. Verified the signed Mac build 1.1.0.3, Electron 44.11.5, API 1.0.0, embedded source and blocked updater state.
- Retained the rc.7 original and rollback release set. Verified three backups after shutdown, normal installed restart, production profile continuity and clean backend exit. Installed disposable-profile testing covered live providers, Chart Grid and supported saved workspaces. [macOS release status](MAC_RELEASE_STATUS.md)
- Charts reproduced the known macOS fullscreen cancellation. Grid entered and exited native fullscreen and its focus check timed out after exit. A leftover empty directory from installed disposable testing initially blocked the next normal launch. The normal restart passed after preserving the test-only directory with the private evidence.
- Generated a read-only cleanup proposal for regenerable packaging output. Windows native `WIN-CHARTGRID` and `WIN-ELECTRON44` remain pending.

## 2026-11-23 · Phase 1 integration and rc.8 preparation

- Merged [PR #5](https://github.com/nirdesh-balar/GLOBAL-MARKET-TERMINAL/pull/5) as `3f044d65fcc3dc78177aeddcadc65e436fa4c673` with both parents preserved. The merged tree matched the [first successful main-target attempt](https://github.com/nirdesh-balar/GLOBAL-MARKET-TERMINAL/actions/runs/45131060334). See the [post-merge run](https://github.com/nirdesh-balar/GLOBAL-MARKET-TERMINAL/actions/runs/45135294940) for the integrated SHA.
- Prepare 1.1.0-rc.8 in a separate source revision. Set the native Mac build to 1.1.0.3, retain native short version 1.1.0, Electron 44.11.5 and API 1.0.0, and include rc.8 in the isolated packaged acceptance guard.
- Keep the local fullscreen result open after reproducing the transition cancellation in a standalone Electron window. The fullscreen assertion, 15-second timeout, strict under-2,000 ms Charts gate and zero additional provider request assertion still apply. [Candidate gates](MAC_RELEASE_STATUS.md)

## 2026-11-23 · Stage 4 drawing persistence synchronization

- `drawing-stage4-ui.mjs` now waits for the expected count of distinct replacement drawing IDs from the persisted workspace and verifies that every old ID is gone. The bounded wait completes before the snapshot used for the invalid-import equality assertion. Template replacement intentionally creates new IDs, while workspace saves are debounced. The previous count-only wait could compare different saves of the same-size drawing set.
- The same drawing assertion failed on the Phase 0 post-merge run and the corrected Phase 1 main-target run. Neither run showed a drawing renderer error. The test correction leaves application persistence, restart, drawing security and history assertions intact. [Phase 0 job](https://github.com/nirdesh-balar/GLOBAL-MARKET-TERMINAL/actions/runs/45120305418/job/137512300672) · [Phase 1 job](https://github.com/nirdesh-balar/GLOBAL-MARKET-TERMINAL/actions/runs/45120427073/job/137512686413)

- With a controlled workspace write, the old test captured the old IDs and failed the equality assertion. The corrected script read the old set while the write was held and passed once the replacement IDs persisted. Three additional isolated runs passed all nine Stage 4 tools and restart checks. A rejected replacement save timed out at the new wait, and a deliberate persisted drawing change after rejected import still failed the original equality assertion.

### Hosted normal eight-chart warm restore

| Run | Time | Existing latency gate |
| --- | ---: | --- |
| rc.7 main, [attempt 1](https://github.com/nirdesh-balar/GLOBAL-MARKET-TERMINAL/actions/runs/45036636194/attempts/1) | 2,173 ms | Failed |
| rc.7 main, [attempt 2](https://github.com/nirdesh-balar/GLOBAL-MARKET-TERMINAL/actions/runs/45036636194/attempts/2) | 1,930 ms | Passed |
| Phase 0 documentation [PR #4](https://github.com/nirdesh-balar/GLOBAL-MARKET-TERMINAL/actions/runs/45107048542) | 1,649 ms | Passed |
| Phase 1 exact head, [attempt 1](https://github.com/nirdesh-balar/GLOBAL-MARKET-TERMINAL/actions/runs/45107055210/attempts/1) | 2,641 ms | Failed |
| Phase 1 same head, [attempt 2](https://github.com/nirdesh-balar/GLOBAL-MARKET-TERMINAL/actions/runs/45107055210/attempts/2) | 1,714 ms | Passed |
| Phase 0 documentation [post-merge main](https://github.com/nirdesh-balar/GLOBAL-MARKET-TERMINAL/actions/runs/45120305418) | 3,641 ms | Failed |
| Phase 1 recovery [main-target PR #5](https://github.com/nirdesh-balar/GLOBAL-MARKET-TERMINAL/actions/runs/45120427073) | 1,853 ms | Passed |

All seven measurements cleared the zero-additional-provider-requests assertion, which runs before the strict latency assertion. Phase 0 post-merge did not contain Chart Grid. Its diagnostics showed eight rendered panes with 8,000 bars each and no renderer errors. Phase 1's 2,641 ms failure likewise rendered all eight panes with no renderer errors. The hosted logs do not isolate the delay among cached history handling, IPC and render scheduling.

In prior matched Apple Silicon tests, Phase 0 measured 760, 782 and 800 ms, and Phase 1 measured 757, 801 and 769 ms. Both native traces returned seven cached 8,000-bar responses after the restore click, with the final responses decoded at approximately 552 and 549 ms, respectively. The hosted outliers were not reproduced within those controlled local samples. Preserve the strict below-2,000 ms and zero-additional-provider assertions. Native Windows verification remains pending under `WIN-CHARTGRID` and `WIN-ELECTRON44`.

## 2026-11-23 · Phase 1 Advanced Chart Grid

- Recover malformed or unsupported stored Grid settings when loading the workspace. A subsequent valid watchlist operation or workspace save preserves the original Grid payload for recovery and commits the supported settings in the same SQLite transaction. Workspace loading does not write to the profile.
- Hosted source CI at `12a0f0b8a359fd482cae716c37f0e2ab5e5f7efc` initially failed the ordinary eight-chart warm restore at 2,641 ms. Attempt 2 passed at 1,714 ms on the same revision. Both recorded zero additional provider requests. The strict limit remains below 2,000 ms. The cause of the first timing remains unresolved. [First attempt](https://github.com/nirdesh-balar/GLOBAL-MARKET-TERMINAL/actions/runs/45107055210/attempts/1) · [Successful retry](https://github.com/nirdesh-balar/GLOBAL-MARKET-TERMINAL/actions/runs/45107055210/attempts/2)

- Add a separate workspace with ordered canonical watchlist and scanner inputs, per-card and global timeframes, selectable columns and card sizes, and 20-candle SMA/EMA overlays. Preserve the normal chart pane state when switching.
- Mount at most eight Grid charts per page and one when maximized. Limit Grid history to two active leases, remove invisible charts and release old history owners. Preserve shared requests needed by another consumer and use the existing backend cache and provider limits.
- Store Grid settings in a versioned profile field with legacy defaults. Rehydrate display metadata from exact registry matches. Existing source/version/profile boundaries remain in effect.
- Place watchlist Grid actions in the existing search toolbar. The popover preserves earlier sidebar row density and supports keyboard activation and Escape focus restoration.
- Add backend repair/validation tests and the Grid numerical and native UI suites. The new benchmark records cold and cached timings, upstream counts and memory independently of the existing Charts gate. Windows native acceptance is tracked by WIN-CHARTGRID.

## 2026-11-22 — Electron security remediation

- Replace Electron 44.7.2 with the exact stable 44.11.5 pin to address [CVE-2026-115570](https://github.com/electron/electron/security/advisories/GHSA-jr5w-w6x2-84p9). Retain Node 22.19.0 for development and bump the desktop candidate to 1.1.0-rc.7.
- Keep the API contract, bundle identity, and updater policy. Validate the frozen backend, packaged Electron and native notification bridge on Apple Silicon. Keep source checks, isolated live candidate checks, and installed-profile evidence associated with their actual revisions.
- The npm lockfile audit reported seven moderate and one high development-tooling findings and zero findings in the production dependency graph. The Electron advisory was absent after the exact pin update.
- Record the Windows-native follow-up under WIN-ELECTRON44. Local installation and public installer publication have separate gates.

## 2026-11-22 — Integrate the CI foundation

- PR #2 head `c1bec30f77921c304f3a8899fbffad46554d8aa8` entered official `main` at `901540d084e995d12974dfe8ed1ed1244bca7fb2`. The source workflow now runs on main pushes as well as pull requests. The candidate and source runners use the available Python 3.11.9 ARM64 image build, provision locked Electron, and test using prepared official NSE fixtures.
- The [exact PR #2 hosted run](https://github.com/nirdesh-balar/GLOBAL-MARKET-TERMINAL/actions/runs/45017424968) passed 2,419 backend tests (one optional skip), the build, platform and version checks, 18 numerical scripts, and 31 UI scripts. The Mac comparison worktree at that PR head also passed the build, release-version UI and Ichimoku autosave/restart checks. The release test reads the manifest version, and the Ichimoku test asserts stored settings before and after restart.
- The permanent checkout is `~/Projects/GLOBAL-MARKET-TERMINAL`. The final documentation merge revision requires a fresh full native run and its own candidate record. Keep source, fixture, package, installation, and public release evidence labeled with their actual revisions. Windows native validation and trusted Mac distribution remain pending.

## 2026-11-22 — Mac-first baseline and workflow

- Audited the official `main` at `5a3c0713e08e9fbb739272f2363acfd45465b377`. Added the project map, Mac release record, Windows queue and contributor instructions through a documentation-only change.
- `npm run build` passed both TypeScript checks, renderer bundling and arm64 native compilation. Vite reported a large chunk warning. `npm run test` and direct pytest each returned 2,419 passed, 1 skipped, 0 failed and 1 Starlette/httpx deprecation warning. The skip was a test that depends on an optional copied user database.
- `npm run test:platform` passed 19 macOS and 23 Windows checks. `npm run test:package:config` passed 45 Windows configuration checks. `npm run test:release` passed 64 unit checks. The 6 source version consistency checks and 18 macOS numerical scripts passed. The native backend lifecycle script passed private-command and parent-EOF shutdown. The watchlist F3.1 sorting and selection script passed.
- Native macOS development smoke passed through the Vite renderer, Electron and fixture backend with restart persistence. The full `test:macos -- --ui` command stopped at a pre-existing `release-ui.mjs` expectation for `1.1.0-rc.1`. The actual installed-version label correctly showed `1.1.0-rc.6`. This script also runs in the PR source workflow.
- After the fail-fast run, the other 30 listed scripts ran individually on macOS. The first pass returned 20 passes and 10 unsuccessful runs. Serial retries with display idle sleep inhibited recovered the paused crypto fixtures and the volume, layout and drawing-gesture scenarios. The longer drawing test completed all 46 tools in 259 seconds. Across all 31 scripts, 29 passed and 2 failed. The remaining trend test reproduced a missing persisted Ichimoku record when it read the workspace immediately after the chart calculation. The supplemental F3.2 theme check passed when rerun with a fresh temporary root after a fixed-profile lock collision.
- The first GitHub PR workflow stopped at `actions/setup-python` because the pinned Python 3.11.13 arm64 build was unavailable for its macOS 15.8.2 runner. The build and tests were skipped there. Local Python 3.11.17 matched the dependency constraints. GitHub integration remains pending CI. [GitHub Actions run](https://github.com/nirdesh-balar/GLOBAL-MARKET-TERMINAL/actions/runs/44999219104)
- Built and inspected a new ad-hoc ARM64 candidate from the audited SHA. Native permissions resolved a sandbox-only DMG creation failure. Recorded distinct source/packaged and bounded live market evidence in [Mac release status](MAC_RELEASE_STATUS.md). Tracked exact-SHA Windows native checks in [Windows pending](WINDOWS_PENDING.md).

### Symbol Search and Pine-compatible editor · 2026-11-27

- Simplified Symbol Search to compact rows with favorites and searchable market tabs. Index Details remains available from Search indices. Colored flags continue through the chart header and Watchlists.
- Rebuilt Indicator Library navigation with Technicals, Favorites, Recently Used and My Scripts. Existing study settings and presets are available under Active indicators.
- Added the bounded Pine-compatible source editor, chart plots and conditional fills, with local source revisions and legacy typed study recovery. See [supported syntax and native verification](PINE_COMPATIBLE_EDITOR.md).

### A7.2 chart toolbar

The existing header exposes Indicators and analytical price alerts by name. At narrow widths, PNG export moves to More chart options. The same overflow includes a keyboard-accessible shortcut reference for macOS and Windows. The regression covers pane routing, header geometry, focus restoration and presentation-only history and chart creation counts.

### A9 advanced chart intervals

The chart interval menu accepts bounded custom intervals and favorites. Historical views share provider source candles across compatible chart intervals. Exchange sessions and missing-data checks govern aggregation and completion. See [provider coverage and session conventions](ADVANCED_TIMEFRAMES.md). The owner removed A8 Symbol Comparison from the active roadmap.

### Module B3 — Balance of Power

Balance of Power (BOP) is a Momentum oscillator in its own pane. Each bar uses
(close − open) / (high − low). A doji with positive range reads zero. A flat
or invalid OHLC bar leaves a gap. The study needs neither a lookback nor
volume. It uses the shared line styling, interval visibility, historical
inspection, replay, workspace persistence and live revision paths.

BOP uses a zero reference on its oscillator scale by default. An omitted or
null `reference_levels` inherits this default. An explicitly saved empty list
hides the reference, including after workspace restore. Reset restores the
factory zero. Reference lines do not contribute additional calculated outputs.

For valid finite prices whose high minus low overflows a double, GMT halves the
four prices before taking their differences. This deliberately differs from the
pinned OpenAlgo implementation, which reports unavailable on intermediate
overflow. Ordinary and subnormal candle ranges use the original direct ratio.
