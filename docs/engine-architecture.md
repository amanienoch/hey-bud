# Engine Architecture

## Responsibilities

The engine subsystem separates chess-engine implementations from the application
features that consume them.

- **Provider**: implements the common `ChessEngine` contract.
- **Adapter**: translates a provider's native protocol into the common contract.
- **Engine manager**: constructs, caches, cancels, and disposes provider instances.
- **Bot registry**: declares product-facing bot identity, ratings, search profiles,
  personality traits, and provider assignments.
- **Feature layer**: gameplay, Coach, Practice Mistakes, review, and exploration
  request engine work without constructing workers themselves.

## Dependency injection

The application creates one `EngineManager` at its composition root. Features
resolve the engine they need by provider ID and purpose:

```ts
const gameplayEngine = manager.resolve('custom', 'gameplay');
const analysisEngine = manager.resolve('custom', 'analysis');
```

The purpose is part of the cache key. This gives live gameplay and long-running
analysis separate worker ownership and prevents one workload from starving the
other. Components do not import a provider's worker constructor.

## Common contract

`ChessEngine` exposes:

- `identity`: stable provider ID, display name, and version.
- `play(request)`: one legal move or a terminal result.
- `analyze(request)`: normalized candidate moves, scores, depth, nodes, and
  elapsed time.
- `cancel(requestId)`: invalidate a specific outstanding request.
- `dispose()`: terminate provider-owned resources.

Every request carries a request ID, game ID, FEN, and optional reconstructable
position history. This preserves the existing stale-response and repetition
protections. Engine-specific protocols stay behind adapters.

## Bot registry

`BOT_REGISTRY` is the canonical source for bot levels and their profiles.
Custom search levels are derived from its `search` entries. Ratings are
presentation metadata, not proof of playing strength. Personality traits are
declarative for now; they do not silently alter the search algorithm.

Maximus currently remains served by the custom provider while its target
provider is Stockfish Lite. This temporary assignment is explicit so Phase 1
does not break playable Maximus before the Lite runtime is ready.

Maximus Maximum is deliberately separate from the eight-bot progression and
is marked Full-only with forbidden fallback.

## Lifecycle and cancellation

The manager caches at most one engine instance for each provider/purpose pair.
Disposal can target a provider and purpose independently. A provider must
ignore stale responses and release all owned workers when disposed.

The current custom play worker supports abort/restart through
`PlayWorkerClient`. The custom analysis adapter removes request listeners and
ignores results after cancellation. Since the existing custom search runs
synchronously inside its worker, cancellation may not interrupt the current
search immediately; terminating/replacing the worker remains the hard-stop
mechanism.

## Extension rule

A new engine must implement `ChessEngine` and be registered in
`engineFactory.ts`. Do not add provider-specific branches to React components
or Coach grading. Score normalization, UCI parsing, asset loading, licensing,
and provider-specific resource limits belong in the adapter.
