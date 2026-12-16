# GMT Pine-compatible Editor

Open **Indicators → My Scripts → New Script** to keep the editor beside the active chart. Verify displays a line and column for unsupported syntax. Save makes a local revision, Save As creates another script, and Add to Chart uses the saved source. An edit to a saved script updates its existing chart instances on the latest revision. Older revisions can be opened for inspection and saved as a new revision. The chart legend and pane controls manage instance visibility and removal. The editor keeps the chart visible and supports vertical and horizontal source scrolling, line numbers, syntax highlighting, native text undo and indentation with Command+] or Control+].

Start typing a function, source, color, plot style or previously declared name to get suggestions. Press **Ctrl+Space** to open the list manually. Move with the arrow keys and accept with **Tab** or **Enter**. **Escape** dismisses the list. Select a verification error to jump to its token. **Command/Ctrl+Enter** verifies and **Command/Ctrl+S** saves.

Use **Import Pine source** in the header to select one local UTF-8 `.pine` or `.txt` file. GMT verifies it before opening a new draft. You can keep or discard previous unsaved edits. Cancelled selections and invalid files leave the current source intact. **Export Pine source** saves the editor text, including unsaved changes, without instance overrides, workspace data or history. Neither action gives the program any file operations.

## Supported source

| Area | GMT indicator subset |
| --- | --- |
| Declaration | `indicator()` for versions 5 and 6, or `study()` for version 4. The default version is 6. The accepted arguments are `title`, `shorttitle` and `overlay`. Version 4 also accepts unqualified study and math calls, legacy typed `input()` and visual `transp`. |
| Data and expressions | Chart OHLCV, `hl2`, `hlc3`, `ohlc4`, `hlcc4`, `time` in milliseconds, zero-based `bar_index`, immutable variables, arithmetic, comparison, Boolean operators, ternaries, `na`, `na()` and numeric `nz()`. History references such as `close[2]` and `ta.ema(close, 9)[1]` take one constant integer offset from 0 to 5,000. Missing history produces a gap. |
| Inputs | `input.int`, `input.float`, `input.source`, `input.bool`, `input.color`, `input.string` and inferred `input`. Numeric inputs accept inclusive bounds and a positive step for editing. Source inputs select OHLCV or derived prices. Strings have a 128-character limit. |
| Math | `math.pi` and `math.e`. Unary functions include `abs`, `ceil`, `floor`, `round`, `sqrt`, `log`, `log10`, `exp`, `sign`, `sin`, `cos`, `tan`, `asin`, `acos` and `atan`. Two-argument functions include `min`, `max`, `avg` and `pow`. Use the `math.` prefix, including `math.sum(source, length)` for rolling sums. Nonfinite results become gaps. |
| Studies | `ta.sma`, `ta.ema`, `ta.wma`, `ta.rma`, `ta.rsi`, `ta.tr`, `ta.atr`, `ta.highest`, `ta.lowest`, `ta.stdev`, `ta.variance`, `ta.change`, `ta.mom`, `ta.roc`, `ta.cum`, `ta.barssince`, `ta.cross`, `ta.crossover` and `ta.crossunder`. Lengths are constant integers from 1 to 500. EMA starts at the first valid value. RMA and ATR use an arithmetic seed followed by Wilder smoothing. Moving and rolling windows count valid observations and leave missing observations as gaps. Standard deviation and variance use population estimates unless `biased=false`. |
| Functions | Up to 12 single-expression definitions using `=>` and up to eight parameters each. Untyped parameters are numeric. The subset accepts `float` and `int` as numeric annotations, along with `bool`, `color` and `string`. Only prior definitions and immutable values are in scope. Calls expand into fixed operations with bounds on depth, token visits and nodes. |
| Visuals | Up to eight `plot()` or `hline()` calls and four conditional `fill()` calls. Named and hex colors, `color.new()`, line widths 1–4, `plot.style_line`, `plot.style_stepline`, `plot.style_circles`, `plot.style_histogram` and `plot.style_columns` are supported. Histograms and columns share the chart's native zero-based histogram renderer. Levels support solid, dotted and dashed `linestyle`. Fills connect two plots or two horizontal levels by linear segments. |

