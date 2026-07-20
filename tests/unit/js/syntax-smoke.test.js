import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import path from 'node:path';

const roots = [
  path.resolve(process.cwd(), 'js-helper/checkVersion.js'),
  path.resolve(process.cwd(), 'js-helper/sectionBlock.js'),
  path.resolve(process.cwd(), 'js-helper/goofyHistory.js'),
  path.resolve(process.cwd(), 'labs/spotx-lab/helpers/js-helper/offlineFixture.js'),
  path.resolve(process.cwd(), 'labs/spotx-lab/helpers/js-helper/spotxOfflineFixture'),
  path.resolve(process.cwd(), 'labs/spotx-lab/helpers/js-helper/studify'),
  path.resolve(process.cwd(), 'tests/platform/core/semantic'),
];

function collectJavaScript(target) {
  const stat = fs.statSync(target);
  if (stat.isFile()) return target.endsWith('.js') ? [target] : [];
  return fs.readdirSync(target, { withFileTypes: true }).flatMap((entry) =>
    collectJavaScript(path.join(target, entry.name))
  );
}

const files = roots.flatMap(collectJavaScript);

test('JS helper files parse without syntax errors', () => {
  if (files.length === 0) throw new Error('No retained JavaScript helpers were discovered.');
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    new vm.Script(src, { filename: file });
  }
});
