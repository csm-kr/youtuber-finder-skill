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
  const MIN_OBSERVED_TOTAL_MS = 5 * 60 * 1000;
  const MAX_OBSERVED_TOTAL_MS = 90 * 60 * 1000;
  const ESTIMATE_REVIEW_INTERVAL_MS = 60 * 1000;
  const MIN_ESTIMATE_CHANGE_MS = 2 * 60 * 1000;
  const MAX_ESTIMATE_STEP_MS = 2 * 60 * 1000;

  function clamp(value, minimum, maximum) {
    return Math.min(maximum, Math.max(minimum, value));
  }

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

  function reviseEstimatedTotal(options = {}) {
    const current = roundToMinute(options.currentEstimatedTotalMs || DEFAULT_ESTIMATED_TOTAL_MS);
    const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
    const elapsed = Math.max(0, Number(options.elapsedMs || 0));
    const progress = clamp(Number(options.progress || 0), 0, 100);
    const suppliedReviewedAt = Number(options.lastReviewedAt);
    const lastReviewedAt = Number.isFinite(suppliedReviewedAt) && suppliedReviewedAt > 0
      ? suppliedReviewedAt
      : Math.max(0, now - elapsed);
    const runStatus = String(options.runStatus || 'running');
    const running = runStatus === 'starting' || runStatus === 'running';

    if (!running || elapsed <= 0 || progress < 4 || now - lastReviewedAt < ESTIMATE_REVIEW_INTERVAL_MS) {
      return { estimatedTotalMs: current, reviewedAt: lastReviewedAt, changed: false };
    }

    const observedTotal = clamp(elapsed * 100 / progress, MIN_OBSERVED_TOTAL_MS, MAX_OBSERVED_TOTAL_MS);
    const blendedTarget = roundToMinute((current + observedTotal) / 2);
    const minimumRemaining = progress >= 95 ? 60 * 1000 : 2 * 60 * 1000;
    const requiredTotal = roundToMinute(elapsed + minimumRemaining);
    const target = Math.max(blendedTarget, requiredTotal);
    const difference = target - current;
    let next = current;

    if (Math.abs(difference) >= MIN_ESTIMATE_CHANGE_MS) {
      next = current + Math.sign(difference) * Math.min(Math.abs(difference), MAX_ESTIMATE_STEP_MS);
    }
    next = Math.max(roundToMinute(next), requiredTotal);

    return {
      estimatedTotalMs: next,
      reviewedAt: now,
      changed: next !== current
    };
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
    const suppliedEstimatedTotalMs = roundToMinute(options.estimatedTotalMs || DEFAULT_ESTIMATED_TOTAL_MS);
    const running = runStatus === 'starting' || runStatus === 'running';
    const estimatedTotalMs = running
      ? Math.max(suppliedEstimatedTotalMs, roundToMinute(elapsed + 60 * 1000))
      : suppliedEstimatedTotalMs;

    let remainingMs = Math.max(0, estimatedTotalMs - elapsed);
    const elapsedLabel = durationLabel(elapsed, true);
    let remainingLabel = remainingMs > 0 ? `약 ${durationLabel(remainingMs)}` : '0초';
    let estimatedTotalLabel = `약 ${durationLabel(estimatedTotalMs)}`;
    if (runStatus === 'completed') {
      remainingMs = 0;
      remainingLabel = '0초';
      estimatedTotalLabel = elapsedLabel;
    } else if (runStatus === 'failed' || runStatus === 'cancelled') {
      remainingMs = 0;
      remainingLabel = '0초';
    }
    const timeLabel = `경과시간 ${elapsedLabel} · 남은시간 ${remainingLabel} · 전체 예상시간 ${estimatedTotalLabel}`;

    const activeStep = steps.find(step => statuses[step.key] === 'active');
    const completedSteps = steps.filter(step => statuses[step.key] === 'completed');
    const phaseLabel = runStatus === 'completed'
      ? '전체 조사 완료'
      : (activeStep ? activeStep.name : (completedSteps.length ? completedSteps[completedSteps.length - 1].name : '조사 준비 중'));

    return {
      progress,
      elapsedMs: elapsed,
      elapsedLabel,
      remainingMs,
      remainingLabel,
      estimatedTotalMs,
      estimatedTotalLabel,
      timeLabel,
      phaseLabel
    };
  }

  return {
    STAGE_WEIGHTS,
    DEFAULT_ESTIMATED_TOTAL_MS,
    ESTIMATE_REVIEW_INTERVAL_MS,
    durationLabel,
    progressPercent,
    reviseEstimatedTotal,
    estimateProgress
  };
});
