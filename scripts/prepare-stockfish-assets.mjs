import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const outputDirectory = join(process.cwd(), 'public', 'engines');
const releaseBase = 'https://github.com/nmrugg/stockfish.js/releases/download/v19.0.2';
const assets = [
  { name: 'stockfish-19-lite-single.js', bytes: 28_360, url: `${releaseBase}/stockfish-19-lite-single.js` },
  { name: 'stockfish-19-lite-single.wasm', bytes: 1_845_971, url: `${releaseBase}/stockfish-19-lite-single.wasm` },
  {
    name: 'Copying.txt',
    url: 'https://raw.githubusercontent.com/nmrugg/stockfish.js/v19.0.2/Copying.txt',
  },
];

await mkdir(outputDirectory, { recursive: true });

for (const asset of assets) {
  const destination = join(outputDirectory, asset.name);
  try {
    const existing = await stat(destination);
    if (asset.bytes === undefined || existing.size === asset.bytes) continue;
  } catch {
    // Missing assets are fetched below.
  }

  const response = await fetch(asset.url, { redirect: 'follow' });
  if (!response.ok) {
    throw new Error(`Could not fetch ${asset.name}: HTTP ${response.status}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (asset.bytes !== undefined && bytes.length !== asset.bytes) {
    throw new Error(
      `Unexpected size for ${asset.name}: received ${bytes.length}, expected ${asset.bytes}.`,
    );
  }
  await writeFile(destination, bytes);
  console.log(`Prepared ${asset.name} (${bytes.length.toLocaleString()} bytes).`);
}

console.log('Stockfish 19 Lite single-threaded assets are ready.');
