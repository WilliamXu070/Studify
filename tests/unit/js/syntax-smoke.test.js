import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import path from 'node:path';

const files = [
  path.resolve(process.cwd(), 'js-helper/checkVersion.js'),
  path.resolve(process.cwd(), 'js-helper/sectionBlock.js'),
  path.resolve(process.cwd(), 'js-helper/goofyHistory.js'),
  path.resolve(process.cwd(), 'js-helper/offlineFixture.js'),
];

test('JS helper files parse without syntax errors', () => {
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    new vm.Script(src, { filename: file });
  }
});
