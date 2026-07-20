'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { buildPrompt, mergeProjectUiResults, publicRun, scoredCandidateToUi, updateProjectExecution, updateProjectLiveCounts } = require('./server');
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
  assert.match(prompt, /advertising_evidence/);
  assert.match(prompt, /one item per unique evidence video/);
});

test('scored candidates preserve unique verified YouTube advertising evidence', () => {
  const candidate = scoredCandidateToUi({
    channel_name: '광고 근거 채널',
    metric_window_complete: true,
    checked_at: '2026-07-20',
    advertising_evidence: [
      {
        video_title: '월드비전 광고 영상',
        video_url: 'https://www.youtube.com/watch?v=paid-one',
        source: 'expanded_description',
        exact_text: '본 영상은 월드비전의 유료광고가 포함되어 있습니다',
        relationship_type: 'PAID',
        timestamp_seconds: null,
        checked_at: '2026-07-20'
      },
      {
        video_title: '같은 영상의 중복 근거',
        video_url: 'https://www.youtube.com/watch?v=paid-one',
        source: 'youtube_paid_promotion',
        relationship_type: 'UNSPECIFIED'
      },
      {
        video_title: '외부 링크',
        video_url: 'https://example.com/not-youtube',
        relationship_type: 'PAID'
      }
    ],
    recent_videos: [{
      title: '한샘 광고 영상',
      url: 'https://youtu.be/paid-two',
      eligible: true,
      advertising_evidence: [{ source: 'captions', relationship_type: 'IN_KIND', timestamp_seconds: 12 }]
    }]
  }, 0);

  assert.equal(candidate.evidence_completeness, '완전');
  assert.equal(candidate.advertising_evidence.length, 1);
  assert.deepEqual(candidate.advertising_evidence.map(item => item.video_url), [
    'https://www.youtube.com/watch?v=paid-one'
  ]);
  assert.equal(candidate.advertising_evidence[0].relationship_type, 'PAID');
  assert.equal(candidate.advertising_evidence[0].timestamp_seconds, null);

  const videoFallback = scoredCandidateToUi({
    channel_name: '영상별 근거 채널',
    recent_videos: [{
      title: '한샘 광고 영상',
      url: 'https://youtu.be/paid-two',
      eligible: true,
      advertising_evidence: [{ source: 'captions', relationship_type: 'IN_KIND', timestamp_seconds: 12 }]
    }]
  }, 1);
  assert.equal(videoFallback.advertising_evidence.length, 1);
  assert.equal(videoFallback.advertising_evidence[0].video_title, '한샘 광고 영상');
  assert.equal(videoFallback.advertising_evidence[0].timestamp_seconds, 12);
});

test('saved projects are enriched with advertising evidence from scored candidates', () => {
  const finalResult = {
    summary: '기존 최종 결과',
    candidates: [{
      name: '헤이메이데이 heymayday',
      url: 'https://www.youtube.com/@heymayday',
      advertising_detail: '월드비전·LG생활건강·한샘 유료광고 별도 확인',
      videos: [{ title: '기존 영상' }]
    }]
  };
  const scoredResult = {
    summary: '점수 결과',
    candidates: [{
      name: '헤이메이데이 heymayday',
      url: 'https://www.youtube.com/@heymayday',
      advertising_evidence: [{
        video_title: '월드비전 광고 영상',
        video_url: 'https://www.youtube.com/watch?v=nYfa939Vf90'
      }]
    }]
  };

  const merged = mergeProjectUiResults(finalResult, scoredResult);
  assert.equal(merged.summary, '기존 최종 결과');
  assert.equal(merged.candidates.length, 1);
  assert.equal(merged.candidates[0].advertising_evidence.length, 1);
  assert.equal(merged.candidates[0].advertising_evidence[0].video_url, 'https://www.youtube.com/watch?v=nYfa939Vf90');
  assert.equal(merged.candidates[0].videos[0].title, '기존 영상');
});

test('results UI explains evidence completeness, links ad videos, and uses a half-width desktop drawer', () => {
  const uiPath = path.join(__dirname, 'Influencer Finder.dc.html');
  const uiSource = fs.readFileSync(uiPath, 'utf8');

  assert.match(uiSource, />근거 상태</);
  assert.match(uiSource, /근거 확인 완료/);
  assert.match(uiSource, /확인한 광고 영상/);
  assert.match(uiSource, /detAdEvidence/);
  assert.match(uiSource, /drawerW:isMobile\?'100vw':'50vw'/);
  assert.match(uiSource, /subscriberRateLabel/);
  assert.match(uiSource, /cTotRate/);
  assert.match(uiSource, /구독자 대비/);
  assert.match(uiSource, /rate\.toFixed\(1\)/);
  assert.match(uiSource, /fmtCount/);
  assert.match(uiSource, /min-width:1190px/);
  assert.equal((uiSource.match(/110px 115px/g) || []).length, 2);
  assert.doesNotMatch(uiSource, /110px 165px/);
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
