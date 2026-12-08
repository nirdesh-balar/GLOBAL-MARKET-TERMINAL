# Reference video and GMT analysis workspace

The supplied recording runs from 00:00 to 07:20.66. The review follows that recording and its companion inventory. The baseline is `f443413b9f7741854b0eece57c7606dff1a11fc1`, the main revision that integrated the Watchlist refresh correction. Reference frames, local screenshots, and the disposable profile stay outside tracked source.

## Envelope

Search for **Envelope**, **Moving Average Envelope** or **MA Envelope** under Volatility. Each addition creates one independent price overlay on the selected chart. Its three outputs have stable names: `Envelope Upper`, `Envelope Basis` and `Envelope Lower`.

The default uses a 20-bar trailing SMA of closing prices and a 10% band on either side. With basis B and percentage P, the upper value is B × (1 + P/100) and the lower value is B × (1 − P/100). EMA mode seeds with the first complete window's arithmetic mean and then uses a smoothing factor of 2/(length + 1). Warm-up and gaps follow the shared moving-average helpers. Zero and signed results retain their calculated values. All seven GMT price sources are available. The calculation uses the selected chart's candles, including its replay cutoff, and requires no volume, benchmark or separate provider subscription.

**Inputs** stores `length`, `source`, `envelope.basis` and `envelope.percentage`. Length accepts whole numbers from 1 to 500, GMT's existing limit. The reference permits 1,000. Percentage accepts finite fractional values from 0 through 100. **Style** controls the three lines independently, including their color, visibility, width, stroke and opacity. The shared fill primitive draws between adjacent available upper and lower values when both boundaries are visible. The fill has independent visibility, color and opacity (`envelope.fill_visible`, `envelope.fill_color` and `cloud_opacity`). Hiding the basis retains the fill.

The legend and Data Window use the plotted series at the inspected candle. **Visibility** follows chart interval rules, including custom intervals. Defaults apply to newly added instances. Presets and workspaces preserve individual instance settings. Existing workspaces require no migration.

The independent fixtures in `scripts/fixtures/envelope.json`, Python regressions, mandatory `envelope-math.mjs` and `envelope-ui.mjs` cover channel values, warm-up, gaps, revisions, settings, real series and persistence. The mathematical reference was OpenAlgo Charts commit `c21afe49e927bac265203309e9903780c68fe923`, overlay.ts, lines 139–175. GMT uses its own moving-average helpers and chart renderer.

## Range Bars on provider time

Select **Calculated → Range Bars**. Set the range independently in each pane under Chart settings → Symbol. The default is one instrument price unit. The supported interval is greater than zero through one trillion.

The first eligible completed provider close seeds the working bar. Each later eligible close extends its observed extremes. An upward completion occurs at the working low plus the configured range. A downward completion occurs at the working high minus the range. The threshold becomes the next open. Any remaining displacement can complete more bars or extend the unfinished bar. Calculations use integer arithmetic on canonical decimal prices. Every completed high–low span is exactly the configured range in decimal arithmetic. Rendering converts each endpoint once to the nearest binary64 chart price. The projection reports an error if both extremes round to the same chart price, or if history exceeds 100,000 observations or 50,000 completed bars.

For a range of 4, closes of 100 and 103 leave a working bar. The next close of 99 completes OHLC (100, 103, 99, 99). A following close of 109 completes 99–103 and 103–107 and leaves a working bar from 107 to 109.

Filled candles show completed calculated OHLC. Dashed outlines show the working bar after that source observation. A new flat working bar at an exact completion shares the completed bar’s endpoint. Multiple completions occupy small adjacent slots within the confirming candle’s time column. Zooming in helps distinguish dense groups. These synthetic levels approximate displacement between observed closes. They do not establish actual trades or an intrabar price path.

The calculation carries across session boundaries and price gaps, using the next eligible close. An unresolved candle completion suspends updates until reconciliation. Choosing another source timeframe changes the observations. Changing the start of the loaded history can change the seed and all subsequent bars. Crosshair, Data Window, indicators, Volume, benchmarks, alerts and drawings continue to use provider OHLCV and timestamps. Synthetic bars have no allocated volume.

## Point & Figure on provider time

