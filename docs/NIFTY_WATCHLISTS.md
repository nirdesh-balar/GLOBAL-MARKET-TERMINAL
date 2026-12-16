# Local Nifty watchlists

New profiles select Nifty 50. All 15 lists start empty. No sample members are included. Use **Watchlist options → Index memberships…** to manage the lists. To manually add stocks, create a custom list or duplicate an index. Hiding a ticker does not remove it from the index.

## Import an authorized file

1. Load the complete official NSE mainboard and SME directories in Settings. These identify instruments and do not establish index membership.
2. Select the reference index. Check the file's publisher, effective date and independently published constituent count. Use only a complete file you have permission to use. The application cannot establish licensing rights or detect an incorrect selection from an unlabeled file.
3. Supply a short source label, effective date in India and count. Choose a UTF-8 CSV up to 1 MB with unique **Symbol**, **Series** and **ISIN Code** headers. Optional **Index**, **Exchange** and **Yahoo Symbol** columns must agree. The file must identify distinct NSE Mainboard EQ constituents with one match per ISIN. Yahoo mappings are checked against directory metadata. Live quote availability is a separate check.
4. Confirm authorization and select **Validate and import**. A decrease in a variable count requires additional confirmation. A conflict, incomplete file or unresolved row leaves the prior snapshot intact. A different composition cannot overwrite the same effective date.

The local cache supports one future file per index. Auto-sync rechecks local data at startup, at least daily, when a scheduled publication becomes effective, and on a stale reconnect. Failed checks back off from one minute to one hour. **Refresh Now** checks local data even with auto-sync disabled. Supply new authorized files when composition changes. The app does not download index memberships. No data feed or redistribution rights are assumed.

## Recovery

Deleted lists stay deleted until **Restore Default Watchlists** is confirmed. Restore keeps custom lists and uses cached data where available. A missing file leaves an empty list.

For an existing profile, stage all 15 effective files. On a legacy profile without index lists, replacement includes the ten market defaults and any lists named exactly **Nifty 1** through **Nifty 5**. Review the old list names and counts before confirming **Replace legacy defaults**. The app saves a workspace backup and an independent membership and settings export with a checksum in the same local SQLite transaction. **Undo replacement** restores all replaced lists, hidden symbols and groups while retaining unrelated custom lists and later unrelated workspace changes. Rollback consumes the one-time replacement. A checksum mismatch, revision conflict, name conflict or list capacity conflict prevents the operation.

Every watchlist has a total beside its name and one continuous scroll area. Custom lists support 1,000 entries. Use the wheel, trackpad or scrollbar, or focus the list and use Home, End and arrow keys. Larger lists render only the visible rows plus six rows on each side. Quote requests follow this window. Scrolling alone does not load chart history.

Scanner limits each batch to 100 symbol and interval pairs. Use **Next batch** to continue. Processed rows include unknown, missing and failed outcomes. A cancelled batch stops continuation. Grid reports any entries beyond its 128-card limit and keeps eight active charts with at most two new history requests.
