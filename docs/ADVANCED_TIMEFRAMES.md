# A9 chart intervals

Open the existing interval menu, choose **Add custom interval**, enter a count and unit, then select the new interval for the active chart. The star controls quick access. The menu holds up to 16 additional intervals. Up to ten shortcuts fit in the toolbar. Delete an interval after switching every pane that uses it, including hidden panes. A favorite can be removed while its chart is open.

Workspace saves check the selected interval in all eight saved panes, including panes hidden by the current layout. You can switch the last dependent pane and remove its custom interval in one save. An invalid save returns HTTP 422 with the chart pane number and interval, and leaves the saved workspace intact.

An older profile may open with a pane still using a custom interval absent from the menu. Opening the profile preserves its data. To repair it, explicitly add the interval again, or show the affected pane and choose a registered interval. Repeat for each affected pane and save. Unstarring an interval only removes its shortcut.

## Provider capability matrix

| Requested interval | Yahoo Finance source | Hyperliquid source |
|---|---|---|
| Existing 1m, 5m, 15m, 30m, 1h, 1d, 1w, 1M | Native Yahoo intervals, including 60m, 1wk and 1mo | Native, including epoch weeks and fixed 30-day 1M |
| Existing 4h | Session aggregation from 15m | Native |
| Existing 1Y | Calendar years from Yahoo monthly bars | Unsupported by the native history route |
| 2m | Native 2m with matching provider metadata | 1m |
| 3m | 1m | Native 3m |
| 10m, 20m | 5m | 5m |
| 45m | 15m | 15m |
| 2h, 8h, 12h | 1h | Native |
| 3h, 6h | 1h | 1h |
| 2d, 3d | Unavailable. A stable exchange trading-day ordinal is required. | 1d for 2d, native for 3d |
| 2w, 3M, 6M | Daily bars plus verified exchange calendar | UTC daily bars |

The full count range is 1–59 minutes, 1–23 hours, 1–6 days, 1–4 weeks and 1, 2, 3, 4 or 6 months. The original 1Y remains selectable. Lowercase m means minute and uppercase M means month. Native intervals take precedence. Other minute intervals use the largest exact divisor among 15m, 5m and 1m. Other hours use 1h. Multi-day, multi-week and calendar-month intervals use 1d. The provider and session restrictions in the table apply throughout these ranges. Tick and second inputs are unavailable.

Yahoo requests in GMT use 7 days for 1m, 60 days for 2m/5m/15m/30m and 730 days for hourly source bars. Daily and longer sources request the maximum available period subject to the existing adapter's advertised-range handling. These are request bounds. Actual coverage varies by symbol and provider. Data details displays the available source endpoints and retrieval time. [Yahoo historical data](https://help.yahoo.com/kb/SLN28287.html) · [Pinned adapter API family](https://ranaroussi.github.io/yfinance/reference/api/yfinance.PriceHistory.history.html)

Hyperliquid supplies up to 5,000 recent native source candles. A derived 10m chart built from 5m bars can therefore contain at most about 2,500 complete bars. Missing periods further reduce coverage. [Official candle snapshot and supported intervals](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)

## Candle boundaries and delivery

- Exchange intraday groups start at the exchange-local opening or at the reopening following a verified break. Published calendars account for DST, holidays and shortened sessions. Where a published calendar is unavailable, covered Yahoo regular periods are accepted only for continuous-session NSE, BSE, NYSE or NASDAQ equities, ETFs and indices. Unknown boundaries or off-grid source candles produce an explicit error.
- Crypto intraday groups start at UTC midnight. Multi-day and multi-week crypto groups are anchored to 1 January 1970. Exchange multi-week groups start on Mondays from 5 January 1970. Multi-month groups start on the first day of their calendar group counted from January. Native Hyperliquid 1M keeps its provider-defined 30-day boundaries.
- Output timestamps identify bucket starts. Exchange daily source dates use UTC-midnight trading-date labels. The open and close use the first and last available constituent. High and low use observed extremes. Valid volumes are summed using decimal arithmetic. Any absent constituent volume makes the reported sum unavailable. Missing price slots mark the bar partial. Entirely empty buckets produce no candle.
- A closed, shortened final session bucket can be complete. Every expected opening must be present, all constituents must be complete, and the source retrieval time must reach the bucket end. Later edits to source rows are included on a subsequent historical refresh. Historical filtering follows aggregation so changing the requested date range cannot change bucket anchors.
- All additional intervals use historical snapshots and manual refresh, including those with native REST data. Existing live intervals continue using their original stream/refresh paths. Additional intervals share source-cache ownership, request throttles and stale-response handling. They do not open candle sockets. No finished live bucket is inferred from a timer.
- The selected interval supplies the OHLCV for studies, Volume, drawings, replay, Data Window and existing benchmarks. Price alerts and screeners retain their existing execution intervals. Chart Grid retains its independent interval selector. The Watchlist uses daily quotes while the main chart displays a custom interval. A saved interval with invalid syntax opens in an explicitly labelled daily recovery view. A valid interval whose market cannot supply verified data retains its selection and reports the reason.

## Roadmap

Module A8 Symbol Comparison is withdrawn from active development. Existing Relative Strength and its benchmark data remain available. P03 and the original Stage 66 dialog-opening input evidence remain open. Native Windows x64 verification is pending.
