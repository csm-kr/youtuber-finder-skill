#!/usr/bin/env bash
set -euo pipefail

check_only=0
skip_connection_check=0

while (($#)); do
  case "$1" in
    --check-only) check_only=1 ;;
    --skip-connection-check) skip_connection_check=1 ;;
    -h|--help)
      printf 'Usage: %s [--check-only] [--skip-connection-check]\n' "$0"
      exit 0
      ;;
    *)
      printf '지원하지 않는 옵션입니다: %s\n' "$1" >&2
      exit 2
      ;;
  esac
  shift
done

log() {
  printf '%s\n' "$*" >&2
}

resolve_command() {
  local command_name="$1"
  shift
  local resolved_path=''
  local candidate_path=''

  if resolved_path="$(command -v "$command_name" 2>/dev/null)" && [[ -n "$resolved_path" ]]; then
    printf '%s\n' "$resolved_path"
    return 0
  fi

  for candidate_path in "$@"; do
    if [[ -n "$candidate_path" && -f "$candidate_path" && -x "$candidate_path" ]]; then
      printf '%s\n' "$candidate_path"
      return 0
    fi
  done

  return 1
}

if [[ -z "${HOME:-}" ]]; then
  log '사용자 홈 경로를 확인하지 못했습니다.'
  exit 1
fi

codex_root="${CODEX_HOME:-${HOME}/.codex}"
browser_harness=''
browser_candidates=(
  "${BROWSER_HARNESS_BIN:-}"
  "${HOME}/.local/bin/browser-harness"
)

browser_harness="$(resolve_command browser-harness "${browser_candidates[@]}" || true)"

if [[ -z "$browser_harness" ]]; then
  if ((check_only)); then
    log 'browser-harness를 찾지 못했습니다. 최초 실행 설치가 필요합니다.'
    exit 1
  fi

  log 'Browser Harness가 없어 사용자 계정에 최초 설치합니다.'
  log '공식 uv 설치 도구와 browser-harness 패키지를 사용합니다.'

  uv_bin="$(resolve_command uv "${HOME}/.local/bin/uv" "${HOME}/.cargo/bin/uv" || true)"
  if [[ -z "$uv_bin" ]]; then
    if ! command -v curl >/dev/null 2>&1; then
      log 'uv 설치에 필요한 curl을 찾지 못했습니다.'
      exit 1
    fi

    installer_path="$(mktemp "${TMPDIR:-/tmp}/uv-install.XXXXXX.sh")"
    cleanup_installer() {
      if [[ -n "${installer_path:-}" && -f "$installer_path" ]]; then
        rm -f -- "$installer_path"
      fi
    }
    trap cleanup_installer EXIT
    log 'uv를 공식 설치 스크립트에서 내려받는 중입니다...'
    curl -LsSf 'https://astral.sh/uv/install.sh' -o "$installer_path"
    /bin/sh "$installer_path" >&2
    cleanup_installer
    trap - EXIT
    uv_bin="$(resolve_command uv "${HOME}/.local/bin/uv" "${HOME}/.cargo/bin/uv" || true)"
  fi

  if [[ -z "$uv_bin" ]]; then
    log 'uv 설치 후 실행 파일을 찾지 못했습니다. 새 터미널에서 다시 실행해 주세요.'
    exit 1
  fi

  export PATH="$(dirname -- "$uv_bin"):${PATH}"
  log '최신 Browser Harness를 Python 3.12 격리 환경에 설치하는 중입니다...'
  "$uv_bin" tool install --python 3.12 --upgrade --force browser-harness >&2
  tool_bin="$("$uv_bin" tool dir --bin | tail -n 1)"
  browser_harness="$(resolve_command browser-harness "$tool_bin/browser-harness" "${HOME}/.local/bin/browser-harness" || true)"
fi

if [[ -z "$browser_harness" ]]; then
  log 'browser-harness 실행 파일을 찾지 못했습니다.'
  exit 1
fi

