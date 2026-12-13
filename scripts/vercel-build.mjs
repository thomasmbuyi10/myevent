import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';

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

run(['run', 'db:generate']);
run(['run', 'build']);

if (process.env.VERCEL_ENV === 'production') {
  run(['run', 'db:migrate:deploy']);
}

const version = process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || new Date().toISOString();
await writeFile(`${process.cwd()}/dist/version.json`, JSON.stringify({ version }) + '\n');
