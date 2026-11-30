// One-off/repeatable: levels every recorded narration clip (public/audio/<voice>/*.webm)
// with ffmpeg, so loud openings and quiet endings are evened out inside each
// clip AND all clips share the same loudness. Music and sound effects are
// not touched. Originals are not kept - they're in git (git checkout to undo).
//
// Usage: node scripts/normalize-audio.js [--dry] [file.webm ...]
import { readdirSync, statSync, renameSync, rmSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';

const here = dirname(fileURLToPath(import.meta.url));
const audioDir = join(here, '..', 'public', 'audio');
const args = process.argv.slice(2);
const dry = args.includes('--dry');
const explicit = args.filter(a => a.endsWith('.webm'));

// dynaudnorm: gain follows the speech level in ~150 ms frames (fixes the
// loud start); loudnorm: brings every clip to the same overall loudness.
const FILTER = 'dynaudnorm=f=150:g=15:p=0.95:m=10,loudnorm=I=-18:TP=-1.5:LRA=7';

const files = explicit.length
  ? explicit
  : readdirSync(audioDir)
      .map(d => join(audioDir, d))
      .filter(d => statSync(d).isDirectory())
      .flatMap(d => readdirSync(d).filter(f => f.endsWith('.webm')).map(f => join(d, f)));

let ok = 0;
for (const file of files) {
  if (dry) { console.log('would process', file); continue; }
  const tmp = file.replace(/\.webm$/, '.norm.webm');
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', file, '-af', FILTER,
    '-ar', '48000', '-ac', '1', '-c:a', 'libopus', '-b:a', '64k', tmp], { encoding: 'utf8' });
  if (r.status !== 0) {
    console.error('FAILED', file, r.stderr);
    rmSync(tmp, { force: true });
    continue;
  }
  renameSync(tmp, file);
  ok++;
}
console.log(`${dry ? 'Found' : 'Normalized'} ${dry ? files.length : ok} of ${files.length} files`);
