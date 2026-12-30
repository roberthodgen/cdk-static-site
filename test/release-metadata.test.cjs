const test = require('node:test');
const assert = require('node:assert/strict');
const { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const { releaseMetadata } = require('../scripts/release-metadata.cjs');

test('classifies stable and prerelease versions including build metadata', () => {
  for (const [version, npmTag, prerelease] of [
    ['0.1.0', 'latest', false],
    ['0.2.0-beta.1', 'next', true],
    ['1.2.3+build.7', 'latest', false],
    ['1.2.3-rc.1+build.7', 'next', true],
  ]) {
    assert.deepEqual(releaseMetadata(`v${version}`, version), { npmTag, prerelease });
  }
});

test('rejects mismatched tags and invalid semantic versions', () => {
  for (const [tag, version] of [
    ['v0.1.1', '0.1.0'],
    ['0.1.0', '0.1.0'],
    ['v01.2.3', '01.2.3'],
    ['v1.2.3-01', '1.2.3-01'],
    ['v1.2', '1.2'],
  ]) {
    assert.throws(() => releaseMetadata(tag, version));
  }
});

test('CLI writes output for the package version and rejects a mismatch', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'release-metadata-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'scripts'));
  copyFileSync(join(__dirname, '../scripts/release-metadata.cjs'), join(dir, 'scripts/release-metadata.cjs'));
  writeFileSync(join(dir, 'package.json'), '{"version":"0.1.0"}');
  const output = join(dir, 'output');
  const run = (tag) => spawnSync(process.execPath, ['scripts/release-metadata.cjs'], {
    cwd: dir,
    env: { ...process.env, GITHUB_REF_NAME: tag, GITHUB_OUTPUT: output },
    encoding: 'utf8',
  });
  const success = run('v0.1.0');
  assert.equal(success.status, 0, success.stderr);
  assert.equal(readFileSync(output, 'utf8'), 'npm_tag=latest\nprerelease=false\n');
  const failure = run('v99.0.0');
  assert.notEqual(failure.status, 0);
  assert.match(failure.stderr, /tag|version/i);
});

test('publish workflow enforces the release contract', () => {
  const workflow = readFileSync(join(__dirname, '../.github/workflows/publish.yml'), 'utf8');
  for (const pattern of [
    /tags:\s*\n\s*-\s*['"]v\*['"]/,
    /environment:\s*npm\b/,
    /contents:\s*write\b/,
    /id-token:\s*write\b/,
    /steps\.metadata\.outputs\.npm_tag/,
    /steps\.metadata\.outputs\.prerelease/,
    /--prerelease/,
    /--generate-notes/,
  ]) assert.match(workflow, pattern);
  assert.doesNotMatch(workflow, /NPM_TOKEN|NODE_AUTH_TOKEN/);
  const steps = ['node scripts/release-metadata.cjs', 'npm ci', 'npm test', 'npm run build',
    'npm pack --dry-run', 'npm publish', 'gh release create'];
  let last = -1;
  for (const step of steps) {
    const index = workflow.indexOf(step, last + 1);
    assert.ok(index > last, `missing or out-of-order step: ${step}`);
    last = index;
  }
});

test('package repository identifies the publishing repository', () => {
  assert.equal(require('../package.json').repository.url, 'https://github.com/roberthodgen/cdk-static-site.git');
});
