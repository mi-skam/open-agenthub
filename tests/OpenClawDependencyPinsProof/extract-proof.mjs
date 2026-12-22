// Calls OpenClaw's own archive extraction (plugin and skill installs from an archive), the
// code path that drives tar.x in the pinned tree.
// usage: node extract-proof.mjs <openclaw package dir> <archive> <dest>
import fs from 'node:fs';
const [pkg, archive, dest] = process.argv.slice(2);
// The bundle name is specific to OpenClaw 2026.7.1-2; find it again with `grep -l "async function
// extractArchive" dist/*.js` after a bump.
const file = "archive-CR1500gV.js";
const mod = await import(`${pkg}/dist/${file}`);
try {
  await mod.t({ archivePath: archive, destDir: dest, stripComponents: 1, timeoutMs: 60000 });
  console.log('extracted', fs.readdirSync(dest).sort().join(','));
} catch (e) { console.log('rejected:', e.code || '', e.message.slice(0, 120)); }
