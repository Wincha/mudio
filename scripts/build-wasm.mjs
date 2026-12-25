import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';

execFileSync('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown'], { stdio: 'inherit' });
mkdirSync('src/wasm', { recursive: true });
for (const name of ['dsp', 'flac', 'mp3', 'zstd']) copyFileSync(`target/wasm32-unknown-unknown/release/${name}.wasm`, `src/wasm/${name}.wasm`);
