# Stockfish.js attribution and source

Hey Bud's browser engine integration uses Stockfish.js 19.0.2, specifically
its Stockfish 19 Lite single-threaded WebAssembly build.

- Project: https://github.com/nmrugg/stockfish.js
- Exact release: https://github.com/nmrugg/stockfish.js/releases/tag/v19.0.2
- Browser engine assets: `stockfish-19-lite-single.js` and
  `stockfish-19-lite-single.wasm`
- Upstream Stockfish release: `sf_19`, commit `edb0d9d`
- Stockfish.js release commit: `6ab3d63`
- Lite network source reference: `sscg13:f5e5c633dd0c9c0efd1d1266f441ea5929b043c1`
- Engine license: GNU General Public License version 3 (GPL-3.0)
- The matching license text is copied into the built app at
  `/engines/Copying.txt`.

The build-time script fetches only the Lite single-threaded JS/WASM pair from
the pinned v19.0.2 GitHub release. The other engine variants are not fetched
or copied into Hey Bud's production output.

Corresponding source:
- Stockfish.js source repository and release tag above.
- Stockfish upstream source repository:
  https://github.com/official-stockfish/Stockfish/tree/edb0d9d
- Lite network source reference:
  https://github.com/nmrugg/stockfish.js/tree/v19.0.2
- The release notes identify the Lite net contribution at commit
  `f5e5c633dd0c9c0efd1d1266f441ea5929b043c1`.

Stockfish.js engine code is GPLv3; its non-engine wrapper code is MIT. Before
redistributing Hey Bud with the Stockfish engine, review GPLv3 obligations for
the combined distribution, provide the corresponding source/build materials,
and make the project's licensing decision explicit. This notice is technical
attribution, not legal advice.
