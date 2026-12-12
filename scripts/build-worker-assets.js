'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'public');

function copy(relative) {
  const source = path.join(root, relative);
  const destination = path.join(output, relative);

  if (!fs.existsSync(source)) {
    return;
  }

  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.cpSync(source, destination, { recursive: true });
}

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

for (const relative of [
  'index.html',
  'host.html',
  'leaderboard.html',
  'certificate.html',
  'css',
  'js',
  'assets',
]) {
  copy(relative);
}

let files = 0;
let bytes = 0;

function measure(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      measure(full);
    } else if (entry.isFile()) {
      files += 1;
      bytes += fs.statSync(full).size;
    }
  }
}

// js/package.json only tells Node that the game modules are ESM; it is not a
// client asset.
fs.rmSync(path.join(output, 'js', 'package.json'), { force: true });

measure(output);
console.log(
  `Worker assets ready in public/ — ${files} files, ${(bytes / 1024 / 1024).toFixed(1)} MB`,
);
