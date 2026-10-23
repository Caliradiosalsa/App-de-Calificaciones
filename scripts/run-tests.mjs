import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const projectRoot = process.cwd();
const testRoot = path.join(projectRoot, 'test');
const browserOnly = process.argv.includes('--browser');
const recursive = process.argv.includes('--recursive') || browserOnly;
const searchRoot = browserOnly ? path.join(testRoot, 'browser') : testRoot;
const testFiles = [];

function collectTestFiles(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory() && recursive) {
      collectTestFiles(entryPath);
    } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
      testFiles.push(path.relative(projectRoot, entryPath));
    }
  }
}

try {
  collectTestFiles(searchRoot);
} catch (error) {
  console.error(`Unable to discover tests under ${path.relative(projectRoot, searchRoot)}.`);
  console.error(error);
  process.exit(1);
}

testFiles.sort();

if (testFiles.length === 0) {
  console.error(`No .test.ts files found under ${path.relative(projectRoot, searchRoot)}.`);
  process.exit(1);
}

const result = spawnSync(
  process.execPath,
  ['--import', 'tsx', '--test', ...testFiles],
  { cwd: projectRoot, stdio: 'inherit' },
);

if (result.error) {
  console.error('Unable to start the Node.js test runner.');
  console.error(result.error);
  process.exit(1);
}

process.exitCode = result.status ?? 1;