Choose **Calculated → Point & Figure**. In Chart Settings → Symbol, each pane saves its box size in instrument price units (default 1, maximum 1 trillion) and its whole-number reversal count (default 3, range 1–50,000). The first eligible completed close anchors the grid. A full box starts a column. Subsequent closes extend that column by whole boxes. A move in the opposite direction must reach the reversal count to start the next column.

With seed 100 and settings 1 × 3, a close at 104 prints X at 101 through 104. A close at 102 adds nothing. At 101 a new O column prints 103, 102 and 101. At 100 it extends by one O. At 103 a third column prints X at 101, 102 and 103.

Each group of new marks appears at the confirming candle’s timestamp. A logical column can span several timestamps, and several marks can share one timestamp. Horizontal spacing therefore follows the provider clock. Conventional charts with one uniformly spaced slot per logical column have a different horizontal geometry. Sub-box moves and unconfirmed closes produce no marks. An unresolved completion gap suspends subsequent confirmation until reconciliation.

The projection uses decimal grid arithmetic and the existing in-memory candle history. A history above 100,000 observations, more than 50,000 confirmed boxes or a grid finer than distinguishable chart prices produces an explicit error. Study inputs, Volume, crosshair, Data Window, alerts, replay and drawing anchors continue to use the provider candles.

## Stage A · Video and layout review

| Time | Verified observation | GMT implementation or data boundary |
| --- | --- | --- |
| 00:04–00:17 | Symbol Search opens and shows NIFTY matches and market categories | The shared directory dialog uses a single scrolling category strip and preserves canonical identity and keyboard selection. |
| 00:21–00:40 | Compare Symbol opens and a comparison line appears beside the candles | Removed from GMT in the 2026-11-27 correction. Native percentage mode for the primary instrument remains available. |
| 00:50–01:08 | Month button hover and a menu of chart styles | The main toolbar uses the ten existing timeframe shortcuts. The original style selector enabled 13 presentations. Module A1 adds HLC Area as the fourteenth. Module A2 adds Volume Candles as the fifteenth. Module A3 adds Renko as the sixteenth. Module A4 adds Kagi as the seventeenth. Module A5 adds Point & Figure as the eighteenth. Module A6 adds Range Bars as the nineteenth. Seeing a label in the recording did not verify its construction. |
| 01:17–01:29 | Indicator browser opens and applies a 52-week high/low tool | GMT keeps its existing indicators and adds search, category browsing, Favorites and Recently Used. |
| 01:52–02:56 | Favorites, My Scripts, alert dialog and script category labels are visible | GMT adds a typed local library with Indicators, Analytical Rules and Libraries, plus the existing local alert workflow. |
| 03:02–03:38 | The editor displays RSI and smoothing parameters and a study appears on the chart | GMT's original recipe supports RSI with EMA and WMA smoothing. The recording shows RSI 9, EMA 3 and WMA 21. The complete original source and its behavior were unavailable. |
| 03:44–04:35 | An indices search shows index rows | Standard Symbol Search includes Indices & ETFs and IN Indices. |
| 04:50–05:54 | Index detail and constituent controls are visible | GMT opens supported index charts through normal Symbol Search. |
| 06:07–06:28 | Chart event badges and symbol summary/news are visible | GMT places verified daily Yahoo dividends on matching displayed bars. Earnings and news require a verified feed contract. The existing Watchlist summary remains available. |
| 06:45–07:20 | The Data Window follows the crosshair; a Screener surface is displayed | GMT's dock follows the active chart and shows provider OHLC, volume, bar change and applicable event detail. GMT retains its own Screener. The reference showed Coming Soon. |

The reference geometry was measured on review frames resized to 1470 × 772 pixels. GMT geometry uses CSS pixels from a 1440 × 834 native Electron viewport. Aspect ratio, title bar, and device-scale differences explain why vertical offsets are not directly comparable.

| Region | Reference measurement | GMT review layout |
| --- | --- | --- |
| Top toolbar and drawing rail | About 36 px high and 46 px wide | 46 px toolbar below the native 26 px title strip and a 46 px drawing rail. |
| Analysis rail and right panel | About 47 px and 315 px respectively when open | 45 px rail and 320 px Watchlist. Data Window is 300 px, reduced to 248 px on narrow viewports. |
| Symbol Search | Centered, about 872 px wide at 00:13 | GMT uses a responsive dialog up to 660 px wide and puts category shortcuts immediately between the input and results. |
| Indicators | About 872 px wide at 01:17, with an approximately 180 px navigation column | GMT's 850 px dialog uses full-width single-line navigation and splits the catalog from active indicators and presets. |

