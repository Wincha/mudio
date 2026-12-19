import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';

execFileSync('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown'], { stdio: 'inherit' });
mkdirSync('src/wasm', { recursive: true });
copyFileSync('target/wasm32-unknown-unknown/release/dsp.wasm', 'src/wasm/dsp.wasm');
