import { spawnSync } from 'node:child_process';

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
