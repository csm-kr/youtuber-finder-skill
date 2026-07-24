'use strict';

(function attachProgressEstimate(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.YouTubeInfluencerProgress = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createProgressEstimate() {
  const STAGE_WEIGHTS = Object.freeze({
    connection: 2,
    criteria: 3,
    discovery: 12,
    verification: 55,
    candidates: 5,
    scoring: 7,
    reporting: 7,
    reportQa: 5,
    result: 4
  });
  const DEFAULT_ESTIMATED_TOTAL_MS = 20 * 60 * 1000;

  function roundToMinute(ms) {
    return Math.max(60 * 1000, Math.round(Number(ms || 0) / (60 * 1000)) * 60 * 1000);
  }

  function durationLabel(ms, exact = false) {
    const totalSeconds = Math.max(0, Math.round(Number(ms || 0) / 1000));
    if (!exact && totalSeconds < 60) return '1분 미만';
    if (!exact) {
      const roundedMinutes = Math.max(1, Math.round(totalSeconds / 60));
      if (roundedMinutes < 60) return `${roundedMinutes}분`;
      const hours = Math.floor(roundedMinutes / 60);
      const minutes = roundedMinutes % 60;
      return `${hours}시간${minutes ? ` ${minutes}분` : ''}`;
    }
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    if (hours) return `${hours}시간 ${minutes}분`;
    if (minutes) return `${minutes}분 ${seconds}초`;
    return `${seconds}초`;
  }

  function progressPercent(steps, statuses, candidateCount, runStatus) {
    let progress = 0;
    for (const step of steps || []) {
      const weight = STAGE_WEIGHTS[step.key] || 0;
      const status = (statuses && statuses[step.key]) || 'pending';
      if (status === 'completed') {
        progress += weight;
      } else if (status === 'active') {
        const activeFraction = step.key === 'verification'
          ? Math.min(0.9, Math.max(0.08, Number(candidateCount || 0) / 5))
          : 0.25;
        progress += weight * activeFraction;
      }
    }
    if (runStatus === 'completed') return 100;
    if (runStatus === 'starting' || runStatus === 'running') return Math.round(Math.max(1, Math.min(98, progress)));
    return Math.round(Math.max(0, Math.min(100, progress)));
  }

  function estimateProgress(options = {}) {
    const steps = Array.isArray(options.steps) ? options.steps : [];
    const statuses = options.statuses && typeof options.statuses === 'object' ? options.statuses : {};
    const runStatus = options.runStatus || 'idle';
    const progress = progressPercent(steps, statuses, options.candidateCount, runStatus);
    const startedAt = new Date(options.startedAt || 0).getTime();
    const finishedAt = new Date(options.finishedAt || 0).getTime();
    const suppliedNow = Number(options.now);
    const now = Number.isFinite(finishedAt) && finishedAt > 0
      ? finishedAt
      : (Number.isFinite(suppliedNow) ? suppliedNow : Date.now());
    const elapsed = Number.isFinite(startedAt) && startedAt > 0 ? Math.max(0, now - startedAt) : 0;
    const elapsedBeforeBatchMs = Math.max(0, Number(options.elapsedBeforeBatchMs || 0));
    const totalElapsedMs = elapsedBeforeBatchMs + elapsed;
    const suppliedEstimatedTotalMs = roundToMinute(options.estimatedTotalMs || DEFAULT_ESTIMATED_TOTAL_MS);
    const running = runStatus === 'starting' || runStatus === 'running';
    const estimatedTotalMs = suppliedEstimatedTotalMs;

    let remainingMs = Math.max(0, estimatedTotalMs - elapsed);
    const elapsedLabel = durationLabel(elapsed, true);
    const totalElapsedLabel = durationLabel(totalElapsedMs, true);
    let estimateExceeded = running && elapsed >= estimatedTotalMs;
    let remainingLabel = estimateExceeded
      ? '예상 초과 · 진행 중'
      : (remainingMs > 0 ? `약 ${durationLabel(remainingMs)}` : '0초');
    let estimatedTotalLabel = `약 ${durationLabel(estimatedTotalMs)}`;
    if (runStatus === 'completed') {
      remainingMs = 0;
      remainingLabel = '0초';
      estimatedTotalLabel = elapsedLabel;
      estimateExceeded = false;
    } else if (runStatus === 'failed' || runStatus === 'cancelled') {
      remainingMs = 0;
      remainingLabel = '0초';
      estimateExceeded = false;
    }
    const timeLabel = `전체 조사 경과 ${totalElapsedLabel} · 이번 묶음 경과 ${elapsedLabel} · 이번 묶음 남은 예상 ${remainingLabel}`;

    const activeStep = steps.find(step => statuses[step.key] === 'active');
    const completedSteps = steps.filter(step => statuses[step.key] === 'completed');
    const phaseLabel = runStatus === 'completed'
      ? '전체 조사 완료'
      : (activeStep ? activeStep.name : (completedSteps.length ? completedSteps[completedSteps.length - 1].name : '조사 준비 중'));

    return {
      progress,
      elapsedMs: elapsed,
      elapsedLabel,
      elapsedBeforeBatchMs,
      totalElapsedMs,
      totalElapsedLabel,
      remainingMs,
      remainingLabel,
      estimateExceeded,
      estimatedTotalMs,
      estimatedTotalLabel,
      timeLabel,
      phaseLabel
    };
  }

  return {
    STAGE_WEIGHTS,
    DEFAULT_ESTIMATED_TOTAL_MS,
    durationLabel,
    progressPercent,
    estimateProgress
  };
});
