import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const packageRoot = join(process.cwd(), 'node_modules', 'stockfish');
const outputDirectory = join(process.cwd(), 'public', 'engines');
const engineFiles = [
  'stockfish-19-lite-single.js',
  'stockfish-19-lite-single.wasm',
  'Copying.txt',
];

mkdirSync(outputDirectory, { recursive: true });
for (const file of engineFiles) {
  copyFileSync(file.endsWith('.js') || file.endsWith('.wasm') ? join(packageRoot, 'bin', file) : join(packageRoot, file),
    join(outputDirectory, file));
}
console.log('Prepared Stockfish 19 Lite single-threaded runtime assets.');