Symbol Search uses one directory for chart and Watchlist selection. Open Data Window from the right rail to inspect the active pane. The toolbar overflow opens Application settings for the TradingView credit and offers Save workspace alongside automatic local saving.

## Stages B and C · Market overlays and chart presentation

- Chart and Watchlist search preserve their own selection intents. Older workspace panes with a comparison field load through the normal pane schema and retain their original settings. The removed field is omitted on subsequent saves.
- Existing main toolbar shortcuts and independent multi-chart intervals use the current interval set.
- The original 13 styles are Bars, HLC Bars, Candles, Hollow Candles, High–Low, Line, Line with Markers, Step Line, Area, Baseline, Columns, Heikin Ashi, and Three-Line Break. The latter is a close-only presentation on observed timestamps. The other displayed chart styles require separately specified render or data contracts.
- Provider OHLC remains the source for crosshair values, indicators, drawings, and alerts. Changing presentation uses the candles already loaded for the pane.
- The custom chart type menu groups OHLC, line, area, other price, and calculated styles. It opens from the active-chart toolbar or any chart pane. Use arrow keys, Home, End and Enter to choose a style, or Escape to close and return focus to the trigger. It uses the current theme and scrolls within the viewport.
- The November 27 GMT recording shows the native popup at 00:04–00:18. The supplied reference shows an anchored menu at 00:00–00:02, scrolling at 00:06–00:09, and actual selection of Hollow Candles, Step Line and Line with Markers.
- Open Data → Data details for source, retrieval time, freshness, and limitations. The toolbar overflow opens Market data diagnostics. The Watchlist footer displays the last successful quote retrieval and configured refresh interval. The About and licenses section in Application settings carries the TradingView notice and link in every workspace.

## Chart Volume

Add Volume from Indicators → Technicals. New charts begin without it. When shown, Volume uses its independent scale at the bottom of the main price chart. Its legend row provides visibility, color settings, and direct removal. Collapsing the main legend leaves the plots visible. A hidden indicator can be shown again from its row.

Saved Volume data retains legacy placement, order, height and collapse preferences for older builds. The current chart displays an explicitly enabled legacy Volume on the main price pane and preserves its colors, visibility and candle values. An explicit removal persists.

Overlay studies appear in the main legend. Visible separate-pane studies use their own headers. Their pane order and resize behavior follow the saved study list and layout. Names use the theme's neutral foreground, while readings use each output's configured color. Pointer hover and keyboard focus reveal actions in both locations.

## Stages D and E · Local studies and provider-derived detail

- The typed editor accepts a price input and bounded RSI, EMA and WMA lengths. It can verify a recipe, save up to five revisions per study, and apply a chosen revision. Libraries can supply a starting recipe. Applied studies keep their own copy, so subsequently saved edits cannot silently change a chart or alert.
- Local analytical rules select one study output, a threshold, and crossing direction. Existing historical alerts evaluate completed provider candles and retain restart priming and freshness checks.
- The Data Window displays the inspected bar or the latest displayed bar, marks stale history and partial bars, and shows the corresponding daily Yahoo dividend when one was supplied and matched. Events remain hidden during historical replay.
- Open NIFTY 50, NIFTY BANK, and other supported indices through Symbol Search. NIFTY 50 uses the canonical Yahoo Finance index `yahoo:%5ENSEI:NSE:index`. Chart data details show the history source and retrieval time.
- Options, trading actions, additional providers, executable scripts and unverified earnings/news/weights are outside the workspace. Reference labels such as Kagi, Point & Figure, Range Bars, Session Volume Profile, Time Price Opportunity and OrderFlow chart are deferred. GMT's existing live Order Flow dock remains available.

## Reproducible local verification

