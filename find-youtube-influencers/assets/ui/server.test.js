'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { buildPrompt, publicRun, updateProjectExecution, updateProjectLiveCounts } = require('./server');

test('initial research action does not reference expansion-only state', () => {
  const uiPath = path.join(__dirname, 'Influencer Finder.dc.html');
  const uiSource = fs.readFileSync(uiPath, 'utf8');
  const initialHandler = uiSource.match(/startResearchRun = async \(\) => \{([\s\S]*?)\n  \};\n\n  exploreMore/);

  assert.ok(initialHandler, 'initial research handler should exist');
  assert.doesNotMatch(initialHandler[1], /\bautomatic\b/);
  assert.match(initialHandler[1], /screen:'progress'/);
});

test('an empty live run does not fall back to demo candidates', () => {
  const uiPath = path.join(__dirname, 'Influencer Finder.dc.html');
  const uiSource = fs.readFileSync(uiPath, 'utf8');

  assert.match(uiSource, /const cands = Array\.isArray\(S\.dynamicCandidates\)\?S\.dynamicCandidates:\[\]/);
  assert.doesNotMatch(uiSource, /const cands = .*this\.cands/);
});

test('research prompt points Codex at this local skill copy', () => {
  const prompt = buildPrompt('테스트 요청', { result_count: 1 }, '/tmp/youtube-finder-project');
  const expectedSkillPath = path.resolve(__dirname, '..', '..', 'SKILL.md');

  assert.match(prompt, new RegExp(expectedSkillPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(prompt, /\$find-youtube-influencers/);
});

test('public run exposes the cumulative PASS target', () => {
  const payload = publicRun({
    id: 'run-1',
    status: 'running',
    startedAt: '2026-07-20T00:00:00.000Z',
    targetPassCount: 7
  });

  assert.equal(payload.targetPassCount, 7);
});

test('project updates preserve the active run cumulative PASS target', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'youtube-finder-target-'));
  const manifestPath = path.join(tempDir, 'project.json');
  fs.writeFileSync(manifestPath, JSON.stringify({
    project_id: 'project-1',
    target_pass_count: 2,
    executions: []
  }));

  try {
    const job = {
      id: 'run-1',
      projectId: 'project-1',
      projectDir: tempDir,
      batchNumber: 2,
      startedAt: '2026-07-20T00:00:00.000Z',
      targetPassCount: 7,
      reportUrl: '/report',
      projectResult: { candidates: [{ status: 'PASS' }, { status: 'FAIL' }] }
    };

    updateProjectExecution(job, 'running');
    assert.equal(JSON.parse(fs.readFileSync(manifestPath, 'utf8')).target_pass_count, 7);

    updateProjectLiveCounts(job, { candidates: [{ status: 'PASS' }, { status: 'PASS' }] });
    const liveManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(liveManifest.target_pass_count, 7);
    assert.equal(liveManifest.pass_count, 2);
  } finally {
    const resolvedTempDir = path.resolve(tempDir);
    const resolvedTmpRoot = path.resolve(os.tmpdir());
    assert.equal(path.dirname(resolvedTempDir), resolvedTmpRoot);
    fs.rmSync(resolvedTempDir, { recursive: true, force: true });
  }
});
