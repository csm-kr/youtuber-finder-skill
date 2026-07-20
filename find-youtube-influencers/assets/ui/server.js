'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { resolveChromeBin, startBackgroundBrowser, stopBackgroundBrowser } = require('./background-browser');

const HOST = '127.0.0.1';
const PORT = Number(process.env.CODEX_UI_PORT || 43119);
const ROOT = __dirname;
const RUNS_DIR = path.join(ROOT, 'runs');
const SKILL_ROOT = path.resolve(ROOT, '..', '..');
const LOCAL_SKILL_PATH = path.join(SKILL_ROOT, 'SKILL.md');
const REQUESTED_WORKSPACE = process.env.CODEX_UI_WORKSPACE ? path.resolve(process.env.CODEX_UI_WORKSPACE) : SKILL_ROOT;
const runsRelativeToWorkspace = path.relative(REQUESTED_WORKSPACE, RUNS_DIR);
const WORKSPACE = runsRelativeToWorkspace === '' || (!runsRelativeToWorkspace.startsWith('..') && !path.isAbsolute(runsRelativeToWorkspace))
  ? REQUESTED_WORKSPACE
  : ROOT;
const PROJECTS_DIR = path.join(WORKSPACE, 'projects');
const SCHEMA_PATH = path.join(ROOT, 'result-schema.json');
const EXAMPLE_SCHEMA_PATH = path.join(ROOT, 'example-schema.json');
const CRITERIA_SCHEMA_PATH = path.join(ROOT, 'criteria-schema.json');
function resolveCodexBin() {
  if (process.env.CODEX_BIN) return process.env.CODEX_BIN;
  if (process.platform !== 'win32') return 'codex';
  const candidates = [
    process.env.APPDATA && path.join(process.env.APPDATA, 'npm', 'node_modules', '@openai', 'codex', 'node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin', 'codex.exe')
  ].filter(Boolean);
  return candidates.find(candidate => fs.existsSync(candidate)) || 'codex.cmd';
}
function resolveBrowserHarnessBin() {
  if (process.env.BROWSER_HARNESS_BIN) return process.env.BROWSER_HARNESS_BIN;
  const candidates = process.platform === 'win32' ? [
    path.join(os.homedir(), '.local', 'bin', 'browser-harness.exe'),
    path.join(os.homedir(), '.local', 'bin', 'browser-harness.cmd')
  ] : [
    path.join(os.homedir(), '.local', 'bin', 'browser-harness')
  ];
  return candidates.find(candidate => fs.existsSync(candidate)) || 'browser-harness';
}
const CODEX_BIN = resolveCodexBin();
const CODEX_NEEDS_SHELL = process.platform === 'win32' && /\.cmd$/i.test(CODEX_BIN);
const BROWSER_HARNESS_BIN = resolveBrowserHarnessBin();
const BROWSER_HARNESS_NEEDS_SHELL = process.platform === 'win32' && /\.cmd$/i.test(BROWSER_HARNESS_BIN);
const CODEX_SANDBOX = process.env.CODEX_UI_SANDBOX || 'workspace-write';
const BROWSER_HARNESS_RUN_ENV_KEYS = [
  'BH_HOME',
  'BROWSER_HARNESS_HOME',
  'BH_RUNTIME_DIR',
  'BH_RUNTIME_DIR_SHARED',
  'BH_TMP_DIR',
  'BH_AGENT_WORKSPACE',
  'BU_NAME',
  'BU_CDP_URL',
  'BU_CDP_WS'
];
const MAX_BODY_BYTES = 32 * 1024;
const runs = new Map();

fs.mkdirSync(RUNS_DIR, { recursive: true });
fs.mkdirSync(PROJECTS_DIR, { recursive: true });

function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('요청 본문이 너무 큽니다.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function publicRun(job) {
  return {
    runId: job.id,
    projectId: job.projectId || null,
    projectPath: job.projectDir || null,
    reportUrl: job.reportUrl || null,
    status: job.status,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt || null,
    batchNumber: job.batchNumber || 1,
    targetPassCount: Math.max(1, Number(job.targetPassCount || 5)),
    baselineCandidateCount: job.baselineCandidateCount || 0,
    exitCode: job.exitCode,
    error: job.error || null,
    result: job.result || job.partialResult || null
  };
}

function emit(job, event) {
  const payload = Object.assign({ emitted_at: new Date().toISOString() }, event);
  job.events.push(payload);
  if (job.events.length > 1000) job.events.shift();
  const line = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of job.listeners) {
    try { res.write(line); } catch (_) { job.listeners.delete(res); }
  }
}

function finishStreams(job) {
  for (const res of job.listeners) {
    try { res.end(); } catch (_) {}
  }
  job.listeners.clear();
}

function isPathInside(parentDir, candidatePath) {
  const parent = path.resolve(parentDir);
  const candidate = path.resolve(candidatePath);
  const relative = path.relative(parent, candidate);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function projectSlug(value) {
  const slug = String(value || '')
    .normalize('NFKC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .slice(0, 48);
  return slug || 'youtube-influencers';
}

function createProjectId(query, criteria) {
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
  const label = criteria.product || criteria.category || String(query).split(/\s+/).slice(0, 5).join(' ');
  return `${date}-${projectSlug(label)}-${crypto.randomBytes(3).toString('hex')}`;
}

function resolveProjectDir(projectId) {
  const id = String(projectId || '').trim();
  if (!id || id !== path.basename(id) || /[<>:"/\\|?*\u0000-\u001f]/.test(id)) {
    const error = new Error('프로젝트 ID가 올바르지 않습니다.');
    error.statusCode = 400;
    throw error;
  }
  const projectDir = path.resolve(PROJECTS_DIR, id);
  if (!isPathInside(PROJECTS_DIR, projectDir)) {
    const error = new Error('프로젝트 경로가 허용된 폴더 밖을 가리킵니다.');
    error.statusCode = 400;
    throw error;
  }
  return projectDir;
}

function readJsonFile(filePath, fallback = null) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); }
  catch (_) { return fallback; }
}

