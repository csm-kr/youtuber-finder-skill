'use strict';

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const DEFAULT_START_TIMEOUT_MS = 15000;
const waitArray = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(milliseconds) {
  Atomics.wait(waitArray, 0, 0, milliseconds);
}

function firstExisting(paths) {
  return paths.filter(Boolean).find(candidate => fs.existsSync(candidate)) || null;
}

function commandPath(command) {
  const finder = process.platform === 'win32' ? 'where.exe' : 'which';
  const result = spawnSync(finder, [command], { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) return null;
  return String(result.stdout || '').split(/\r?\n/).map(value => value.trim()).find(Boolean) || null;
}

function resolveChromeBin(sourceEnv = process.env) {
  const configured = sourceEnv.BROWSER_HARNESS_CHROME_BIN || sourceEnv.CHROME_PATH;
  if (configured && fs.existsSync(configured)) return path.resolve(configured);

  if (process.platform === 'win32') {
    return firstExisting([
      sourceEnv.PROGRAMFILES && path.join(sourceEnv.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      sourceEnv['PROGRAMFILES(X86)'] && path.join(sourceEnv['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
      sourceEnv.LOCALAPPDATA && path.join(sourceEnv.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe')
    ]);
  }

  if (process.platform === 'darwin') {
    return firstExisting([
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      path.join(sourceEnv.HOME || '', 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome')
    ]);
  }

  for (const command of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    const resolved = commandPath(command);
    if (resolved) return resolved;
  }
  return null;
}

function readDevToolsPort(profileDir) {
  const activePortPath = path.join(profileDir, 'DevToolsActivePort');
  if (!fs.existsSync(activePortPath)) return null;
  const firstLine = fs.readFileSync(activePortPath, 'utf8').split(/\r?\n/, 1)[0].trim();
  const port = Number(firstLine);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
}

function startBackgroundBrowser(options = {}) {
  if (!options.profileDir) throw new Error('백그라운드 Chrome 프로필 경로가 필요합니다.');
  const profileDir = path.resolve(options.profileDir);
  const chromeBin = options.chromeBin || resolveChromeBin(options.env || process.env);
  if (!chromeBin) {
    throw new Error('Google Chrome을 찾지 못했습니다. Chrome을 설치하거나 BROWSER_HARNESS_CHROME_BIN을 지정해 주세요.');
  }

  fs.mkdirSync(profileDir, { recursive: true });
  const activePortPath = path.join(profileDir, 'DevToolsActivePort');
  try { fs.unlinkSync(activePortPath); } catch (error) { if (error.code !== 'ENOENT') throw error; }

  const child = spawn(chromeBin, [
    '--headless=new',
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    '--window-size=1440,1200',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--metrics-recording-only',
    '--mute-audio',
    'about:blank'
  ], {
    detached: process.platform !== 'win32',
    stdio: 'ignore',
    windowsHide: true
  });

  const deadline = Date.now() + Math.max(1000, Number(options.timeoutMs || DEFAULT_START_TIMEOUT_MS));
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`백그라운드 Chrome이 준비 전에 종료되었습니다(종료 코드 ${child.exitCode}).`);
    }
    const port = readDevToolsPort(profileDir);
    if (port) return { child, chromeBin, profileDir, cdpUrl: `http://127.0.0.1:${port}`, port };
    sleepSync(100);
  }

  stopBackgroundBrowser({ child });
  throw new Error('백그라운드 Chrome의 원격 디버깅 엔드포인트가 제한 시간 안에 준비되지 않았습니다.');
}

function stopBackgroundBrowser(browser) {
  const child = browser && browser.child;
  if (!child || !child.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true
    });
    sleepSync(250);
    return;
  }
  try { process.kill(-child.pid, 'SIGTERM'); }
  catch (_) { try { child.kill('SIGTERM'); } catch (_) {} }
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    try {
      process.kill(child.pid, 0);
      sleepSync(50);
    } catch (_) {
      return;
    }
  }
  try { process.kill(-child.pid, 'SIGKILL'); }
  catch (_) { try { child.kill('SIGKILL'); } catch (_) {} }
  sleepSync(100);
}

module.exports = { resolveChromeBin, startBackgroundBrowser, stopBackgroundBrowser };
