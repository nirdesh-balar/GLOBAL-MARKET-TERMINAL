# Working on GLOBAL MARKET TERMINAL

The official shared repository is `nirdesh-balar/GLOBAL-MARKET-TERMINAL`. Start with [the project map](docs/CODEX_PROJECT_MAP.md), then follow the affected renderer, Electron, or backend paths. Use [the development log](docs/CODEX_CHANGELOG.md) to locate prior decisions and baseline results.

- On the maintainer's Mac, use `~/Projects/GLOBAL-MARKET-TERMINAL` as the permanent development checkout. Keep dependencies, test evidence, and candidate outputs local and ignored. Use a disposable profile for automated launches.

## Changes and validation

- Develop and verify on native macOS arm64 first. Keep Windows x64 on the same source and isolate platform differences in existing adapters, native integrations, and packaging configurations.
- Preserve chart layouts and synchronization, indicators, drawings, replay, watchlists, screeners, alerts, themes, window controls, process lifecycle, and persisted profiles. Reuse existing models and boundaries, and test changed behavior through its normal entry points with isolated fixtures and temporary profiles.
- Keep market data read-only. Route crypto through official Hyperliquid spot/perpetual identities and ordinary non-crypto history through Yahoo Finance. Keep NSE directory metadata and explicit archive imports on their existing paths. Preserve provider identity, request budgets and in-memory candle storage. Provider policy, execution capabilities, application identity and update-channel changes require an explicit requirement.
- Use Node 22.19.0 and a native Python 3.11 virtual environment with the repository lockfiles. Run `npm ci`, `npm run build`, `npm test`, and direct pytest with official directory fixtures. Run `npm run test:platform`, `npm run test:package:config`, `npm run test:release`, and `node scripts/version-consistency-test.mjs`. Run the macOS numerical and UI suites on Apple Silicon. See [testing](docs/TESTING.md) for native evidence requirements.
- Record the tested SHA, actual counts, fixture scope, and pre-existing failures. Current macOS fixture tests and Windows configuration assertions support shared development. Record open Windows work and the required native commands in [Windows pending](docs/WINDOWS_PENDING.md).

## Owner Electron review

From Module B1 onward, finish automated checks and disposable-process cleanup, then verify the worktree, commit and tree. Use the normal non-production development profile with Yahoo Finance and Hyperliquid. Clear fixture and automated-test environment flags. Keep the installed application and GMT-Latest launcher separate.

Keep the owner's active application, window and macOS Space in place throughout launch, refresh, screenshots and readiness checks. This includes Chrome in a fullscreen Space. The owner switches to GMT manually. Avoid foreground activation, `app.focus({steal: true})`, `window.focus()`, AppleScript activation, debugger `Page.bringToFront`, synthetic clicks and Space-switch shortcuts. Restoring focus after taking it also disrupts the owner. Automated native focus, fullscreen and Escape assertions and production launch behavior keep their original contracts.

First check the existing review session's source, profile, backend and window passively. Reuse the correct running session. Coordinate a handoff for a different checkout or unsaved work. For a fresh macOS review, run the following from the verified worktree in a background command session. Check that the development port is available first. Use the worktree's locked binaries.

```zsh
node scripts/build-electron.mjs || exit 1
review_log=$(mktemp -t gmt-owner-review) || exit 1
print -r -- "Review log: $review_log"
./node_modules/.bin/vite --config desktop/vite.config.ts --strictPort &
vite_pid=$!
trap 'kill "$vite_pid" 2>/dev/null || true' EXIT
# Wait for this Vite server to serve the renderer before launching Electron.
for attempt in {1..100}; do
  kill -0 "$vite_pid" 2>/dev/null || exit 1
  curl -fsS http://127.0.0.1:5173/ >/dev/null 2>&1 && break
  sleep 0.1
done
kill -0 "$vite_pid" 2>/dev/null && curl -fsS http://127.0.0.1:5173/ >/dev/null || exit 1
/usr/bin/open -g -n -W -a "$PWD/node_modules/electron/dist/Electron.app" \
  --stdout "$review_log" --stderr "$review_log" --env IMT_DEV=1 --args "$PWD" --gmt-owner-review
```

The owner-review launch uses macOS Launch Services in background mode. Create its BrowserWindow hidden and call `showInactive()` when ready. On revisions without background launch support, use an already verified inactive session or report the limitation. Check authenticated backend health and a loaded, available Electron window by PID without selecting it. A window on another Space is available for review. Foreground or keyboard focus is not a review acceptance condition.

Leave Electron, its backend and the development server running. Report their status separately from test cleanup. After owner feedback, refresh the verified source using the same background procedure. Obtain separate owner approval before GitHub integration.

## Source and releases

- Check the working tree, branch, official remote and remote `main` before work. Preserve local changes and history. Use a task branch, review the full diff, and keep credentials, profiles, market snapshots, test output and binaries out of source. Push to the official repository and integrate through the permitted pull request and CI workflow.
- Keep the product SemVer aligned across `package.json`, `package-lock.json`, `desktop/src/brand.ts` and backend `/health`. Treat API version, Mac bundle versions and release channel as separate compatibility surfaces. Use a unique candidate output path with a source SHA and checksums.
- Use the [Mac release status](docs/MAC_RELEASE_STATUS.md) and [release gates](docs/RELEASING.md) before packaging, promotion or installation. Preview installation with the exact bundle, version, source SHA, target, and rollback plan. Obtain approval before changing Applications. Protect profiles and keep the current verified artifact set and a verified rollback set when available. Preview cleanup and obtain itemized approval before moving or removing anything. Source integration, local installation, and binary publication have separate approvals.
- For each accepted change, update the applicable records and report branch, SHA, remote and `main` status, tests, Mac release status and Windows validation status.
