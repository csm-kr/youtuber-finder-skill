#!/usr/bin/env bash
set -euo pipefail

skill_root="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
launcher="${skill_root}/assets/ui/start-ui.sh"

if [[ ! -f "$launcher" ]]; then
  printf '번들 UI 실행 파일을 찾지 못했습니다: %s\n' "$launcher" >&2
  exit 1
fi

if [[ -z "${CODEX_UI_WORKSPACE:-}" ]]; then
  export CODEX_UI_WORKSPACE="$(pwd -P)"
fi

exec /bin/bash "$launcher" "$@"