### Example

```pinescript
//@version=6
indicator("Range swing")
period = input.int(14, "Length", minval=2, maxval=500)
show = input.bool(true, "Show changes")
up = input.color(color.teal, "Up color")
delta(x) => x - x[1]
swing = delta(ta.rma(close, period))
plot(show ? swing : na, "Swing", swing >= 0 ? up : color.red, style=plot.style_histogram)
hline(0, "Zero", linestyle=hline.style_dotted)
```

Open the applied study's **Inputs** tab to change its parameters on a single chart. **Defaults → Reset settings** restores source values. Saving a new script revision retains overrides when declarations remain identical and the overrides still compile. Changing input declarations or invalidating their values restores defaults. The first 112 declarations can be edited, subject to the overall calculation budget.

GMT only evaluates the subset described above. It excludes arrays, maps, recursion, mutable state, statement blocks, loops, imported libraries, cross-symbol requests, alerts, strategies and order calls. GMT local analytical alerts remain available separately. [Pine v4 to v5 migration](https://www.tradingview.com/pine-script-docs/migration-guides/to-pine-version-5/) · [Pine fills](https://www.tradingview.com/pine-script-docs/visuals/fills/)

## Storage and execution

The authenticated local workspace stores up to 20 scripts with their latest five revisions. Chart instances store the script ID, name, visibility, optional input overrides and presentation settings. Each chart supports three total local studies, including legacy typed instances. The parser accepts 8,192 characters, 1,200 tokens, 24 levels of parentheses or brackets and 112 calculation nodes. Function expansion allows eight nested calls and the compiler visits at most 6,000 tokens including expansion.

Calculations use up to the latest 8,000 candles from the visible chart history. Replay passes only the frozen prefix through the selected candle. The first available historical references and recursive seeds depend on the beginning of this window. Calculations never request more history. Source cannot access files, networks, operating-system commands, accounts or execution APIs.

Legacy typed scripts keep their original records, revisions and existing chart and alert behavior. A typed indicator can be opened as an editable source draft and saved separately. The historical typed EMA uses an SMA seed, so converted source can differ during warm-up. Existing installations and profiles need no destructive migration.

## Reference review and acceptance

| Recording | Observed | GMT workflow |
| --- | --- | --- |
| 09:54:20, 00:00–00:17 | Left navigation switches between personal lists and Technicals. Overlays and Oscillators change the visible results. | Dedicated left navigation and a single filter row inside Technicals. Active indicator management opens separately in the same dialog. |
| 09:54:20, 00:20–00:42 | My Scripts lists Hilega-Milega. The reference also shows Strategies and Libraries tabs. | My Scripts lists local indicator source and recoverable legacy records with no strategy or marketplace menu. |
| 09:55:17, 00:27–00:39 | Favorites and Technicals display compact list rows and star controls. | GMT retains its 69 built-in studies and shows favorites and recent items in the same list layout. |
| 09:55:17, 00:43–00:59 | The ChartScript editor opens alongside the chart. Verify, Save, Add to Chart and a Save dialog are visible. | GMT's independent Pine subset editor verifies source, saves revisions, and uses chart data to draw saved plots and fills. |

`scripts/pine-study-fixture.mjs` is an original acceptance script based on the supplied Hilega-Milega behavior. It uses RSI 9, EMA 3, WMA 21, a level at 50 and conditional red/aqua fill in a separate pane. `scripts/pine-study-math.mjs` checks all 330 bars against independent calculations. `scripts/pine-workspace-ui.mjs` checks actual chart pixels, source diagnostics, save/apply, revision updates, restart, chart instance removal and zero additional historical requests from presentation and script operations.

`scripts/pine-advanced-math.mjs` checks rolling, crossing and smoothing calculations, history, pure functions, validation, security limits, completion and backwards compatibility. `scripts/pine-advanced-ui.mjs` exercises the native renderer with a disposable profile, including the editor, dialog-selected source transfer via test file selections, input validation, per-point colors, history and replay cutoffs, unchanged request counters and restart.
