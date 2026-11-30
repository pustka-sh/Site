
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import YAML from 'yaml';

const workflow = YAML.parse(
  await readFile(
    new URL('../.github/workflows/build.yml', import.meta.url),
    'utf8'
  )
);

const build = workflow.jobs.build;
const publish = workflow.jobs.publish;

function getStep(job, name) {
  const step = job.steps.find(step => step.name === name);
  assert.ok(step, `Missing workflow step: ${name}`);
  return step;
}

test('publishing requires a successful build', () => {
  assert.equal(publish.needs, 'build');
});

test('release publishing has the correct permissions', () => {
  assert.equal(workflow.permissions.contents, 'read');
  assert.equal(publish.permissions.contents, 'write');
  assert.equal(publish.permissions.packages, undefined);
});

test('only trusted main branch builds can publish', () => {
  assert.ok(publish.if.includes("github.ref == 'refs/heads/main'"));
  assert.ok(publish.if.includes("github.repository == 'pustka-sh/Site'"));
  assert.ok(publish.if.includes("github.event_name == 'push'"));
  assert.ok(publish.if.includes("github.event_name == 'workflow_dispatch'"));
});

test('production release includes version and revision metadata', () => {
  const { run } = getStep(build, 'Prepare production release');

  assert.ok(run.includes('GITHUB_SHA'));
  assert.ok(run.includes('GITHUB_RUN_NUMBER'));
  assert.ok(run.includes('REVISION'));
  assert.ok(run.includes('VERSION'));
});

test('release archive includes a SHA-256 checksum', () => {
  const { run } = getStep(build, 'Create release archive');

  assert.ok(run.includes('tar -czf'));
  assert.ok(run.includes('sha256sum'));
  assert.ok(run.includes('pustka-site.tar.gz'));
  assert.ok(run.includes('pustka-site.tar.gz.sha256'));
});

test('production archive is tested before publication', () => {
  const smoke = getStep(build, 'Test packaged production release');
  const upload = getStep(build, 'Upload tested release artifacts');

  assert.ok(build.steps.indexOf(smoke) < build.steps.indexOf(upload));

  assert.ok(smoke.run.includes('npm ci --omit=dev'));
  assert.ok(smoke.run.includes('--persistence'));
  assert.ok(smoke.run.includes('node server/index.mjs'));
});

test('release integrity is verified before publishing', () => {
  const verify = getStep(publish, 'Verify release integrity');
  const release = getStep(publish, 'Publish GitHub Release');

  assert.ok(publish.steps.indexOf(verify) < publish.steps.indexOf(release));

  assert.ok(verify.run.includes('sha256sum -c'));
  assert.ok(verify.run.includes('REVISION'));
  assert.ok(verify.run.includes('GITHUB_SHA'));
});

test('outdated builds are prevented from publishing', () => {
  const { run } = getStep(publish, 'Publish GitHub Release');

  assert.ok(run.includes('commits/main'));
  assert.ok(run.includes('$MAIN_SHA'));
  assert.ok(run.includes('$GITHUB_SHA'));
  assert.ok(run.includes('Skipping outdated build.'));
});

test('publishing creates a GitHub release with both assets', () => {
  const { run } = getStep(publish, 'Publish GitHub Release');

  assert.ok(run.includes('gh release create'));
  assert.ok(run.includes('release/pustka-site.tar.gz'));
  assert.ok(run.includes('release/pustka-site.tar.gz.sha256'));
  assert.ok(run.includes('--target "$GITHUB_SHA"'));
  assert.ok(run.includes('--latest'));
});

test('workflow does not publish Docker packages', () => {
  const serialized = JSON.stringify(workflow);

  assert.ok(!serialized.includes('docker push'));
  assert.ok(!serialized.includes('ghcr.io'));
  assert.ok(!serialized.includes('docker/login-action'));
});
