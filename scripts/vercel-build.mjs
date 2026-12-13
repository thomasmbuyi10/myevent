import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';

const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Lance cette commande avec npm run vercel-build.');

function run(args) {
  const result = spawnSync(process.execPath, [npmCli, ...args], {
    cwd: process.cwd(),
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const version = process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || new Date().toISOString();
process.env.VITE_APP_BUILD_VERSION = version;

run(['run', 'db:generate']);
run(['run', 'build']);

if (process.env.VERCEL_ENV === 'production') {
  run(['run', 'db:migrate:deploy']);
}

await writeFile(`${process.cwd()}/dist/version.json`, JSON.stringify({ version }) + '\n');
const serviceWorkerBuildMarker = version.replace(/[^a-zA-Z0-9._-]/g, '');
const serviceWorkerPath = `${process.cwd()}/dist/sw.js`;
const serviceWorker = await readFile(serviceWorkerPath, 'utf8');
const versionedServiceWorker = serviceWorker.replace(
  /const CACHE_NAME = '[^']+';/,
  `const CACHE_NAME = 'my-event-shell-${serviceWorkerBuildMarker}';`,
);
if (versionedServiceWorker === serviceWorker) throw new Error('Impossible de versionner le cache de l’application mobile.');
await writeFile(serviceWorkerPath, `${versionedServiceWorker}\n// Build version: ${serviceWorkerBuildMarker}\n`);
