# Stockfish Integration Plan

Status: Phase 1 architecture foundation is implemented on
`feat/engine-architecture-phase-one`. Stockfish itself is **not yet bundled or
registered**. This is deliberate: the provider contract and application
integration must be validated before adding large third-party runtime assets.

## Locked product decisions

- The bot progression remains Pip → Sprout → Rocky → Blitz → Vega → Onyx →
  Raptor → Maximus.
- Maximus is the target user-facing name for Stockfish Lite.
- Maximus Maximum is the optional Full Stockfish tier and is **Full-only**.
  It must fail clearly when Full is unavailable; it must never silently
  downgrade to Lite or the custom engine.
- The custom engine remains a supported provider and stays in use for
  Pip–Raptor. It also remains the temporary provider for Maximus until the
  Lite adapter is implemented and validated.
- All bots remain available in the UI. Bot personality is hybrid: a stable
  profile plus numeric behaviour traits.
- The bot registry is static TypeScript data. No runtime registry service or
  backend is required.

## Phase 1 architecture now in place

- `src/engine/types.ts` defines provider-neutral requests, results, engine
  identity, and the `ChessEngine` interface.
- `src/engine/customEngineAdapter.ts` adapts the existing custom gameplay
  and analysis workers to that interface.
- `src/engine/engineManager.ts` owns provider factories and worker lifetimes.
  It creates separate engine instances for gameplay and analysis so Coach work
  cannot occupy the live-play worker.
- `src/engine/engineFactory.ts` is the application composition root. It
  registers the custom engine; Stockfish providers are added in Phase 2.
- `src/engine/botRegistry.ts` is the single source for bot names, ratings,
  level, active provider, target provider, search profile, personality, and
  availability.
- The custom searcher's `LEVELS` are derived from the registry, avoiding a
  second independent set of difficulty values.
- Gameplay, Coach analysis, and Practice Mistakes now receive their custom
  engine through the manager.
- Existing worker protocol validation, request identity, legal-move checks,
  recovery, and Maximus search protections remain in place.

## Phase 2 — Stockfish Lite

1. Select and pin a specific Stockfish Lite web build and its exact source
   revision. Prefer a single-threaded WASM build to avoid COOP/COEP deployment
   requirements.
2. Add the UCI worker adapter behind `ChessEngine`; do not expose UCI to
   React components or Coach.
3. Parse `uciok`, `readyok`, `info`, and `bestmove` defensively. Enforce
   one active search per Stockfish worker; send `stop` before replacing a
   search and ignore stale request identities.
4. Normalize centipawn and mate scores into the Coach scoring convention.
   MultiPV, principal variations, depth, nodes, and elapsed time should be
   normalized into the common result model.
5. Run Lite as Maximus only after adapter, gameplay, Coach, cancellation,
   offline, memory, and browser validation passes. Update the registry's
   active provider from `custom` to `stockfish-lite` in that migration.
6. Keep the custom engine for Pip–Raptor and as a separately selectable Coach
   provider if desired.

## Phase 3 — Maximus Maximum (Full)

- Add an explicit Full download/availability state.
- The Full-only engine selection must throw or return an explicit unavailable
  state if the Full asset is absent. No automatic Lite/custom fallback.
- Cap threads and hash based on the selected build and the device budget.
- Keep Full optional; the default app must remain usable offline without it.

## Licensing and distribution gate

Stockfish is GPLv3-licensed. Before shipping any Stockfish binary or WASM
asset, pin the exact upstream source/build, include the required license and
corresponding source or a durable source pointer, and review the distribution
model. Do not add an unverified binary or rely on a CDN for the offline-first
default. This document is an engineering checklist, not legal advice.

## Validation gates

- Unit tests with a fake UCI peer: handshake timeout, malformed info, mate
  scores, stop/cancel, stale bestmove, worker crash, and reinitialization.
- Integration tests: Maximus selects Lite; Maximus Maximum selects Full only;
  unavailable Full does not downgrade.
- Regression tests: Pip–Raptor settings, review continuation, training,
  variations, exploration, clocks, and game history.
- Browser checks: offline startup, lazy loading, memory use, worker cleanup,
  and no cross-origin isolation requirement for the chosen single-thread build.
- No Elo claim without a repeatable match harness and sufficient games.
