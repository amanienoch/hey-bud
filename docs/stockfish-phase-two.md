# Phase 2 — Stockfish Lite Integration

Status: implementation complete on `feat/stockfish-lite-phase-two`, stacked on Phase 1. CI passed; manual browser validation remains.

## Pinned runtime

- Engine: Stockfish 19 Lite, single-threaded WebAssembly.
- Browser wrapper: Stockfish.js `19.0.2`.
- Upstream Stockfish release: `sf_19` (official Stockfish commit `edb0d9d`).
- Browser package release: `nmrugg/stockfish.js` tag `v19.0.2` (release commit `6ab3d63`).
- Runtime assets: `stockfish-19-lite-single.js` and
  `stockfish-19-lite-single.wasm` only.
- The Lite single-threaded build is approximately 1.7 MB and does not require
  SharedArrayBuffer, COOP, or COEP headers. The other engine variants
  are not downloaded or copied into the application output.

The release URL is pinned exactly. A build-time preparation script downloads
only the two Lite assets (and license text) into `public/engines/`, checking
the published byte sizes. It does not install the npm package, so the other
large Stockfish variants are never downloaded. Once prepared, the app does not
contact a CDN at runtime.

## Architecture

- `StockfishLiteAdapter` implements the provider-neutral `ChessEngine`
  interface.
- One adapter instance owns one classic Web Worker. The EngineManager already
  creates distinct gameplay and analysis instances.
- UCI is private to the adapter. UI, game logic, and Coach consume normalized
  engine types.
- The adapter performs `uci` / `uciok`, option setup, and `isready` /
  `readyok` handshakes before searches.
- Searches are single-flight per worker. Cancellation sends `stop`, settles
  the request once, and stale output cannot satisfy a later request.
- Worker failures/timeouts terminate the broken worker so a later request can
  initialize a clean instance.
- Every FEN/history pair is strictly replay-validated. When history is
  supplied, UCI receives the base FEN and complete UCI move list so repetition
  context is preserved.
- Best moves are checked with chess.js before returning to the game layer.

## Gameplay migration

- Pip through Raptor remain on the custom engine.
- Maximus (level 8) moves to Stockfish Lite.
- Existing retry/recovery policy and final legal-move guard remain active.
- The old custom level-8 search profile remains available to its existing tests
  and as a future fallback choice, but Maximus does not silently fall back to
  it if Stockfish Lite fails.

## Coach scoring

Stockfish UCI scores are from the root side-to-move perspective, matching the
custom engine's analysis convention. Centipawns are kept in centipawns; mate
scores are mapped into the existing ±90,000 mate-score band.

Stockfish's normal single-PV result does not contain a score for every legal
root move. To preserve Coach centipawn-loss accuracy without forcing a large
MultiPV search, the common analysis request supports optional root
`searchMoves`. Coach first gets the unrestricted best score, then requests a
constrained search for the played move when that move is not already in the
returned lines. The custom engine continues using its existing all-root-moves
analysis result.

Reports record provider ID and exact engine version. Cache schema is bumped so
reports from the previous scoring contract are not reused.

## Licensing and source

Stockfish.js engine code is GPLv3. The exact release is pinned and its
`Copying.txt` license is downloaded into the generated public engine directory.
The project documents the upstream source and build references. Distribution
of the combined Hey Bud application with this GPL engine requires a deliberate
license/compliance review before release; this integration is not a legal
opinion.

## Validation gates

- Adapter tests: UCI handshake, legal best move, analysis parsing, mate score,
  PV/SAN conversion, constrained search, cancellation, timeout, crash and
  disposal.
- Provider tests: only Maximus selects Lite; Pip–Raptor remain custom;
  Full remains unavailable and cannot silently downgrade.
- Existing recovery and Maximus Maximum tests remain green.
- CI: TypeScript/Vite production build and complete Vitest suite.
- Manual browser validation remains required for first-run WASM loading,
  offline reload, gameplay, Coach, Practice Mistakes, review continuation,
  and worker cleanup.
