// Generates the Android (Trusted Web Activity) project from twa-manifest.json with Bubblewrap.
// Usage: node generate.js <twa-manifest.json> <output folder>
const { TwaManifest, TwaGenerator, ConsoleLog } = require('@bubblewrap/core');
(async () => {
  const manifest = await TwaManifest.fromFile(process.argv[2]);
  await new TwaGenerator().createTwaProject(process.argv[3], manifest, new ConsoleLog('generate'));
})().catch(e => { console.error(e); process.exit(1); });