- Run `npm run build`, `npm test`, and `npm run test:macos` on native Apple Silicon. The native runner includes `reference-analysis-math.mjs`, `reference-analysis-ui.mjs`, `index-chart-ui.mjs` and `chart-menu-ui.mjs`. UI tests use disposable profiles and save screenshots under `test-results/`.
- The fixture tests exercise chart presentation without added history requests, normal timeframe shortcuts, compact search, legacy comparison removal, the Data Window, typed studies, local alerts, and index chart selection and restart. The existing Watchlist race, drawing persistence, fullscreen, warm restore and Grid budget checks remain in the complete suite.
- Screenshot filename prefixes refer to the video minute and second. The checked-in source contains neither frame captures nor fixture results. Native Windows verification and the intermittent Electron/macOS fullscreen and focus issue remain open.

## Module A1 · HLC Area

Select **Chart type → Area → HLC Area**. Each provider observation contributes its original timestamp, High, Low and Close. One custom price series connects adjacent Highs and returns along the Lows to fill the band at 25% opacity. A two-pixel line connects the Closes in the active appearance's up color. An isolated observation draws a narrow High–Low range and a Close mark. A flat observation retains its Close mark.

The chart supplies the horizontal coordinates and active price-scale conversion. The High and Low bound autoscaling and the Close provides the last-price value. Missing logical observations interrupt the band and line. A market closure with adjacent logical bars follows GMT's ordinary compressed time axis. The renderer adds no timestamps. Replay uses the visible prefix and streaming revises or appends the provider candle through the normal series update path.

Chart panes save the style as `hlc-area`. The Data Window, crosshair OHLC, drawings, Volume and studies use the original candles. The band and line share one scale, one price label and one series lifecycle.

### Module A2 · Volume Candles

