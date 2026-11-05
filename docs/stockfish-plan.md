# Stockfish Integration Plan (Phase 2 design — NOT implemented)

Status: design only. No Stockfish code, dependency, or asset is included in
this phase. The custom engine (`src/engine/search.ts`) remains the only
engine powering bots, Coach, and exploration.

## 1. Engine adapter interface (custom + Stockfish coexist)

Add a narrow `ChessEngine` interface over the two existing call shapes
(`analyze` full-window scores, `play` best move) so callers never know which
engine answers. `CustomEngine` wraps the existing worker protocol in
`chessEngine.worker.ts` (already message-based with a `fen` echo + watchdog
in `coach/analysis.ts`). `StockfishEngine` (new) wraps a Stockfish WASM
worker behind the same interface, translating from UCI `info`/`bestmove`
lines. `coach/analysis.ts` takes a `ChessEngine` instead of a raw `Worker`;
bot play in `App.tsx` keeps calling `CustomEngine` unless the user picks
Stockfish for analysis. Existing bot levels (incl. Maximus) are untouched.


## 2. Compatible build + licensing (verified facts)

- Verified (official Stockfish developer docs): Stockfish is GPLv3. When you
  distribute it you "MUST always include the license and the full source code
  (or a pointer to where the source code can be found) to generate the exact
  binary you are distributing". Distributing alongside a proprietary program
  is allowed only when the two "communicate at arm's length".
- Verified (nmrugg/stockfish.js, Stockfish 19): recommended web package is the

## 3. Worker lifecycle, UCI, cancellation, stale results

- One dedicated `stockfish.worker.ts`, separate from the custom engine worker.
  Lazy-init on first selection, `uci` handshake with timeout, `quit` plus
  `terminate()` on dispose or engine switch.
- Per analysis: `position fen <fen>` then `go movetime <ms>`; parse
  `info depth ... score cp|mate ... pv ...` for progress and `bestmove` for
  the answer. Never start a new search while one runs; always `stop` first
  (the historical lichess WASM port "can hang when UCI protocol is misused").
- Stale handling reuses the existing FEN-echo pattern in `requestAnalysis`
  plus a per-engine monotonic request id, so a late Stockfish `bestmove` can
  never overwrite a newer custom-engine result. Cancel via `stop`, listener
  removal, and the existing 15s watchdog. Assumption: `info` line shapes vary

## 4. Offline packaging + browser requirements (verified facts)

- Verified: single-threaded WASM needs no special headers and runs on all
  modern browsers plus Node. Multi-threaded WASM additionally requires
  top-level `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: require-corp` plus SharedArrayBuffer support
  (verified via lichess stockfish.wasm requirements).
- Plan: vendor the two lite-single files into `public/engines/` so Vite copies
  them to `dist/` and the app stays offline-first (no CDN). Avoid
  multi-threaded builds unless COOP/COEP control is confirmed. Cap Hash at
  32-64MB, Threads fixed at 1, analysis movetime at most 1500ms to match the
  current coach budget.


## 5. UI selection without replacing bot levels

- Settings gains an "Analysis engine" radio: built-in default vs Stockfish 19
  lite (downloaded on first use). The bot opponent list (Pip through Maximus)
  is unchanged; Stockfish never appears as a bot in Phase 2.
- First selection shows download size plus license note, then lazy-loads the
  WASM. Switching engines cancels in-flight analysis and re-runs the report.
  The custom engine stays available offline with graceful fallback.

## 6. Keeping custom engine, Maximus, and Coach working

- `search.ts` plus `chessEngine.worker.ts` stay frozen as the gameplay path;
  the adapter defaults to the custom engine until the user opts in.
- Maximus (level 8: depth 3, noise 0, blunder 0, 1800ms) keeps calling
  `playSearch` with the modified config. No Stockfish fallback for bot moves.
- Coach grading thresholds (CPL bands, mate thresholds) are engine-agnostic,
  but Stockfish scores must be clamped to the same centipawn scale before
  grading, with mate mapped to the same mate-score band.

## 7. Testing and benchmarking Stockfish vs custom

- Unit: adapter contract tests (stale-response rejection, cancel-during-search,
  malformed-info resilience) with a fake UCI peer, no WASM needed in CI.
- Benchmark: reuse the `BENCH_CASES` FENs in a manual `stockfish.bench`
  script comparing best-move agreement and depth at equal movetime. Expect
  near-zero agreement beyond tactics; the point is calibration, not parity.
- Game testing: no Elo claim without a real match harness. Phase 1 position
  stands: faster nodes do not prove stronger play.

## 8. Resource use and safe defaults

- Historical caps for the old threaded port were hash 1024MB and 32 threads,
  with advice to check device memory and core count. For Hey Bud propose
  Threads=1 (build-fixed), Hash=32MB, Movetime=800ms default with 1500ms max,
  one concurrent analysis, worker terminated when the report closes. These
  mirror the current 1500ms coach budget and keep a modest laptop responsive.
  Assumption: validate with the Performance panel during Phase 2 prototyping.

  by build, so parse defensively with fallback to `bestmove` only.

  lite single-threaded WASM build (about 1.6MB, no special setup).
  Full-strength builds are about 94MB and multi-threaded builds need special
  headers (see section 4).
- Plan: ship lite-single in a worker over UCI only, add a license and
  attribution surface before distributing. Assumption (flagged): confirm exact
  GPL interpretation in legal review.
