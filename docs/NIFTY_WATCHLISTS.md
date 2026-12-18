# Local Nifty watchlists

New profiles select Nifty 50. A release must supply a reviewed offline snapshot. This development revision has no approved distribution grant, so it retains existing lists and displays missing membership explicitly on fresh profiles. No sample members are included. Use **Watchlist options → Index memberships…** to manage the lists. To manually add stocks, create a custom list or duplicate an index. Hiding a ticker does not remove it from the index.

## Reviewing list names without a feed

Fresh profiles and isolated review copies can display all 15 names with Nifty 50 selected. Pending means there are no constituents to show. The application never infers membership from the name or from the exchange directory.

For the macOS development owner review only, prepare a separate SQLite backup of the inactive development profile and stage the list metadata in a copy using a transaction. Keep flags, unrelated settings and the verified watchlist backup. Add `--gmt-nifty-review` to the background `--gmt-owner-review` launch to open the prepared GLOBAL MARKET TERMINAL Nifty Review directory. Omit the extra flag to return to the untouched development profile. The ordinary in-app migration still requires complete validated data.

## Automatic delivery and release verification

An integrator must verify data provenance, acquisition rights, redistribution, applicable name use, full counts and effective dates independently. Source-code licensing alone is insufficient. The release policy in `backend/app/nifty_delivery.py` is disabled. It accepts no URL, grant, checksum or entitlement override from a user profile or IPC. A reviewed offline grant pins the entire file and each index source. A separately permitted feed must deliver the same normalized format over HTTPS without redirects. No public website endpoint or API key is configured.

The internal `backend/resources/nifty-membership.v1.json` format uses version 1, an ISO publication date and an indices object keyed by all 15 exact IDs from `nifty.NAMES`. Each value contains name, source, independently published count, effective date or null, UTF-8 csv text and its sha256. Only use a trusted publisher's counts. Never infer them from the index name or number of input rows. Include Company Name, Symbol, Series and ISIN Code. Optional Industry or Sector is retained. An exceptional count requires external confirmation. Cross-check each security against a complete official NSE directory. Unsupported series, missing ISINs, ambiguity, conflicting dates or incomplete files block the entire update. This format is an internal contract, not a claim that a provider publishes that schema.

From the repository root, run `backend/.venv/bin/python -m backend.app.nifty_delivery` only against reviewed resources. The command verifies the pinned bytes and directory mapping in a temporary database, then reports each index's count, source, date and hash. Mac staging rechecks the copied resources. Verify the frozen resource hashes and offline startup separately on each packaged target. Development fixture passes cannot satisfy this gate.

The default check interval is 24 hours. The scheduler also handles stale reconnects and backs off after failure. Network reads run outside the workspace write queue with size and time limits. The application commits the validated publication and workspace in one transaction. A failed update retains the prior cache. User-deleted IDs stay deleted. Existing numbered lists remain user-owned. A conflicting custom list keeps its ID, members and order with a recoverable display suffix. An editable legacy favourites list with contents becomes a personal copy. Undo restores prior defaults and stops automatic replacement.

## Optional import of an authorized file

1. Load the complete official NSE mainboard and SME directories in Settings. These identify instruments and do not establish index membership.
2. Select the reference index. Check the file's publisher, effective date and independently published constituent count. Use only a complete file you have permission to use. The application cannot establish licensing rights or detect an incorrect selection from an unlabeled file.
3. Supply a short source label, effective date in India and count. Choose a UTF-8 CSV up to 1 MB with unique **Symbol**, **Series** and **ISIN Code** headers. Optional **Index**, **Exchange** and **Yahoo Symbol** columns must agree. The file must identify distinct securities with one verified match per ISIN. Mainboard EQ and the verified STLTECH BE mapping require a matching current directory row. BAGMANE, BIRET and EMBASSY are REIT units in RR. Their Yahoo tickers include the -RR.NS suffix. The application checks these supplemental identities separately because EQUITY_L omits REIT units. It rejects conflicts and unsupported series for the entire import. Live quote availability is a separate check.
4. Confirm authorization and select **Validate and import**. A decrease in a variable count requires additional confirmation. A conflict, incomplete file or unresolved row leaves the prior snapshot intact. A different composition cannot overwrite the same effective date.

The local cache supports one future file per index. Auto-sync rechecks local data at startup, at least daily, when a scheduled publication becomes effective, and on a stale reconnect. Failed checks back off from one minute to one hour. **Refresh Now** checks local data even with auto-sync disabled. Local imports work independently of the disabled remote feed.

## Security reference verification

The 16 December 2026 [NSE security master](https://nsearchives.nseindia.com/content/cm/NSE_CM_security_16122026.csv.gz) identifies the eligible normal-market series by ISIN, symbol and ElgbltyNrmlMkt. The file includes inactive series for the same ISIN. Check [NSE series definitions](https://www.nseindia.com/market-data/legend-of-series) separately from Yahoo routing. Yahoo uses its equity interface for these REIT units. Before a publication or release, revalidate the dated mappings and provider identities. A changed series requires review. These mappings provide no index membership or data license.

## Recovery

Deleted lists stay deleted until **Restore Default Watchlists** is confirmed. Restore keeps custom lists and uses cached data where available. A missing file leaves an empty list.

For manual migration, stage all 15 effective files. Replacement includes the ten market defaults. Only an explicit extra selection followed by confirmation includes **Nifty 1** through **Nifty 5**. Review the old list names and counts before confirming **Replace legacy defaults**. The app saves a workspace backup and an independent membership and settings export with a checksum in the same local SQLite transaction. **Undo replacement** restores all replaced lists, hidden symbols and groups while retaining unrelated custom lists and later unrelated workspace changes. Rollback consumes the one-time replacement. A checksum mismatch, revision conflict, name conflict or list capacity conflict prevents the operation.

Every watchlist has a total beside its name and one continuous scroll area. Custom lists support 1,000 entries. Use the wheel, trackpad or scrollbar, or focus the list and use Home, End and arrow keys. Larger lists render only the visible rows plus six rows on each side. Quote requests follow this window. Scrolling alone does not load chart history.

Scanner limits each batch to 100 symbol and interval pairs. Use **Next batch** to continue. Processed rows include unknown, missing and failed outcomes. A cancelled batch stops continuation. Grid reports any entries beyond its 128-card limit and keeps eight active charts with at most two new history requests.