function writeJsonAtomic(filePath, value) {
  const tempPath = `${filePath}.${process.pid}-${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tempPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(tempPath, filePath);
}

function projectReportUrl(projectId) {
  return `/api/projects/${encodeURIComponent(projectId)}/report`;
}

function projectFolderLauncher() {
  if (process.platform === 'darwin') return { command: 'open', args: [] };
  if (process.platform === 'win32') return { command: 'explorer.exe', args: [] };
  return { command: 'xdg-open', args: [] };
}

function openProjectFolder(projectDir) {
  const launcher = projectFolderLauncher();
  if (process.platform !== 'win32') {
    const result = spawnSync(launcher.command, [...launcher.args, projectDir], {
      cwd: projectDir,
      encoding: 'utf8',
      timeout: 5000,
      shell: false
    });
    if (result.error) throw new Error(`폴더열기에 실패했습니다: ${result.error.message}`);
    if (typeof result.status === 'number' && result.status !== 0) throw new Error('폴더열기에 실패했습니다.');
    return Promise.resolve('폴더열기');
  }

  const child = spawn(launcher.command, [...launcher.args, projectDir], {
    cwd: projectDir,
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
    shell: false
  });
  return new Promise((resolve, reject) => {
    child.once('error', error => reject(new Error(`폴더열기에 실패했습니다: ${error.message}`)));
    child.once('spawn', () => {
      child.unref();
      resolve('폴더열기');
    });
  });
}

function projectTitle(query, criteria) {
  const title = String(criteria.product || criteria.category || '').trim();
  if (title) return title.slice(0, 80);
  return String(query || '유튜버 조사').replace(/\s+/g, ' ').trim().slice(0, 80) || '유튜버 조사';
}

function createProject(query, criteria, projectId) {
  const projectDir = resolveProjectDir(projectId);
  if (fs.existsSync(projectDir)) {
    const error = new Error('같은 프로젝트 폴더가 이미 존재합니다.');
    error.statusCode = 409;
    throw error;
  }
  fs.mkdirSync(projectDir, { recursive: false });
  const now = new Date().toISOString();
  const manifest = {
    project_id: projectId,
    title: projectTitle(query, criteria),
    query,
    criteria,
    target_pass_count: Math.min(5, Math.max(1, Number(criteria.result_count || 5))),
    pass_count: 0,
    candidate_count: 0,
    status: 'created',
    created_at: now,
    updated_at: now,
    report_url: projectReportUrl(projectId),
    files: {
      candidates: 'candidates.json',
      scored_candidates: 'scored-candidates.json',
      report: 'influencer-report.html',
      result: 'final-result.json'
    },
    executions: []
  };
  writeJsonAtomic(path.join(projectDir, 'project.json'), manifest);
  return { projectDir, manifest };
}

function loadProject(projectId) {
  const projectDir = resolveProjectDir(projectId);
  const manifest = readJsonFile(path.join(projectDir, 'project.json'));
  if (!manifest || manifest.project_id !== projectId) {
    const error = new Error('저장된 프로젝트를 찾을 수 없습니다.');
    error.statusCode = 404;
    throw error;
  }
  return { projectDir, manifest };
}

function candidateArray(value) {
  if (Array.isArray(value)) return value;
  return value && Array.isArray(value.candidates) ? value.candidates : [];
}

function scoredStatusToUi(status) {
  return status === 'NEAR MATCH' ? 'NEAR' :
    (['PASS', 'NEAR', 'FAIL', 'UNVERIFIED'].includes(status) ? status : 'UNVERIFIED');
}

function scoredFailureSummary(candidate) {
  const failures = Array.isArray(candidate.failure_reasons) ? candidate.failure_reasons : [];
  const issues = Array.isArray(candidate.verification_issues) ? candidate.verification_issues : [];
  const messages = failures.map(failure => {
    if (!failure || typeof failure !== 'object') return String(failure || '').trim();
    const actual = failure.actual == null ? '' : `실제 ${failure.actual}`;
    const required = failure.required == null ? '' : `기준 ${failure.required}`;
    return [failure.message || failure.gate || '', actual, required].filter(Boolean).join(' · ');
  }).concat(issues.map(issue => String(issue || '').trim())).filter(Boolean);
  return messages.length ? messages.join(' / ') : null;
}

const SCORE_COMPONENT_LABELS = {
  product_fit: '상품 적합성',
  audience_fit: '시청자 적합성',
  engagement: '참여도',
  reach: '도달력',
  advertising_experience: '광고 경험',
  activity: '활동성'
};

function scoredScoreLabel(candidate) {
  const supplied = String(candidate.score_label || '').trim();
  const statusOnlyLabel = /^(PASS|FAIL|UNVERIFIED|NEAR(?: MATCH)?)(?:\s+\d+위)?$/i.test(supplied);
  if (supplied && supplied !== '공개 근거 부족' && !statusOnlyLabel) return supplied;
  const missing = Array.isArray(candidate.score_components_missing)
    ? candidate.score_components_missing.map(component => SCORE_COMPONENT_LABELS[component] || component).filter(Boolean)
    : [];
  return missing.length
    ? `미산정 · ${missing.join('·')} 점수 없음`
    : '미산정 · 일부 정성 점수 없음';
}

function advertisingExperienceLabel(status, sponsoredVerified) {
  const normalized = String(status || '').trim().toUpperCase();
  if (normalized === 'VERIFIED_PAID') return '유료광고 확인';
  if (normalized === 'VERIFIED_IN_KIND') return '제품 제공 확인';
  if (normalized === 'VERIFIED_COMMERCIAL') return '상업 관계 확인';
  if (normalized === 'LIKELY_COMMERCIAL') return '수동 검토 필요';
  if (normalized === 'NO_PUBLIC_EVIDENCE') return '근거없음';
  if (normalized === 'UNVERIFIED') return '확인 불가';
  if (sponsoredVerified === true) return '광고·협찬 확인';
  if (sponsoredVerified === false) return '근거없음';
  return '확인 불가';
}

function videoAdvertisingLabel(video) {
  const supplied = String(video.ad_label || '').trim();
  if (supplied) return supplied;
  return advertisingExperienceLabel(video.advertising_experience_status, video.sponsored);
}

function verifiedYouTubeUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== 'https:') return null;
    if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be' || host.endsWith('.youtu.be')) {
      return value.trim();
    }
  } catch {}
  return null;
}

function advertisingEvidenceToUi(candidate, selectedVideos = []) {
  const records = [];
  const append = (evidence, fallback = {}) => {
    if (!evidence || typeof evidence !== 'object') return;
    records.push({
      video_title: evidence.video_title || evidence.title || fallback.title || '광고 영상',
      video_url: evidence.video_url || evidence.url || fallback.url || null,
      source: evidence.source || null,
      exact_text: evidence.exact_text || null,
      relationship_type: evidence.relationship_type || null,
      timestamp_seconds: evidence.timestamp_seconds == null ? null : evidence.timestamp_seconds,
      checked_at: evidence.checked_at || candidate.checked_at || ''
    });
  };
  const hasCandidateEvidence = Array.isArray(candidate.advertising_evidence) && candidate.advertising_evidence.length > 0;
  if (hasCandidateEvidence) {
    candidate.advertising_evidence.forEach(evidence => append(evidence));
  }
  if (!hasCandidateEvidence) {
    selectedVideos.forEach(video => {
      if (!video || !Array.isArray(video.advertising_evidence)) return;
      video.advertising_evidence.forEach(evidence => append(evidence, { title: video.title, url: video.url }));
    });
  }

  const relationshipPriority = { PAID: 5, IN_KIND: 4, AFFILIATE: 3, UNSPECIFIED: 2, OTHER: 1 };
  const byUrl = new Map();
  for (const record of records) {
    const url = verifiedYouTubeUrl(record.video_url);
    if (!url) continue;
    const relationship = String(record.relationship_type || 'OTHER').trim().toUpperCase();
    const normalized = {
      video_title: String(record.video_title || '광고 영상').trim() || '광고 영상',
      video_url: url,
      source: record.source == null ? null : String(record.source).trim() || null,
      exact_text: record.exact_text == null ? null : String(record.exact_text).trim() || null,
      relationship_type: Object.hasOwn(relationshipPriority, relationship) ? relationship : 'OTHER',
      timestamp_seconds: record.timestamp_seconds != null && Number.isFinite(Number(record.timestamp_seconds)) && Number(record.timestamp_seconds) >= 0
        ? Number(record.timestamp_seconds)
        : null,
      checked_at: String(record.checked_at || '').trim()
    };
    const existing = byUrl.get(url);
    if (!existing) {
      byUrl.set(url, normalized);
      continue;
    }
    if (relationshipPriority[normalized.relationship_type] > relationshipPriority[existing.relationship_type]) {
      existing.relationship_type = normalized.relationship_type;
    }
    if (!existing.source && normalized.source) existing.source = normalized.source;
    if (!existing.exact_text && normalized.exact_text) existing.exact_text = normalized.exact_text;
    if (!existing.checked_at && normalized.checked_at) existing.checked_at = normalized.checked_at;
    if (existing.video_title === '광고 영상' && normalized.video_title !== '광고 영상') {
      existing.video_title = normalized.video_title;
    }
  }
  return [...byUrl.values()].slice(0, 10);
}

function scoredCandidateToUi(candidate, index) {
  const selectedVideos = Array.isArray(candidate.selected_videos) && candidate.selected_videos.length
    ? candidate.selected_videos
    : (Array.isArray(candidate.recent_videos) ? candidate.recent_videos.filter(video => video && video.eligible !== false) : []);
  const verificationIssues = Array.isArray(candidate.verification_issues) ? candidate.verification_issues : [];
  const evidenceCompleteness = candidate.evidence_completeness || (
    candidate.metric_window_complete && verificationIssues.length === 0 ? '완전' : (selectedVideos.length ? '부분' : '부족')
  );
  const channelName = String(candidate.channel_name || candidate.name || '채널명 확인 불가').trim();
  const channelUrl = candidate.channel_url || candidate.url || null;
  const stableKey = String(channelUrl || channelName || index + 1);
  const stableId = candidate.id || `scored-${crypto.createHash('sha1').update(stableKey).digest('hex').slice(0, 12)}`;
  let advertisingExperience = candidate.advertising_experience || null;
  if (!advertisingExperience) advertisingExperience = advertisingExperienceLabel(
    candidate.advertising_experience_status,
    candidate.sponsored_content_verified
  );
  return {
    id: stableId,
    name: channelName,
    url: channelUrl,
    status: scoredStatusToUi(candidate.status),
    rank: candidate.priority_rank == null ? index + 1 : candidate.priority_rank,
    subscribers: candidate.subscriber_count == null ? null : candidate.subscriber_count,
    subscribers_display: candidate.subscriber_count_displayed || candidate.subscribers_display || null,
    comment_total: candidate.comment_total == null ? null : candidate.comment_total,
    average_comments: candidate.average_comments == null ? null : candidate.average_comments,
    average_views: candidate.average_views == null ? null : candidate.average_views,
    engagement_by_views: candidate.engagement_by_views == null ? null : candidate.engagement_by_views,
    latest_upload: candidate.latest_upload_date || (selectedVideos[0] && selectedVideos[0].published_at) || null,
    advertising_experience: advertisingExperience,
    evidence_completeness: evidenceCompleteness,
    score: candidate.weighted_recommendation_score == null ? (candidate.score == null ? null : candidate.score) : candidate.weighted_recommendation_score,
    score_label: candidate.weighted_recommendation_score == null ? scoredScoreLabel(candidate) : (candidate.score_label || null),
    checked_at: candidate.checked_at || '',
    fit_summary: candidate.fit_summary || candidate.product_relevance_evidence || '',
    recommendation_reason: candidate.recommendation_reason || '',
    audience_summary: candidate.audience_summary || candidate.audience_evidence || '',
    product_style: candidate.product_style || candidate.existing_product_style || '',
    content_idea: candidate.content_idea || '',
    advertising_detail: candidate.advertising_detail || candidate.advertising_experience_evidence || candidate.sponsorship_evidence || '',
    advertising_evidence: advertisingEvidenceToUi(candidate, selectedVideos),
    cautions: candidate.cautions || '',
    reason: candidate.reason || scoredFailureSummary(candidate),
    videos: selectedVideos.map(video => ({
      title: video.title || '제목 확인 불가',
      published_at: video.published_at || null,
      views: video.views == null ? null : video.views,
      comments: video.comments == null ? null : video.comments,
      url: video.url || null,
      ad_label: videoAdvertisingLabel(video)
    }))
  };
}

function scoredPayloadToUiResult(payload, reportUrl = null) {
  const candidates = candidateArray(payload).map(scoredCandidateToUi);
  const passCount = candidates.filter(candidate => candidate.status === 'PASS').length;
  const checkedAt = candidates.map(candidate => candidate.checked_at).filter(Boolean).sort().slice(-1)[0] || '';
  return {
    status: 'partial',
    checked_at: checkedAt,
    summary: `현재까지 검증 후보 ${candidates.length}명 · PASS ${passCount}명`,
    report_path: reportUrl,
    candidates
  };
}

function mergeCandidates(existing, incoming) {
  const merged = [];
  const urls = new Set();
  const names = new Set();
  for (const candidate of [...candidateArray(existing), ...candidateArray(incoming)]) {
    if (!candidate || typeof candidate !== 'object') continue;
    const url = String(candidate.url || candidate.channel_url || '').trim().toLowerCase().replace(/\/+$/, '');
    const name = String(candidate.name || candidate.channel_name || '').trim().toLowerCase();
    if ((!url && !name) || (url && urls.has(url)) || (name && names.has(name))) continue;
    if (url) urls.add(url);
    if (name) names.add(name);
    merged.push(candidate);
  }
  return merged;
}

function projectExclusions(projectDir) {
  const exclusions = [];
  for (const filename of ['final-result.json', 'candidates.json', 'scored-candidates.json']) {
    for (const candidate of candidateArray(readJsonFile(path.join(projectDir, filename), []))) {
      const name = String(candidate.name || candidate.channel_name || '').trim();
      const url = String(candidate.url || candidate.channel_url || '').trim();
      if (name || url) exclusions.push({ name, url });
    }
  }
  return mergeCandidates([], exclusions);
}

function mergeProjectResult(projectDir, batchResult, reportUrl) {
  const outputPath = path.join(projectDir, 'final-result.json');
  const previous = readJsonFile(outputPath, {});
  const result = Object.assign({}, previous, batchResult, {
    status: batchResult.status === 'failed' ? 'partial' : (batchResult.status || 'completed'),
    checked_at: batchResult.checked_at || previous.checked_at || null,
    summary: [previous.summary, batchResult.summary].filter(Boolean).join('\n추가 조사: '),
    report_path: reportUrl,
    candidates: mergeCandidates(previous, batchResult)
  });
  writeJsonAtomic(outputPath, result);
  return result;
}

function updateProjectExecution(job, status, errorMessage = null) {
  if (!job.projectId || !job.projectDir) return;
  const manifestPath = path.join(job.projectDir, 'project.json');
  const manifest = readJsonFile(manifestPath);
  if (!manifest) return;
  const now = new Date().toISOString();
  const executions = Array.isArray(manifest.executions) ? manifest.executions : [];
  let execution = executions.find(item => item.run_id === job.id);
  if (!execution) {
    execution = { run_id: job.id, batch_number: job.batchNumber, started_at: job.startedAt };
    executions.push(execution);
  }
  execution.status = status;
  execution.error = errorMessage || null;
  if (status !== 'running') execution.finished_at = job.finishedAt || now;
  const savedResult = readJsonFile(path.join(job.projectDir, 'final-result.json'), {});
  const candidates = candidateArray(job.projectResult || job.partialResult || savedResult);
  manifest.executions = executions;
  manifest.status = status;
  manifest.updated_at = now;
  manifest.candidate_count = candidates.length;
  manifest.pass_count = candidates.filter(candidate => candidate.status === 'PASS').length;
  manifest.target_pass_count = Math.max(1, Number(job.targetPassCount || manifest.target_pass_count || 5));
  manifest.report_url = job.reportUrl;
  writeJsonAtomic(manifestPath, manifest);
}

function listProjects() {
  const projects = [];
  for (const entry of fs.readdirSync(PROJECTS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifest = readJsonFile(path.join(PROJECTS_DIR, entry.name, 'project.json'));
    if (!manifest || manifest.project_id !== entry.name) continue;
    projects.push(Object.assign({}, manifest, {
      project_path: path.join(PROJECTS_DIR, entry.name),
      report_available: fs.existsSync(path.join(PROJECTS_DIR, entry.name, 'influencer-report.html'))
    }));
  }
  return projects.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
}

function mergeProjectUiResults(finalResult, scoredResult) {
  const finalCandidates = candidateArray(finalResult);
  const scoredCandidates = candidateArray(scoredResult);
  if (!finalCandidates.length) return scoredResult;
  if (!scoredCandidates.length) return finalResult;

  const keysFor = candidate => [candidate && candidate.url, candidate && candidate.channel_url, candidate && candidate.name, candidate && candidate.channel_name]
    .map(value => String(value || '').trim().toLowerCase().replace(/\/+$/, ''))
    .filter(Boolean);
  const scoredByKey = new Map();
  scoredCandidates.forEach(candidate => keysFor(candidate).forEach(key => scoredByKey.set(key, candidate)));
  const matchedScored = new Set();
  const candidates = finalCandidates.map(candidate => {
    const scored = keysFor(candidate).map(key => scoredByKey.get(key)).find(Boolean);
    if (!scored) return candidate;
    matchedScored.add(scored);
    const finalEvidence = Array.isArray(candidate.advertising_evidence) ? candidate.advertising_evidence : [];
    const scoredEvidence = Array.isArray(scored.advertising_evidence) ? scored.advertising_evidence : [];
    return Object.assign({}, scored, candidate, {
      advertising_evidence: finalEvidence.length ? finalEvidence : scoredEvidence,
      advertising_detail: candidate.advertising_detail || scored.advertising_detail || '',
      videos: Array.isArray(candidate.videos) && candidate.videos.length ? candidate.videos : (scored.videos || [])
    });
  });
  scoredCandidates.filter(candidate => !matchedScored.has(candidate)).forEach(candidate => candidates.push(candidate));
  return Object.assign({}, scoredResult || {}, finalResult || {}, { candidates });
}

function projectPayload(projectId) {
  const { projectDir, manifest } = loadProject(projectId);
  const finalResult = readJsonFile(path.join(projectDir, 'final-result.json'));
  const scoredPayload = readJsonFile(path.join(projectDir, 'scored-candidates.json'));
  const scoredResult = scoredPayload ? scoredPayloadToUiResult(scoredPayload, manifest.report_url || projectReportUrl(projectId)) : null;
  return {
    project: Object.assign({}, manifest, {
      project_path: projectDir,
      report_available: fs.existsSync(path.join(projectDir, 'influencer-report.html'))
    }),
    result: mergeProjectUiResults(finalResult, scoredResult)
  };
}

function cleanupExecutionRoot(job) {
  const target = job && job.executionRoot;
  if (!target || !isPathInside(RUNS_DIR, target) || !path.basename(target).startsWith('research-')) return;
  try { fs.rmSync(target, { recursive: true, force: true }); } catch (_) {}
}

function buildPrompt(query, criteria, runDir, options = {}) {
  const safeCriteria = JSON.stringify(criteria, null, 2);
  const excludeChannels = Array.isArray(options.excludeChannels) ? options.excludeChannels : [];
  const expansionInstructions = options.isExpansion ? [
    '',
    '[Additional batch]',
    `This is sequential batch ${Math.max(2, Number(options.batchNumber || 2))}. Return up to 5 NEW candidates that are not in the exclusion list below.`,
    `The cumulative PASS target is ${Math.max(1, Number(options.targetPassCount || 5))}; the project currently has ${Math.max(0, Number(options.currentPassCount || 0))} PASS. Verify candidates sequentially and stop this batch as soon as the cumulative PASS target is reached, or after 5 new candidates have been verified.`,
    'Treat matching channel URLs as duplicates. Also avoid the same channel when only the channel name matches.',
    'Read the existing candidates.json, scored-candidates.json, final-result.json, and influencer-report.html in the project folder before discovery.',
    'Do not reopen or re-research an existing channel unless it is necessary only to repair a clearly incomplete saved record. Do a fresh discovery pass for new candidates.',
    'Append and de-duplicate the new verified raw records into the existing candidates.json. Then score the full cumulative candidates.json and overwrite scored-candidates.json and influencer-report.html with cumulative results.',
    'The final schema response for this batch must contain only newly researched candidates, up to 5. The files in the project folder must contain cumulative results.',
    '[Already shown channels — exclude]',
    JSON.stringify(excludeChannels, null, 2)
  ] : [];
  return [
    `Read the local skill instructions completely and follow them faithfully: ${LOCAL_SKILL_PATH}`,
    'The user already confirmed the request below. Do not ask a follow-up question; apply the provided structured criteria.',
    'Use public web discovery and the official Browser Harness skill for direct YouTube verification.',
    'A dedicated local headless Chrome instance was started for this run so Browser Harness cannot steal focus from the user\'s normal Chrome or desktop apps.',
    'BH_HOME, BH_RUNTIME_DIR, BH_TMP_DIR, BH_AGENT_WORKSPACE, BU_NAME, and BU_CDP_URL are preconfigured for that dedicated browser.',
    'Read the installed browser-harness skill completely, then invoke browser-harness with the preconfigured run daemon exactly as documented. Do not invoke the legacy browser-use command.',
    'Do not set or change BH_HOME, BROWSER_HARNESS_HOME, BH_RUNTIME_DIR, BH_RUNTIME_DIR_SHARED, BH_TMP_DIR, BH_AGENT_WORKSPACE, BU_NAME, BU_CDP_URL, or BU_CDP_WS. Do not connect to the user\'s regular Chrome, start a cloud browser, or substitute Computer Use.',
    'Do not mix longform and Shorts in one sample. If both are requested, evaluate them as separate cohorts.',
    'Do not relax required gates. Unknown public values must remain null. Use the skill scripts for scoring and HTML rendering.',
    'Each execution is capped at 5 candidates to reduce YouTube automation and bot-detection risk.',
    'Execute the research in this exact order: (1) broad public-web candidate discovery, (2) verify candidates one at a time with Browser Harness, (3) immediately after each single candidate is verified, append that raw record to cumulative candidates.json and run score_candidates.py over the full cumulative file to overwrite scored-candidates.json, (4) repeat the candidate checkpoint until this batch is done, (5) run render_report.py and write influencer-report.html, (6) visually QA that exact HTML with Browser Harness, (7) return the final schema result.',
    'Do not wait for the whole batch before the candidates.json and scored-candidates.json checkpoint. The local UI watches scored-candidates.json and must be able to show each newly verified PASS while the research phase continues.',
    'Write each JSON checkpoint as one complete valid JSON document so the UI never reads a partial file. Do not create scored-candidates.json before candidates.json, and do not create the HTML report before scored-candidates.json.',
    'For UI stage auditing, include the literal filename influencer-report.html in the Browser Harness command that opens the generated report for visual QA.',
    `This is the single persistent project folder. Read previous results from it and write all research outputs directly inside it, without batch subfolders: ${runDir}`,
    'Keep these cumulative filenames at the project-folder root: candidates.json, scored-candidates.json, influencer-report.html. Do not open the HTML report for the user or navigate the dashboard away from its UI; Browser Harness may open it only for visual QA.',
    'Return a final JSON object that exactly matches the supplied output schema. Candidate URLs and video URLs must be URLs you actually verified.',
    'For every verified advertising experience, copy advertising_evidence into the final candidate with one item per unique evidence video. Include video_title, video_url, source, exact_text, relationship_type, timestamp_seconds, and checked_at; do not leave verified video URLs only inside advertising_detail text.',
    'Map NEAR MATCH to the schema status value NEAR. Use evidence_completeness values such as 완전, 부분, or 부족.',
    'If no candidate passes, return verified NEAR/FAIL/UNVERIFIED candidates up to 5 and explain this in summary. Never fabricate candidates or metrics.',
    '',
    '[Confirmed user request]',
    query,
    '',
    '[Structured criteria]',
    safeCriteria,
    ...expansionInstructions
  ].join('\n');
}

function observePipelineEvent(job, event) {
  if (!job || !event || !job.pipelineStageStatus) return;
  const type = String(event.type || '');
  const item = event.item && typeof event.item === 'object' ? event.item : {};
  const itemType = String(item.type || '');
  const hay = `${itemType} ${JSON.stringify(item)}`.toLowerCase();
  const itemCompleted = type === 'item.completed' &&
    !['failed', 'cancelled'].includes(String(item.status || '').toLowerCase()) &&
    (item.exit_code == null || Number(item.exit_code) === 0);
  const itemStarted = type === 'item.started';

  if (type === 'turn.started') {
    markPipelineStage(job, 'criteria', '확정된 조사 기준이 실제 조사 실행에 전달되었습니다.');
  }
  if ((itemStarted || itemCompleted) && (itemType === 'web_search' || itemType === 'mcp_tool_call') && /web_search|search_query|google\.com\/search|bing\.com\/search/.test(hay)) {
    markPipelineStage(job, 'discovery', '공개 웹에서 후보를 검색하고 있습니다.', 'active');
  }
  if ((itemStarted || itemCompleted) && itemType === 'command_execution' && /browser-harness|browser_harness/.test(hay) && /youtube\.com|youtu\.be/.test(hay)) {
    markPipelineStage(job, 'verification', 'Browser Harness로 YouTube 채널·영상을 직접 검증하고 있습니다.', 'active');
  }
  if (itemStarted && itemType === 'command_execution' && /score_candidates\.py/.test(hay)) {
    markPipelineStage(job, 'scoring', 'score_candidates.py 계산·분류를 실행하고 있습니다.', 'active');
  }
  if (itemStarted && itemType === 'command_execution' && /render_report\.py/.test(hay)) {
    markPipelineStage(job, 'reporting', 'render_report.py로 HTML 보고서를 생성하고 있습니다.', 'active');
  }
  if (itemStarted && itemType === 'command_execution' && /browser-harness|browser_harness/.test(hay) && /influencer-report\.html/.test(hay)) {
    markPipelineStage(job, 'reportQa', '생성된 HTML 보고서를 Browser Harness로 검수하고 있습니다.', 'active');
  }

  observePipelineArtifacts(job);

  if (itemCompleted && itemType === 'command_execution' && /browser-harness|browser_harness/.test(hay) && /influencer-report\.html/.test(hay)) {
    const pipeline = inspectPipelineArtifacts(job);
    if (pipeline.artifacts.report.valid) {
      markPipelineStage(job, 'reportQa', '생성된 HTML 보고서의 Browser Harness 시각 검수가 완료되었습니다.');
    }
  }
}

function markPipelineStage(job, phase, message, status = 'completed') {
  const rank = { pending: 0, active: 1, completed: 2 };
  const current = job.pipelineStageStatus.get(phase) || 'pending';
  if (rank[status] <= rank[current]) return;
  job.pipelineStageStatus.set(phase, status);
  emit(job, { type: 'server.stage', source: 'server', phase, status, message });
}

function inspectPipelineArtifact(filePath, kind) {
  if (!fs.existsSync(filePath)) return { exists: false, valid: false, modified_at: null, size: 0 };
  try {
    const stat = fs.statSync(filePath);
    let valid = stat.isFile() && stat.size > 0;
    if (valid && kind === 'json') JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (valid && kind === 'html') valid = /<html[\s>]/i.test(fs.readFileSync(filePath, 'utf8'));
    return { exists: true, valid, modified_at: stat.mtime.toISOString(), size: stat.size };
  } catch (_) {
    return { exists: true, valid: false, modified_at: null, size: 0 };
  }
}

function observePipelineArtifacts(job) {
  const pipeline = inspectPipelineArtifacts(job);
  if (pipeline.artifacts.candidates.valid) {
    markPipelineStage(job, 'discovery', '공개 웹 후보 수집이 완료되었습니다.');
    markPipelineStage(job, 'verification', 'YouTube 직접 검증 데이터가 후보 원장에 저장되었습니다.');
    markPipelineStage(job, 'candidates', '검증 후보 원장 candidates.json 생성을 확인했습니다.');
  }
  if (pipeline.artifacts.scored.valid) {
    markPipelineStage(job, 'scoring', '계산·분류 결과 scored-candidates.json 생성을 확인했습니다.');
  }
  if (pipeline.artifacts.report.valid) {
    markPipelineStage(job, 'reporting', 'HTML 보고서 influencer-report.html 생성을 확인했습니다.');
  }
}

function inspectPipelineArtifacts(job) {
  const files = {
    candidates: { path: path.join(job.runDir, 'candidates.json'), kind: 'json' },
    scored: { path: path.join(job.runDir, 'scored-candidates.json'), kind: 'json' },
    report: { path: path.join(job.runDir, 'influencer-report.html'), kind: 'html' }
  };
  const artifacts = {};
  for (const [name, file] of Object.entries(files)) {
    artifacts[name] = inspectPipelineArtifact(file.path, file.kind);
  }
  const complete = Object.values(artifacts).every(item => item.valid);
  const ordered = complete &&
    new Date(artifacts.candidates.modified_at) <= new Date(artifacts.scored.modified_at) &&
    new Date(artifacts.scored.modified_at) <= new Date(artifacts.report.modified_at);
  return { complete, ordered, artifacts };
}

function updateProjectLiveCounts(job, liveResult) {
  if (!job.projectDir) return;
  const manifestPath = path.join(job.projectDir, 'project.json');
  const manifest = readJsonFile(manifestPath);
  if (!manifest) return;
  const candidates = candidateArray(liveResult);
  manifest.status = 'running';
  manifest.updated_at = new Date().toISOString();
  manifest.candidate_count = candidates.length;
  manifest.pass_count = candidates.filter(candidate => candidate.status === 'PASS').length;
  manifest.target_pass_count = Math.max(1, Number(job.targetPassCount || manifest.target_pass_count || 5));
  manifest.report_url = job.reportUrl;
  writeJsonAtomic(manifestPath, manifest);
}

function emitLiveScoredResult(job) {
  if (!job || !job.runDir || !['starting', 'running'].includes(job.status)) return;
  const scoredPath = path.join(job.runDir, 'scored-candidates.json');
  let raw;
  let payload;
  try {
    raw = fs.readFileSync(scoredPath, 'utf8');
    payload = JSON.parse(raw);
  } catch (_) {
    return;
  }
  const candidates = candidateArray(payload);
  if (!candidates.length) return;
  const signature = crypto.createHash('sha1').update(raw).digest('hex');
  if (signature === job.liveScoredSignature) return;
  job.liveScoredSignature = signature;
  job.partialResult = scoredPayloadToUiResult(payload, job.reportUrl);
  updateProjectLiveCounts(job, job.partialResult);
  emit(job, {
    type: 'server.partial_result',
    source: 'server',
    result: job.partialResult,
    project_id: job.projectId,
    project_path: job.projectDir,
    report_url: job.reportUrl,
    report_available: fs.existsSync(path.join(job.runDir, 'influencer-report.html')),
    batch_number: job.batchNumber,
    target_pass_count: job.targetPassCount
  });
}

function pollResearchArtifacts(job) {
  if (!job || !job.runDir || !job.pipelineStageStatus) return;
  observePipelineArtifacts(job);
  emitLiveScoredResult(job);
}

function startResearchArtifactPolling(job) {
  if (!job || job.artifactPoller) return;
  pollResearchArtifacts(job);
  job.artifactPoller = setInterval(() => pollResearchArtifacts(job), 750);
  if (typeof job.artifactPoller.unref === 'function') job.artifactPoller.unref();
}

function stopResearchArtifactPolling(job) {
  if (!job || !job.artifactPoller) return;
  clearInterval(job.artifactPoller);
  job.artifactPoller = null;
}

function buildExamplePrompt(seedQuery) {
  return [
    'Create one Korean natural-language request for finding YouTube influencers for a product sponsorship campaign.',
    'This is only a request-writing task. Do not browse the web, inspect files, call tools, or perform influencer research.',
    'Return a final JSON object that exactly matches the supplied output schema.',
    'The query must ask for Korean YouTubers and must request exactly 5 PASS results. Each execution verifies at most 5 candidates, and the UI automatically runs additional unique-candidate batches until the PASS target is met.',
    'Choose one concrete consumer product. Vary the product category and the condition structure instead of copying the seed request.',
    'Include 2 to 4 useful conditions selected from subscriber range, recent longform or Shorts sample size, average views, average or total comments, upload recency, preferred content context, or advertising experience.',
    'Keep longform and Shorts as separate cohorts when both are mentioned. Do not invent channel names or research results.',
    'Write the query in friendly, specific Korean that a non-technical user can edit.',
    'Write note as one short Korean sentence explaining how this example differs from the seed request.',
    '',
    '[Seed request to differ from]',
    seedQuery || '(none)'
  ].join('\n');
}

function buildCriteriaPrompt(query) {
  const evaluationDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
  return [
    'Interpret the Korean YouTube influencer discovery request below.',
    'This is only a request-understanding task. Do not browse the web, inspect files, call tools, or perform influencer research.',
    'Return a final JSON object that exactly matches the supplied output schema.',
    'Write confirmation_message as natural, friendly Korean addressed to the user. Do not assemble a mechanical keyword sentence and do not use awkward wording such as "한국어 상품을 정확히 채널 중".',
    'Preserve every explicit condition. Put only genuinely omitted defaults in assumptions.',
    'Defaults when omitted: market 한국, language 한국어, subscriber_max 100000, recent_video_count 3, recent_content_type longform, upload_recency_days 90, sponsored_content_required false, strictness strict, near_match_tolerance 0.1, require_complete_evidence true.',
    'If no comment rule is requested, use comment_rule total while leaving both comment thresholds null.',
    'If both longform and Shorts are requested, include both in content_cohorts and keep their samples separate. Otherwise include one cohort.',
    'The UI accepts a PASS target of at most 5 to reduce YouTube automation and bot-detection risk. Preserve the user number in requested_result_count, cap the PASS target result_count at 5, and set bot_limit_applied correctly.',
    `Set evaluation_date to ${evaluationDate}.`,
    'Do not invent channel names, metrics, or research findings.',
    '',
    '[User request]',
    query
  ].join('\n');
}

function parseJsonLines(job, chunk, streamName) {
  job[streamName] += chunk.toString('utf8');
  const lines = job[streamName].split(/\r?\n/);
  job[streamName] = lines.pop() || '';
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (streamName === 'stdoutBuffer') {
      try {
        const event = JSON.parse(line);
        const normalized = Object.assign({ source: 'codex' }, event);
        emit(job, normalized);
        observePipelineEvent(job, normalized);
      } catch (_) {
        emit(job, { type: 'codex.stdout', source: 'codex', text: line.slice(0, 2000) });
      }
    } else {
      emit(job, { type: 'codex.stderr', source: 'codex', text: line.slice(0, 2000) });
    }
  }
}

function withoutBrowserHarnessRunEnv(sourceEnv = process.env) {
  const cleanEnv = Object.assign({}, sourceEnv);
  for (const key of BROWSER_HARNESS_RUN_ENV_KEYS) delete cleanEnv[key];
  return cleanEnv;
}

function runBrowserHarnessProbe(env) {
  return spawnSync(BROWSER_HARNESS_BIN, [], {
    cwd: WORKSPACE,
    env,
    input: 'print(page_info())\n',
    encoding: 'utf8',
    timeout: 45000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    shell: BROWSER_HARNESS_NEEDS_SHELL
  });
}

function browserHarnessEndpointNames() {
  return process.platform === 'win32'
    ? ['bu.port']
    : ['bu.sock', 'bu.port'];
}

function findBrowserHarnessEndpoint(runtimeDir) {
  for (const endpointName of browserHarnessEndpointNames()) {
    const endpointPath = path.join(runtimeDir, endpointName);
    if (fs.existsSync(endpointPath)) {
      return {
        runtimeDir,
        endpointPath,
        endpointName,
        kind: path.extname(endpointName).slice(1)
      };
    }
  }
  return null;
}

function prepareBrowserRuntime(browserEnv, browserRuntimeDir) {
  const probe = runBrowserHarnessProbe(browserEnv);
  const sourceEndpoint = findBrowserHarnessEndpoint(browserRuntimeDir);

  if (probe.error || probe.status !== 0 || !sourceEndpoint) {
    const checkedPaths = browserHarnessEndpointNames().map(endpointName => path.join(browserRuntimeDir, endpointName));
    const details = String((probe.stderr || probe.stdout || (probe.error && probe.error.message) || '')).trim().slice(0, 1500);
    const err = new Error([
      'Browser Harness가 전용 백그라운드 Chrome에 연결되지 않았습니다.',
      `데몬 엔드포인트 확인 경로: ${checkedPaths.join(', ')}`,
      details
    ].filter(Boolean).join('\n'));
    err.statusCode = 503;
    throw err;
  }

  if (sourceEndpoint.kind === 'sock') {
    try {
      if (!fs.statSync(sourceEndpoint.endpointPath).isSocket()) throw new Error('Unix 소켓이 아닙니다.');
    } catch (error) {
      const err = new Error(`Browser Harness Unix 소켓 엔드포인트가 손상되었습니다: ${error.message}`);
      err.statusCode = 503;
      throw err;
    }
    return {
      runtimeDir: sourceEndpoint.runtimeDir,
      runtimeShared: '0',
      endpointKind: 'sock'
    };
  }

  try {
    const endpoint = JSON.parse(fs.readFileSync(sourceEndpoint.endpointPath, 'utf8'));
    if (!Number.isInteger(endpoint.port) || endpoint.port < 1 || endpoint.port > 65535 || typeof endpoint.token !== 'string' || !endpoint.token) {
      throw new Error('port 또는 token이 올바르지 않습니다.');
    }
  } catch (error) {
    const err = new Error(`Browser Harness 데몬 엔드포인트가 손상되었습니다: ${error.message}`);
    err.statusCode = 503;
    throw err;
  }

  return { runtimeDir: browserRuntimeDir, runtimeShared: '0', endpointKind: 'port' };
}

function createBrowserRuntimeDir(browserRunHome) {
  if (process.platform === 'win32') return path.join(browserRunHome, 'runtime');
  return fs.mkdtempSync(path.join('/tmp', 'youtube-bh-'));
}

function cleanupExternalBrowserRuntime(browserRuntimeDir) {
  if (process.platform === 'win32' || !browserRuntimeDir) return;
  const resolved = path.resolve(browserRuntimeDir);
  if (path.dirname(resolved) !== path.resolve('/tmp') || !path.basename(resolved).startsWith('youtube-bh-')) return;
  try { fs.rmSync(resolved, { recursive: true, force: true }); } catch (_) {}
}

function cleanupBrowserResources(job) {
  if (!job || job.browserResourcesCleaned) return;
  job.browserResourcesCleaned = true;
  if (job.browserEnv) {
    spawnSync(BROWSER_HARNESS_BIN, ['--reload'], {
      cwd: WORKSPACE,
      env: job.browserEnv,
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
      shell: BROWSER_HARNESS_NEEDS_SHELL
    });
  }
  stopBackgroundBrowser(job.backgroundBrowser);
  cleanupExternalBrowserRuntime(job.browserRuntimeDir);
}

function startCodexRun(query, criteria, options = {}) {
  const active = [...runs.values()].find(job => job.status === 'running' || job.status === 'starting');
  if (active) {
    const err = new Error('봇 탐지 위험 완화를 위해 한 번에 하나의 조사만 실행할 수 있습니다.');
    err.statusCode = 409;
    err.activeRunId = active.id;
    throw err;
  }

  const idPrefix = options.isExpansion ? 'more-' : '';
  const id = `research-${idPrefix}${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;
  let projectId;
  let projectDir;
  let project;
  if (options.isExpansion) {
    projectId = String(options.projectId || '').trim();
    if (!projectId) {
      const error = new Error('추가 조사에는 기존 프로젝트 ID가 필요합니다.');
      error.statusCode = 400;
      throw error;
    }
    ({ projectDir, manifest: project } = loadProject(projectId));
  } else {
    projectId = createProjectId(query, criteria);
    ({ projectDir, manifest: project } = createProject(query, criteria, projectId));
  }
  const storedExclusions = options.isExpansion ? projectExclusions(projectDir) : [];
  const currentPassCount = options.isExpansion ? Math.max(0, Number(project.pass_count || 0)) : 0;
  const currentTargetPassCount = Math.max(1, Number(project.target_pass_count || criteria.result_count || 5));
  const additionalPassCount = options.isExpansion ? Math.min(5, Math.max(0, Number(options.additionalPassCount || 0))) : 0;
  const targetPassCount = Math.min(100, currentTargetPassCount + additionalPassCount);
  const excludeChannels = mergeCandidates(storedExclusions, options.excludeChannels || [])
    .map(candidate => ({
      name: String(candidate.name || candidate.channel_name || '').trim(),
      url: String(candidate.url || candidate.channel_url || '').trim()
    }));
  const executionRoot = path.join(RUNS_DIR, id);
  fs.mkdirSync(executionRoot, { recursive: true });
  const browserRunHome = path.join(executionRoot, '.browser-harness');
  const browserRuntimeDir = createBrowserRuntimeDir(browserRunHome);
  const browserTmpDir = path.join(browserRunHome, 'tmp');
  const browserWorkspaceDir = path.join(browserRunHome, 'agent-workspace');
  fs.mkdirSync(browserRuntimeDir, { recursive: true });
  fs.mkdirSync(browserTmpDir, { recursive: true });
  fs.mkdirSync(browserWorkspaceDir, { recursive: true });
  let backgroundBrowser;
  let browserEnv;
  let browserRuntime;
  try {
    backgroundBrowser = startBackgroundBrowser({ profileDir: path.join(browserRunHome, 'chrome-profile') });
    browserEnv = Object.assign(withoutBrowserHarnessRunEnv(), {
      BROWSER_HARNESS_BIN: BROWSER_HARNESS_BIN,
      BH_HOME: browserRunHome,
      BROWSER_HARNESS_HOME: browserRunHome,
      BH_RUNTIME_DIR: browserRuntimeDir,
      BH_RUNTIME_DIR_SHARED: '0',
      BH_TMP_DIR: browserTmpDir,
      BH_AGENT_WORKSPACE: browserWorkspaceDir,
      BU_NAME: `youtube-${crypto.randomBytes(6).toString('hex')}`,
      BU_CDP_URL: backgroundBrowser.cdpUrl
    });
    browserRuntime = prepareBrowserRuntime(browserEnv, browserRuntimeDir);
  } catch (error) {
    if (browserEnv) {
      spawnSync(BROWSER_HARNESS_BIN, ['--reload'], {
        cwd: WORKSPACE,
        env: browserEnv,
        encoding: 'utf8',
        timeout: 5000,
        windowsHide: true,
        shell: BROWSER_HARNESS_NEEDS_SHELL
      });
    }
    stopBackgroundBrowser(backgroundBrowser);
    cleanupExternalBrowserRuntime(browserRuntimeDir);
    project.status = 'failed';
    project.last_error = error.message;
    project.updated_at = new Date().toISOString();
    writeJsonAtomic(path.join(projectDir, 'project.json'), project);
    if (isPathInside(RUNS_DIR, executionRoot) && path.basename(executionRoot).startsWith('research-')) {
      try { fs.rmSync(executionRoot, { recursive: true, force: true }); } catch (_) {}
    }
    throw error;
  }
  const outputPath = path.join(executionRoot, 'codex-result.json');
  const reportUrl = projectReportUrl(projectId);
  if (options.isExpansion && targetPassCount !== currentTargetPassCount) {
    project.target_pass_count = targetPassCount;
    project.updated_at = new Date().toISOString();
    writeJsonAtomic(path.join(projectDir, 'project.json'), project);
  }
  const prompt = buildPrompt(query, criteria, projectDir, Object.assign({}, options, { excludeChannels, currentPassCount, targetPassCount }));
  const job = {
    id,
    status: 'starting',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    exitCode: null,
    error: null,
    result: null,
    events: [],
    listeners: new Set(),
    stdoutBuffer: '',
    stderrBuffer: '',
    child: null,
    outputPath,
    runDir: projectDir,
    executionRoot,
    projectId,
    projectDir,
    project,
    reportUrl,
    isExpansion: Boolean(options.isExpansion),
    batchNumber: Math.max(1, Number(options.batchNumber || 1)),
    targetPassCount,
    baselineCandidateCount: storedExclusions.length,
    pipelineStageStatus: new Map(),
    backgroundBrowser,
    browserEnv,
    browserRuntimeDir,
    browserResourcesCleaned: false,
    liveScoredSignature: null,
    partialResult: null,
    artifactPoller: null
  };
  runs.set(id, job);
  updateProjectExecution(job, 'running');
  startResearchArtifactPolling(job);

  const args = [
    'exec', '--json', '--ephemeral', '--color', 'never',
    '--sandbox', CODEX_SANDBOX,
    '-c', 'sandbox_workspace_write.network_access=true',
    '--skip-git-repo-check',
    '-C', WORKSPACE,
    '--output-schema', SCHEMA_PATH,
    '--output-last-message', outputPath,
    '-'
  ];

  emit(job, {
    type: 'server.started',
    source: 'server',
    run_id: id,
    started_at: job.startedAt,
    batch_number: job.batchNumber,
    baseline_candidate_count: job.baselineCandidateCount,
    target_pass_count: job.targetPassCount,
    project_id: projectId,
    project_path: projectDir,
    report_url: reportUrl,
    command: `codex exec --json --ephemeral --sandbox ${CODEX_SANDBOX} -c sandbox_workspace_write.network_access=true --output-schema result-schema.json -`
  });

  const child = spawn(CODEX_BIN, args, {
    cwd: WORKSPACE,
    env: Object.assign(browserEnv, {
      NO_COLOR: '1',
      BH_RUNTIME_DIR: browserRuntime.runtimeDir,
      BH_RUNTIME_DIR_SHARED: browserRuntime.runtimeShared
    }),
    windowsHide: true,
    shell: CODEX_NEEDS_SHELL
  });
  job.child = child;
  job.status = 'running';
  child.stdout.on('data', chunk => parseJsonLines(job, chunk, 'stdoutBuffer'));
  child.stderr.on('data', chunk => parseJsonLines(job, chunk, 'stderrBuffer'));
  child.on('error', error => {
    pollResearchArtifacts(job);
    stopResearchArtifactPolling(job);
    job.status = 'failed';
    job.error = error.message;
    job.finishedAt = new Date().toISOString();
    updateProjectExecution(job, 'failed', error.message);
    emit(job, { type: 'server.failed', source: 'server', message: error.message });
    cleanupBrowserResources(job);
    cleanupExecutionRoot(job);
    finishStreams(job);
  });
  child.on('close', code => {
    pollResearchArtifacts(job);
    stopResearchArtifactPolling(job);
    cleanupBrowserResources(job);
    if (job.status === 'cancelled' || job.status === 'failed') {
      cleanupExecutionRoot(job);
      return;
    }
    job.exitCode = code;
    job.finishedAt = new Date().toISOString();
    if (job.stdoutBuffer.trim()) parseJsonLines(job, '\n', 'stdoutBuffer');
    if (job.stderrBuffer.trim()) parseJsonLines(job, '\n', 'stderrBuffer');
    try {
      const raw = fs.readFileSync(outputPath, 'utf8').trim();
      job.result = JSON.parse(raw);
      job.result.report_path = job.reportUrl;
      job.projectResult = mergeProjectResult(job.projectDir, job.result, job.reportUrl);
      observePipelineArtifacts(job);
      const pipeline = inspectPipelineArtifacts(job);
      emit(job, { type: 'server.pipeline', source: 'server', pipeline });
      emit(job, {
        type: 'server.result',
        source: 'server',
        result: job.result,
        project_id: job.projectId,
        project_path: job.projectDir,
        report_url: job.reportUrl
      });
      if (job.result.status === 'failed') {
        job.status = 'failed';
        job.error = job.result.summary || 'Codex가 검증을 완료하지 못했습니다.';
        updateProjectExecution(job, 'failed', job.error);
        emit(job, { type: 'server.failed', source: 'server', exit_code: code, message: job.error });
      } else {
        job.status = code === 0 ? 'completed' : 'partial';
        updateProjectExecution(job, job.status);
        const latestProject = readJsonFile(path.join(job.projectDir, 'project.json'), {});
        emit(job, {
          type: 'server.completed',
          source: 'server',
          exit_code: code,
          status: job.status,
          project_id: job.projectId,
          project_path: job.projectDir,
          report_url: job.reportUrl,
          pass_count: latestProject.pass_count || 0,
          target_pass_count: latestProject.target_pass_count || 5,
          candidate_count: latestProject.candidate_count || 0
        });
      }
    } catch (error) {
      job.status = 'failed';
      job.error = code === 0 ? `최종 구조화 결과를 읽지 못했습니다: ${error.message}` : `Codex CLI가 종료 코드 ${code}로 끝났습니다.`;
      updateProjectExecution(job, 'failed', job.error);
      emit(job, { type: 'server.failed', source: 'server', exit_code: code, message: job.error });
    }
    cleanupExecutionRoot(job);
    setTimeout(() => finishStreams(job), 100);
  });
  child.stdin.end(prompt, 'utf8');
  return job;
}

function startExampleRun(seedQuery) {
  const active = [...runs.values()].find(job => job.status === 'running' || job.status === 'starting');
  if (active) {
    const err = new Error('현재 Codex 작업이 끝난 뒤 다른 예를 만들어 주세요.');
    err.statusCode = 409;
    err.activeRunId = active.id;
    throw err;
  }

  const id = `example-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;
  const runDir = path.join(RUNS_DIR, id);
  fs.mkdirSync(runDir, { recursive: true });
  const outputPath = path.join(runDir, 'example-result.json');
  const prompt = buildExamplePrompt(seedQuery);
  const job = {
    id,
    kind: 'example',
    status: 'starting',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    exitCode: null,
    error: null,
    result: null,
    events: [],
    listeners: new Set(),
    stdoutBuffer: '',
    stderrBuffer: '',
    child: null,
    outputPath
  };
  runs.set(id, job);

  const args = [
    'exec', '--json', '--ephemeral', '--color', 'never',
    '--sandbox', 'read-only',
    '--skip-git-repo-check',
    '-C', WORKSPACE,
    '--output-schema', EXAMPLE_SCHEMA_PATH,
    '--output-last-message', outputPath,
    '-'
  ];

  emit(job, {
    type: 'server.started',
    source: 'server',
    job_kind: 'example',
    run_id: id,
    command: 'codex exec --json --ephemeral --sandbox read-only --output-schema example-schema.json -'
  });

  const child = spawn(CODEX_BIN, args, {
    cwd: WORKSPACE,
    env: Object.assign({}, process.env, { NO_COLOR: '1' }),
    windowsHide: true,
    shell: CODEX_NEEDS_SHELL
  });
  job.child = child;
  job.status = 'running';
  child.stdout.on('data', chunk => parseJsonLines(job, chunk, 'stdoutBuffer'));
  child.stderr.on('data', chunk => parseJsonLines(job, chunk, 'stderrBuffer'));
  child.on('error', error => {
    job.status = 'failed';
    job.error = error.message;
    job.finishedAt = new Date().toISOString();
    emit(job, { type: 'server.failed', source: 'server', job_kind: 'example', message: error.message });
    finishStreams(job);
  });
  child.on('close', code => {
    if (job.status === 'cancelled' || job.status === 'failed') return;
    job.exitCode = code;
    job.finishedAt = new Date().toISOString();
    if (job.stdoutBuffer.trim()) parseJsonLines(job, '\n', 'stdoutBuffer');
    if (job.stderrBuffer.trim()) parseJsonLines(job, '\n', 'stderrBuffer');
    try {
      const raw = fs.readFileSync(outputPath, 'utf8').trim();
      const result = JSON.parse(raw);
      if (typeof result.query !== 'string' || result.query.trim().length < 20) throw new Error('생성된 요청문이 너무 짧습니다.');
      job.result = { query: result.query.trim(), note: String(result.note || '').trim() };
      emit(job, { type: 'server.result', source: 'server', job_kind: 'example', result: job.result });
      job.status = code === 0 ? 'completed' : 'partial';
      emit(job, { type: 'server.completed', source: 'server', job_kind: 'example', exit_code: code, status: job.status });
    } catch (error) {
      job.status = 'failed';
      job.error = code === 0 ? `새 요청 예시를 읽지 못했습니다: ${error.message}` : `Codex CLI가 종료 코드 ${code}로 끝났습니다.`;
      emit(job, { type: 'server.failed', source: 'server', job_kind: 'example', exit_code: code, message: job.error });
    }
    setTimeout(() => finishStreams(job), 100);
  });
  child.stdin.end(prompt, 'utf8');
  return job;
}

function startCriteriaRun(query) {
  const active = [...runs.values()].find(job => job.status === 'running' || job.status === 'starting');
  if (active) {
    const err = new Error('현재 Codex 작업이 끝난 뒤 조건을 확인해 주세요.');
    err.statusCode = 409;
    err.activeRunId = active.id;
    throw err;
  }

  const id = `criteria-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;
  const runDir = path.join(RUNS_DIR, id);
  fs.mkdirSync(runDir, { recursive: true });
  const outputPath = path.join(runDir, 'criteria-result.json');
  const prompt = buildCriteriaPrompt(query);
  const job = {
    id,
    kind: 'criteria',
    status: 'starting',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    exitCode: null,
    error: null,
    result: null,
    events: [],
    listeners: new Set(),
    stdoutBuffer: '',
    stderrBuffer: '',
    child: null,
    outputPath
  };
  runs.set(id, job);

  const args = [
    'exec', '--json', '--ephemeral', '--color', 'never',
    '--sandbox', 'read-only',
    '--skip-git-repo-check',
    '-C', WORKSPACE,
    '--output-schema', CRITERIA_SCHEMA_PATH,
    '--output-last-message', outputPath,
    '-'
  ];

  emit(job, {
    type: 'server.started',
    source: 'server',
    job_kind: 'criteria',
    run_id: id,
    command: 'codex exec --json --ephemeral --sandbox read-only --output-schema criteria-schema.json -'
  });

  const child = spawn(CODEX_BIN, args, {
    cwd: WORKSPACE,
    env: Object.assign({}, process.env, { NO_COLOR: '1' }),
    windowsHide: true,
    shell: CODEX_NEEDS_SHELL
  });
  job.child = child;
  job.status = 'running';
  child.stdout.on('data', chunk => parseJsonLines(job, chunk, 'stdoutBuffer'));
  child.stderr.on('data', chunk => parseJsonLines(job, chunk, 'stderrBuffer'));
  child.on('error', error => {
    job.status = 'failed';
    job.error = error.message;
    job.finishedAt = new Date().toISOString();
    emit(job, { type: 'server.failed', source: 'server', job_kind: 'criteria', message: error.message });
    finishStreams(job);
  });
  child.on('close', code => {
    if (job.status === 'cancelled' || job.status === 'failed') return;
    job.exitCode = code;
    job.finishedAt = new Date().toISOString();
    if (job.stdoutBuffer.trim()) parseJsonLines(job, '\n', 'stdoutBuffer');
    if (job.stderrBuffer.trim()) parseJsonLines(job, '\n', 'stderrBuffer');
    try {
      const raw = fs.readFileSync(outputPath, 'utf8').trim();
      const result = JSON.parse(raw);
      if (typeof result.confirmation_message !== 'string' || !result.criteria || typeof result.criteria !== 'object') {
        throw new Error('필수 조건 해석 필드가 없습니다.');
      }
      const requested = Math.min(100, Math.max(1, Number(result.criteria.requested_result_count || result.criteria.result_count || 5)));
      result.criteria.requested_result_count = requested;
      result.criteria.result_count = Math.min(5, Math.max(1, Number(result.criteria.result_count || requested)));
      result.criteria.bot_limit_applied = requested > 5;
      job.result = {
        confirmation_message: result.confirmation_message.trim(),
        assumptions: Array.isArray(result.assumptions) ? result.assumptions.map(value => String(value).trim()).filter(Boolean) : [],
        criteria: result.criteria
      };
      emit(job, { type: 'server.result', source: 'server', job_kind: 'criteria', result: job.result });
      job.status = code === 0 ? 'completed' : 'partial';
      emit(job, { type: 'server.completed', source: 'server', job_kind: 'criteria', exit_code: code, status: job.status });
    } catch (error) {
      job.status = 'failed';
      job.error = code === 0 ? `조건 해석 결과를 읽지 못했습니다: ${error.message}` : `Codex CLI가 종료 코드 ${code}로 끝났습니다.`;
      emit(job, { type: 'server.failed', source: 'server', job_kind: 'criteria', exit_code: code, message: job.error });
    }
    setTimeout(() => finishStreams(job), 100);
  });
  child.stdin.end(prompt, 'utf8');
  return job;
}

function cancelJob(job) {
  if (!job || !['starting', 'running'].includes(job.status)) return false;
  pollResearchArtifacts(job);
  stopResearchArtifactPolling(job);
  job.status = 'cancelled';
  job.finishedAt = new Date().toISOString();
  if (job.child && !job.child.killed) job.child.kill();
  updateProjectExecution(job, 'cancelled', '사용자가 조사를 중지했습니다.');
  emit(job, { type: 'server.cancelled', source: 'server', message: '사용자가 조사를 중지했습니다.' });
  cleanupBrowserResources(job);
  cleanupExecutionRoot(job);
  setTimeout(() => finishStreams(job), 100);
  return true;
}

function serveFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.md': 'text/markdown; charset=utf-8',
    '.png': 'image/png'
  };
  fs.readFile(filePath, (error, data) => {
    if (error) return json(res, error.code === 'ENOENT' ? 404 : 500, { error: '파일을 열 수 없습니다.' });
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}

const versionProbe = spawnSync(CODEX_BIN, ['--version'], {
  cwd: WORKSPACE,
  encoding: 'utf8',
  windowsHide: true,
  shell: CODEX_NEEDS_SHELL
});
const codexVersion = String(versionProbe.stdout || versionProbe.stderr || '').trim();
const browserHarnessVersionProbe = spawnSync(BROWSER_HARNESS_BIN, ['--version'], {
  cwd: WORKSPACE,
  encoding: 'utf8',
  windowsHide: true,
  shell: BROWSER_HARNESS_NEEDS_SHELL
});
const browserHarnessVersion = String(browserHarnessVersionProbe.stdout || browserHarnessVersionProbe.stderr || '').trim();
const backgroundChromeBin = resolveChromeBin();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  if (req.method === 'GET' && url.pathname === '/api/health') {
    return json(res, 200, {
      ok: versionProbe.status === 0 && browserHarnessVersionProbe.status === 0,
      codex_version: codexVersion || null,
      browser_harness_ready: browserHarnessVersionProbe.status === 0 && Boolean(backgroundChromeBin),
      browser_harness_version: browserHarnessVersion || null,
      background_browser: backgroundChromeBin ? 'local-headless-chrome' : null,
      workspace: WORKSPACE,
      projects_path: PROJECTS_DIR,
      requested_workspace: REQUESTED_WORKSPACE,
      sandbox: CODEX_SANDBOX,
      network_access: CODEX_SANDBOX === 'workspace-write',
      active_run_id: ([...runs.values()].find(job => ['starting', 'running'].includes(job.status)) || {}).id || null
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/projects') {
    return json(res, 200, { projects: listProjects(), projectsPath: PROJECTS_DIR });
  }

  const projectMatch = url.pathname.match(/^\/api\/projects\/([^/]+)(?:\/(report|open-folder))?$/);
  if (projectMatch) {
    try {
      const projectId = decodeURIComponent(projectMatch[1]);
      const { projectDir } = loadProject(projectId);
      const projectAction = projectMatch[2] || null;
      if (!projectAction && req.method === 'GET') return json(res, 200, projectPayload(projectId));
      if (projectAction === 'report' && req.method === 'GET') return serveFile(res, path.join(projectDir, 'influencer-report.html'));
      if (projectAction === 'open-folder' && req.method === 'POST') {
        const opener = await openProjectFolder(projectDir);
        return json(res, 200, { ok: true, opener, projectPath: projectDir });
      }
      return json(res, 405, { error: '지원하지 않는 프로젝트 작업입니다.' });
    } catch (error) {
      return json(res, error.statusCode || 400, { error: error.message });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/runs') {
    try {
      const raw = await readBody(req);
      const body = JSON.parse(raw || '{}');
      const query = String(body.query || '').trim();
      if (query.length < 2 || query.length > 8000) return json(res, 400, { error: '조사 요청은 2~8,000자로 입력해 주세요.' });
      const criteria = body.criteria && typeof body.criteria === 'object' ? body.criteria : {};
      criteria.result_count = Math.min(5, Math.max(1, Number(criteria.result_count || 5)));
      const excludeChannels = (Array.isArray(body.exclude_channels) ? body.exclude_channels : []).slice(0, 100).map(channel => ({
        name: String((channel && channel.name) || '').trim().slice(0, 200),
        url: String((channel && channel.url) || '').trim().slice(0, 1000)
      })).filter(channel => channel.name || channel.url);
      const projectId = String(body.project_id || '').trim();
      const isExpansion = Boolean(body.is_expansion);
      if (isExpansion && !projectId) return json(res, 400, { error: '추가 조사에는 기존 프로젝트 ID가 필요합니다.' });
      const rawAdditionalPassCount = body.additional_pass_count == null ? 0 : Number(body.additional_pass_count);
      if (!Number.isInteger(rawAdditionalPassCount) || rawAdditionalPassCount < 0 || rawAdditionalPassCount > 5) {
        return json(res, 400, { error: '추가할 PASS 목표 인원은 1~5명 중에서 선택해 주세요.' });
      }
      const batchNumber = Math.max(1, Math.min(20, Number(body.batch_number || (isExpansion ? 2 : 1))));
      const job = startCodexRun(query, criteria, { isExpansion, batchNumber, excludeChannels, projectId, additionalPassCount: rawAdditionalPassCount });
      return json(res, 202, {
        runId: job.id,
        eventsUrl: `/api/runs/${job.id}/events`,
        isExpansion,
        batchNumber,
        projectId: job.projectId,
        projectPath: job.projectDir,
        reportUrl: job.reportUrl,
        startedAt: job.startedAt,
        targetPassCount: job.targetPassCount,
        baselineCandidateCount: job.baselineCandidateCount
      });
    } catch (error) {
      return json(res, error.statusCode || 400, { error: error.message, activeRunId: error.activeRunId || null });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/examples') {
    try {
      const raw = await readBody(req);
      const body = JSON.parse(raw || '{}');
      const seedQuery = String(body.seed_query || '').trim();
      if (seedQuery.length > 8000) return json(res, 400, { error: '기존 요청은 8,000자 이하로 입력해 주세요.' });
      const job = startExampleRun(seedQuery);
      return json(res, 202, { runId: job.id, eventsUrl: `/api/runs/${job.id}/events` });
    } catch (error) {
      return json(res, error.statusCode || 400, { error: error.message, activeRunId: error.activeRunId || null });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/criteria') {
    try {
      const raw = await readBody(req);
      const body = JSON.parse(raw || '{}');
      const query = String(body.query || '').trim();
      if (query.length < 2 || query.length > 8000) return json(res, 400, { error: '조건 확인 요청은 2~8,000자로 입력해 주세요.' });
      const job = startCriteriaRun(query);
      return json(res, 202, { runId: job.id, eventsUrl: `/api/runs/${job.id}/events` });
    } catch (error) {
      return json(res, error.statusCode || 400, { error: error.message, activeRunId: error.activeRunId || null });
    }
  }

  const runMatch = url.pathname.match(/^\/api\/runs\/([^/]+)(?:\/(events))?$/);
  if (runMatch) {
    const job = runs.get(runMatch[1]);
    if (!job) return json(res, 404, { error: '실행 기록을 찾을 수 없습니다.' });
    if (req.method === 'GET' && runMatch[2] === 'events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      res.write(': connected\n\n');
      for (const event of job.events) res.write(`data: ${JSON.stringify(event)}\n\n`);
      if (['completed', 'partial', 'failed', 'cancelled'].includes(job.status)) return res.end();
      job.listeners.add(res);
      req.on('close', () => job.listeners.delete(res));
      return;
    }
    if (req.method === 'GET') return json(res, 200, publicRun(job));
    if (req.method === 'DELETE') return json(res, cancelJob(job) ? 202 : 409, publicRun(job));
  }

  if (req.method !== 'GET') return json(res, 405, { error: '지원하지 않는 요청입니다.' });
  const relative = url.pathname === '/' ? 'Influencer Finder.dc.html' : decodeURIComponent(url.pathname.slice(1));
  const filePath = path.resolve(ROOT, relative);
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) return json(res, 403, { error: '허용되지 않은 경로입니다.' });
  return serveFile(res, filePath);
});

function shutdown() {
  for (const job of runs.values()) cancelJob(job);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 3000).unref();
}
if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`YouTube Influencer Finder: http://${HOST}:${PORT}`);
    console.log(`Codex CLI: ${codexVersion || 'not detected'}`);
    console.log(`Browser Harness: ${browserHarnessVersion || 'not detected'}`);
    if (WORKSPACE !== REQUESTED_WORKSPACE) console.log(`Writable workspace adjusted to: ${WORKSPACE}`);
  });
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = {
  server,
  publicRun,
  candidateArray,
  advertisingExperienceLabel,
  videoAdvertisingLabel,
  verifiedYouTubeUrl,
  advertisingEvidenceToUi,
  scoredCandidateToUi,
  scoredPayloadToUiResult,
  mergeCandidates,
  mergeProjectUiResults,
  projectPayload,
  buildPrompt,
  updateProjectExecution,
  updateProjectLiveCounts
};
