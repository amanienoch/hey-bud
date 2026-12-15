# Hey Bud ♟️

**Hey Bud** is a browser-based chess app built around one idea: chess should be fun to play, easy to review, and useful for getting better.

Play a friend locally, challenge one of the built-in bots, review a finished game, or explore a position and practise a better move. The app is designed to run in the browser without requiring an account or a backend service.

## Features

- **Play chess** — play human-vs-human on the same device or take on a computer opponent.
- **Built-in opponents** — a progression of eight bots, from **Pip** to **Maximus**, with different playing strengths.
- **Chess engines** — Pip through Raptor use Hey Bud's custom Web Worker engine; Maximus and AI Coach use Stockfish 19 Lite in a local WebAssembly worker. The Lite runtime is downloaded from the app itself, not a third-party CDN.
- **Game review** — revisit played games and inspect the moves and positions.
- **AI Coach** — get a post-game performance review with accuracy and centipawn-loss-based move grading, opening information, move comments, and a report.
- **Practice mistakes** — return to positions from a game and try to find a better continuation.
- **Position exploration** — use the analysis sandbox to experiment with moves from a selected position.
- **Local-first storage** — settings and game history are saved in the browser using local storage. No account is required.

## Tech stack

- [React](https://react.dev/) 19
- [TypeScript](https://www.typescriptlang.org/)
- [Vite](https://vite.dev/)
- [chess.js](https://github.com/jhlywa/chess.js) for chess rules and move handling
- [react-chessboard](https://github.com/Clariity/react-chessboard) for the chessboard UI
- Web Workers and WebAssembly for background engine computation
- [Vitest](https://vitest.dev/) for tests and engine benchmarks

## Getting started

### Requirements

- Node.js (a current LTS release is recommended)
- npm

### Install

Clone the repository and enter the project directory:

```bash
git clone https://github.com/amanienoch/hey-bud.git
cd hey-bud
```

Install dependencies:

```bash
npm install
```

Start the development server:

```bash
npm run dev
```

On the first development or production build, Hey Bud fetches the pinned Stockfish Lite JavaScript/WASM files and GPL license text from the Stockfish.js v19.0.2 release into `public/engines/`. These generated files are cached locally and are not downloaded again when their expected sizes match. The running app loads the engine from its own origin; it does not use a runtime CDN.

Vite will print the local address to open in your browser.

### Production build

Run the TypeScript checks and create an optimised production build:

```bash
npm run build
```

Preview the production build locally:

```bash
npm run preview
```

## Available scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server. |
| `npm run build` | Run TypeScript project checks and build the app. |
| `npm run preview` | Preview the production build locally. |
| `npm run bench:engine` | Run the engine search benchmark test. |
| `npm run bench:strength` | Run the engine strength benchmark suite. |

## How it works

Hey Bud is currently a **client-side application**:

1. React renders the interface and manages the interactive app experience.
2. `chess.js` handles legal chess moves and game-state rules.
3. The custom engine and Stockfish Lite run in dedicated Web Workers so search does not block normal interface interactions. Stockfish Lite is loaded lazily when the relevant feature is first used.
4. Game settings and saved history persist in the browser's local storage.

The app uses these local-storage keys:

- `chess.settings.v1` — saved preferences.
- `chess.history.v1` — saved game history.

Because data is stored in the browser, it is local to that browser profile and device. Clearing browser storage can remove saved settings and games. There is currently no cloud synchronisation or account-based backup.

## Project status

Hey Bud is an actively developed project. Features, bot behaviour, engine strength, and the review experience may continue to evolve.

## Contributing

Ideas, bug reports, and contributions are welcome. If you find a problem, please open an issue with:

- A clear description of what happened.
- The steps needed to reproduce it.
- What you expected to happen.
- Browser and operating-system details, where relevant.

For code changes, create a focused branch and open a pull request describing the change.

## License

Hey Bud's original application code has no project-wide license yet. The bundled Stockfish.js engine is separately licensed under GPLv3; its license is included in the built app at `/engines/Copying.txt`. See `docs/licenses/stockfish.md` before redistributing a build that includes Stockfish.

---

Built with ♟️ by [Enoch Amani](https://github.com/amanienoch).
