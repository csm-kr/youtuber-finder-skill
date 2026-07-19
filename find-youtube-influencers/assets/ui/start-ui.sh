#!/usr/bin/env bash
set -euo pipefail

port="${CODEX_UI_PORT:-43119}"
no_browser=0
skip_browser_setup=0

while (($#)); do
  case "$1" in
    --port)
      shift
      if (($# == 0)); then
        printf '%s\n' '--port 뒤에 포트 번호가 필요합니다.' >&2
        exit 2
      fi
      port="$1"
      ;;
    --no-browser) no_browser=1 ;;
    --skip-browser-setup) skip_browser_setup=1 ;;
    -h|--help)
      printf 'Usage: %s [--port 43119] [--no-browser] [--skip-browser-setup]\n' "$0"
      exit 0
      ;;
    *)
      printf '지원하지 않는 옵션입니다: %s\n' "$1" >&2
      exit 2
      ;;
  esac
  shift
done

if [[ "$(uname -s)" != 'Darwin' ]]; then
  printf '%s\n' '이 런처는 macOS용입니다. Windows에서는 start-ui.ps1을 사용해 주세요.' >&2
  exit 1
fi
if [[ ! "$port" =~ ^[0-9]+$ ]] || ((port < 1024 || port > 65535)); then
  printf '올바르지 않은 포트입니다: %s\n' "$port" >&2
  exit 2
fi

ui_root="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
export CODEX_UI_PORT="$port"
health_url="http://127.0.0.1:${port}/api/health"
ui_url="http://127.0.0.1:${port}/"

if health_json="$(curl -fsS --max-time 2 "$health_url" 2>/dev/null)"; then
  if [[ "$health_json" == *'"ok":true'* && "$health_json" == *'"browser_harness_ready":true'* ]]; then
    printf '이미 실행 중입니다: %s\n' "$ui_url"
    if ((!no_browser)); then open "$ui_url"; fi
    exit 0
  fi
  printf '%s\n' '같은 포트에 이전 버전 또는 준비되지 않은 서버가 실행 중입니다. 해당 서버를 종료하고 다시 실행해 주세요.' >&2
  exit 1
fi

for required_command in node codex curl; do
  if ! command -v "$required_command" >/dev/null 2>&1; then
    printf '필수 명령을 찾지 못했습니다: %s\n' "$required_command" >&2
    exit 1
  fi
done

if ((!no_browser)) && ! command -v open >/dev/null 2>&1; then
  printf '%s\n' 'macOS open 명령을 찾지 못했습니다.' >&2
  exit 1
fi

if ((!skip_browser_setup)); then
  setup_script=''
  for candidate in \
    "${ui_root}/setup-browser-harness.sh" \
    "${ui_root}/../../scripts/setup_browser_harness.sh"; do
    if [[ -f "$candidate" ]]; then
      setup_script="$candidate"
      break
    fi
  done
  if [[ -z "$setup_script" ]]; then
    printf '%s\n' 'Browser Harness 최초 설치 스크립트를 찾지 못했습니다. 전체 스킬 폴더를 다시 설치해 주세요.' >&2
    exit 1
  fi
  browser_harness_path="$(/bin/bash "$setup_script")"
  export BROWSER_HARNESS_BIN="$browser_harness_path"
  export PATH="$(dirname -- "$browser_harness_path"):${PATH}"
fi

if ((!no_browser)); then
  (
    for _ in {1..40}; do
      if curl -fsS --max-time 1 "$health_url" >/dev/null 2>&1; then
        open "$ui_url"
        exit 0
      fi
      sleep 0.25
    done
  ) >/dev/null 2>&1 &
fi

printf '유튜브 인플루언서 파인더를 시작합니다: %s\n' "$ui_url"
printf '%s\n' '조사는 포커스를 가져가지 않는 전용 백그라운드 Chrome에서 실행됩니다.'
printf '%s\n' '이 터미널을 닫으면 로컬 실행 서버가 종료됩니다.'
exec node "${ui_root}/server.js"