The reference recording at 01:07 shows the Volume Candles menu entry after Hollow Candles. Its width algorithm is not visible. The published chart convention uses body width for volume and keeps the candle's original OHLC geometry. [TradingView's Volume Candles description](https://www.tradingview.com/blog/en/new-chart-type-volume-candles-43863/)

GMT keeps one fixed time slot per original candle. For a reported nonnegative volume V, M is the largest finite positive volume in this candle and its preceding 19 observations. Body width is 18% + 67% × V/M of the slot, using a ratio of zero when M is zero. A minimum of one device pixel applies where the slot allows it, capped at 85% of the slot. Zero volume draws the minimum body. Missing, negative or nonfinite volume draws an OHLC stem with left Open and right Close ticks. A doji retains a one-device-pixel price mark. Up/down body, border and wick colors follow chart appearance.

Panning and zooming change slot geometry, not the volume reference. Replay uses only candles through the selected time. Appending or revising the current candle recalculates its width using the latest reported volume. A large spike can compress the following 19 widths. On instruments without reported volume, only the OHLC ticks appear. Original OHLCV and timestamps remain the inputs to studies, alerts, drawings and inspection.

## Fixed-reversal Kagi on provider time

Select **Calculated → Kagi**. Under **Chart settings → Symbol**, set a finite positive reversal amount in price units. It defaults to 1 and is saved independently for each pane. Changing it recalculates the loaded history.

The first completed Close seeds an undirected, thin (Yin) line. The first different Close sets the direction. A new extreme extends the leg. A counter-move equal to or greater than the reversal amount starts the opposite leg at the old extreme. An up-leg ending in reversal records a shoulder, and a down-leg ending in reversal records a waist. Smaller counter-moves hold the existing level. Reversal distance uses exact integer arithmetic over the decimal representations of the provider numbers.

With reversal 2, closes **100 → 104 → 101 → 108 → 97** illustrate the two thickness changes. The first reversal records shoulder 104 and stays thin. The next records waist 101. On the rise to 108, 101–104 stays thin and 104–108 becomes thick (Yang). On the fall to 97, 108–101 stays thick and 101–97 becomes thin. Touching a shoulder or waist retains the previous thickness until a Close passes it.

Each candle keeps its provider timestamp. A horizontal connector carries the previous confirmed level and thickness to the next confirmed observation. Vertical moves and any split at a threshold share that observation’s timestamp. This time-aligned view describes completed closes. Intrabar price order and an independent Kagi event axis cannot be inferred from it. The raw OHLCV remains visible in the header and Data Window and supplies studies, Volume, alerts and drawing coordinates.

A completion flag, a known interval end reached at fetch time, or a subsequent interval can confirm a historical close. A partial aggregate, an explicitly forming candle or insufficient completion evidence holds the projection at its confirmed prefix. A reconciled revision recomputes the affected history. Replay uses only its available prefix. Each candle produces at most one connector and two vertical portions. Inputs over 100,000 candles or with invalid timestamp order or nonfinite confirmed closes return an explicit error.

## Fixed-size Renko on provider time

Select **Calculated → Renko**. In **Chart settings → Symbol**, apply a positive finite brick size in instrument price units. New and older workspaces default to **1**. GMT saves each pane’s size across changes of chart style, timeframe, symbol and application restart. The first completed close in the loaded range seeds the grid without drawing a brick. Changing the history start may change the seed. Changing the symbol or timeframe supplies a different sequence of closes. Changing the size rebuilds the projection from the same loaded candles.

A close at least one full step above or below the seed establishes direction. Continuation prints every crossed whole step. Reversal must reach two full steps from the last brick close. The first reverse brick opens one step back and ends two steps back. With a seed of 100 and size 2, a close of 106 produces 100–102, 102–104 and 104–106. A subsequent close of 104 produces no brick. A close of 102 then produces the reverse brick 104–102. Comparisons use exact integer arithmetic on the canonical decimals of the provider numbers. Display precision follows the instrument.

All bricks confirmed by one close share its actual provider time and stack vertically. A candle with no bricks still occupies its normal time slot. Bricks describe calculated levels crossed by observed closes. Historical OHLCV, crosshair readings, price labels, drawings, indicators and replay all retain provider coordinates. GMT cannot recover an intrabar sequence from a closing price. Chart Grid keeps its independent candle previews.

A provider completion flag confirms the close. For historical rows without a completion flag, a verified interval end reached at fetch time or a subsequent candle past the interval confirms the close. An explicitly forming live candle followed by another interval holds the confirmed Renko sequence until a final revision or a reconciled snapshot arrives. The last candle with unknown completion stays pending. Explicitly partial aggregates are excluded. Replay only processes its available prefix. Changes to a forming candle add no confirmed bricks. A corrected close replaces the prior projection at that candle. A request exceeding 100,000 candles or 50,000 bricks, or a price increment indistinguishable at renderer precision, clears the brick series and shows an actionable error.

## Indicator settings

Inputs edits the calculation for one instance. Style controls its outputs and displayed precision. Visibility limits chart display to selected intervals. Ordinary studies use the chart interval. Session and benchmark settings continue to use each study's existing reference rules. Offset, smoothing and completed-bar options are available only in studies that define them.

The timeframe rules support minutes (1–59), hours (1–23), days (1–6), weeks (1–4), months (1–6) and the yearly chart. Bounds are inclusive and use the chart interval unit. An endpoint can be between registered intervals. Hidden plots leave the instance in the Object Tree. The Data Window explains an excluded study and the chart legend omits its readings. Analytical rules continue to evaluate their configured inputs.

OK applies a valid draft. Cancel, the close button and Escape discard pending instance edits. Reset settings restores factory values in the draft. Save as default explicitly stores a validated template for future additions to this workspace. Cancel leaves that separately saved template in place. Existing instances and presets retain their settings and IDs. Volume has one instance per pane. Recipe and Pine settings are scoped to the applied instance. Edit a Pine definition in its existing editor.

Historical Volatility uses the trailing standard deviation of the selected returns multiplied by 100 and the square root of the annualization factor. Defaults use logarithmic returns, sample deviation and a factor of one. Population mode divides by n. Sample mode divides by n−1. Sessions and crypto scale by bars per year on the selected interval. Custom mode accepts an explicit annual bar count. Unavailable returns leave gaps. Flat RSI is 50 after warm-up. Flat Chande Momentum and zero-range raw Stochastic RSI are zero after warm-up.

VWAP continues to accumulate price times volume divided by cumulative volume inside the existing session, week or month anchor. Each of three independently enabled band pairs adds and subtracts its multiplier times the volume-weighted population deviation. Multipliers must be finite, positive and at most 20. The defaults are 1, 2 and 3 with all pairs disabled. Centerline, weights, relative mean and centered second moment update in a single pass. Centering around the first positive-weight price improves precision. Missing volume invalidates the rest of an anchor. A zero weight leaves prior values intact. Prices 10 and 20 with weights 1 and 3 produce center 17.5, variance 18.75 and one-deviation bands 13.169872981 and 21.830127019. Workspace records without band or presentation preferences retain the previous appearance.
