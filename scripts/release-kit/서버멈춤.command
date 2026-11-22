#!/bin/bash
cd "$(dirname "$0")"
# 콘솔 창 없이 켜진 서버와 cloudflared 터널을 멈춘다. 업데이트는 서버가 멈춰 있어야 파일을 교체할 수 있다.

pkill -f cloudflared 2>/dev/null
if ! pgrep -x church_check >/dev/null; then
  echo "서버는 실행 중이 아닙니다."
  read -rp "엔터를 누르면 창이 닫힙니다... " _
  exit 0
fi

# -x 로 잡아야 운영 창(church_check.app)을 함께 죽이지 않는다. -f church_check 는 창까지 잡는다 — 금지.
pkill -x church_check
sleep 1
if pgrep -x church_check >/dev/null; then
  echo "[중단] 서버 프로세스를 멈추지 못했습니다. 활동 감시자(Activity Monitor)에서 확인하세요."
  exit 1
fi

if lsof -ti:3000 >/dev/null 2>&1; then
  echo "[중단] 포트 3000 이 아직 사용 중입니다."
  exit 1
fi
echo "서버를 멈췄습니다. church_check.app(운영 창)이나 서버실행.command 로 다시 켜면 됩니다."
read -rp "엔터를 누르면 창이 닫힙니다... " _
exit 0