export PATH="$(dirname -- "$browser_harness"):${PATH}"
export BROWSER_HARNESS_BIN="$browser_harness"

browser_skill_dir="${codex_root}/skills/browser-harness"
browser_skill_path="${browser_skill_dir}/SKILL.md"
if [[ ! -f "$browser_skill_path" ]]; then
  if ((check_only)); then
    log "Codex용 browser-harness 스킬을 찾지 못했습니다: ${browser_skill_path}"
    exit 1
  fi
  log 'Codex용 browser-harness 스킬을 등록하는 중입니다...'
  mkdir -p -- "$browser_skill_dir"
  skill_temp="$(mktemp "${TMPDIR:-/tmp}/browser-harness-skill.XXXXXX.md")"
  cleanup_skill_temp() {
    if [[ -n "${skill_temp:-}" && -f "$skill_temp" ]]; then
      rm -f -- "$skill_temp"
    fi
  }
  trap cleanup_skill_temp EXIT
  "$browser_harness" skill > "$skill_temp"
  if [[ ! -s "$skill_temp" ]]; then
    log 'browser-harness 스킬 내용을 생성하지 못했습니다.'
    exit 1
  fi
  mv -f -- "$skill_temp" "$browser_skill_path"
  trap - EXIT
fi

if ((!skip_connection_check)); then
  log 'Chrome 연결과 Browser Harness 데몬을 확인하는 중입니다...'
  probe_log="$(mktemp "${TMPDIR:-/tmp}/browser-harness-probe.XXXXXX.log")"
  if ! printf '%s\n' 'print(page_info())' | "$browser_harness" > "$probe_log" 2>&1; then
    doctor_log="$(mktemp "${TMPDIR:-/tmp}/browser-harness-doctor.XXXXXX.log")"
    "$browser_harness" --doctor > "$doctor_log" 2>&1 || true
    log 'Browser Harness가 Chrome에 연결되지 않았습니다.'
    log 'Chrome에서 chrome://inspect/#remote-debugging 을 열어'
    log "'Allow remote debugging for this browser instance'를 켜고 허용한 뒤 다시 실행해 주세요."
    sed -n '1,120p' "$probe_log" >&2
    sed -n '1,120p' "$doctor_log" >&2
    rm -f -- "$probe_log" "$doctor_log"
    exit 1
  fi
  rm -f -- "$probe_log"
fi

if [[ -n "${BH_HOME:-}" ]]; then
  harness_home="$BH_HOME"
elif [[ -n "${BROWSER_HARNESS_HOME:-}" ]]; then
  harness_home="$BROWSER_HARNESS_HOME"
elif [[ -n "${XDG_CONFIG_HOME:-}" ]]; then
  harness_home="${XDG_CONFIG_HOME}/browser-harness"
else
  harness_home="${HOME}/.config/browser-harness"
fi
runtime_dir="${BH_RUNTIME_DIR:-${harness_home}/runtime}"
endpoint_path=''
for candidate_path in \
  "${runtime_dir}/bu-default.sock" \
  "${runtime_dir}/bu.sock"; do
  if [[ -S "$candidate_path" ]]; then
    endpoint_path="$candidate_path"
    break
  fi
done
if [[ -z "$endpoint_path" ]]; then
  for candidate_path in \
    "${runtime_dir}/bu-default.port" \
    "${runtime_dir}/bu.port"; do
    if [[ -s "$candidate_path" ]]; then
      endpoint_path="$candidate_path"
      break
    fi
  done
fi

if ((!skip_connection_check)) && [[ -z "$endpoint_path" ]]; then
  log "Browser Harness 데몬 엔드포인트가 생성되지 않았습니다: ${runtime_dir}/bu-default.sock 또는 ${runtime_dir}/bu-default.port"
  exit 1
fi

version="$($browser_harness --version 2>&1 | tr '\n' ' ')"
log "Browser Harness 준비 완료: ${version}"
printf '%s\n' "$browser_harness"
