// La versión de `package.json` sale del historial: desde la 0.1.0, cada `feat` sube el segundo número y cada `fix` o `perf`,
// el tercero. Antes de un commit: `pnpm bump feat` o `pnpm bump fix`, y va en él.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const FIRST = '25ad788';
const next = process.argv[2];
const done = execFileSync('git', ['log', '--reverse', '--format=%s', `${FIRST}..HEAD`], { encoding: 'utf8' }).split('\n');
let [minor, patch] = [1, 0];
for (const subject of [...done, `${next}:`]) {
  const kind = /^(\w+)(\(.*\))?!?:/.exec(subject)?.[1];
  if (kind === 'feat') [minor, patch] = [minor + 1, 0];
  else if (kind === 'fix' || kind === 'perf') patch++;
}
const version = `0.${minor}.${patch}`;
writeFileSync('package.json', readFileSync('package.json', 'utf8').replace(/("version": ")[^"]+/, `$1${version}`));
console.log(version);
