'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { buildPrompt, publicRun, updateProjectExecution, updateProjectLiveCounts } = require('./server');
const { estimateProgress } = require('./progress-estimate');

test('initial research action does not reference expansion-only state', () => {
  const uiPath = path.join(__dirname, 'Influencer Finder.dc.html');
  const uiSource = fs.readFileSync(uiPath, 'utf8');
  const initialHandler = uiSource.match(/startResearchRun = async \(\) => \{([\s\S]*?)\r?\n  \};\r?\n\r?\n  exploreMore/);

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
    batchNumber: 3,
    targetPassCount: 7,
    baselineCandidateCount: 10
  });

  assert.equal(payload.targetPassCount, 7);
  assert.equal(payload.startedAt, '2026-07-20T00:00:00.000Z');
  assert.equal(payload.batchNumber, 3);
  assert.equal(payload.baselineCandidateCount, 10);
});

test('progress estimate reports elapsed time and a positive remaining estimate', () => {
  const steps = [
    { key: 'connection', name: 'Codex CLI 연결' },
    { key: 'criteria', name: '확정 기준 전달' },
    { key: 'discovery', name: '공개 웹 후보 검색' },
    { key: 'verification', name: 'YouTube 직접 검증' }
  ];
  const result = estimateProgress({
    steps,
    statuses: { connection: 'completed', criteria: 'completed', discovery: 'completed', verification: 'active' },
    candidateCount: 2,
    runStatus: 'running',
    startedAt: '2026-07-20T00:00:00.000Z',
    now: Date.parse('2026-07-20T00:10:00.000Z')
  });

  assert.equal(result.phaseLabel, 'YouTube 직접 검증');
  assert.ok(result.progress > 15 && result.progress < 100);
  assert.ok(result.remainingMs > 0);
  assert.match(result.timeLabel, /경과 10분 0초 · 예상 약 .* 남음/);
});

test('completed progress reports exact elapsed duration', () => {
  const result = estimateProgress({
    steps: [{ key: 'result', name: '결과 정리' }],
    statuses: { result: 'completed' },
    runStatus: 'completed',
    startedAt: '2026-07-20T00:00:00.000Z',
    finishedAt: '2026-07-20T00:23:00.000Z'
  });

  assert.equal(result.progress, 100);
  assert.equal(result.remainingMs, 0);
  assert.equal(result.timeLabel, '23분 0초 소요');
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
