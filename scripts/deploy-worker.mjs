// Cross-platform deploy: builds the assets, computes a fresh BUILD_ID, and
// hands both to wrangler. Avoids shell $(...) so it also works on Windows.
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let sha = 'dev';

try {
  sha =
    execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
    }).trim() || 'dev';
} catch {
  // Not a git checkout; the timestamp still makes the id unique.
}

const buildId = `${sha}-${Date.now()}`;
console.log(`Building assets and deploying with BUILD_ID=${buildId}`);

const assets = spawnSync(process.execPath, ['scripts/build-worker-assets.js'], {
  cwd: root,
  stdio: 'inherit',
});

if (assets.status !== 0) {
  process.exit(assets.status ?? 1);
}

const deploy = spawnSync('npx', ['wrangler', 'deploy', '--var', `BUILD_ID:${buildId}`], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(deploy.status ?? 1);
