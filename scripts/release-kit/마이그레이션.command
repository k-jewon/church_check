#!/bin/bash
# 데이터가 든 DB의 스키마를 올린다. 서버는 스키마가 낮은 DB로는 켜지지 않는다.
# 먼저 백업.command로 지금 DB와 실행파일을 남기고, 그다음 ./church_check --migrate가
# 바뀔 내용(지울 데이터 건수 포함)을 보여 주고 '업데이트'를 입력받아야 올린다.
cd "$(dirname "$0")"

fail() { echo "$1"; read -rp "엔터를 누르면 창이 닫힙니다... " _; exit 1; }

if pgrep -x church_check >/dev/null; then
  fail "[중단] 서버가 실행 중입니다. 서버 창을 닫은 뒤 다시 실행하세요."
fi
if [ ! -f church_check ]; then
  fail "[중단] church_check가 없습니다. 이 파일을 church_check 옆에서 실행하세요."
fi
if [ ! -f data/church.db ]; then
  fail "올릴 DB가 없습니다. 첫 설치라면 서버실행.command로 바로 켜면 DB가 만들어집니다."
fi

./백업.command auto -before-migrate || fail "[중단] 지금 DB를 백업하지 못해 마이그레이션하지 않았습니다."

./church_check --migrate || fail "[중단] 마이그레이션이 실패했습니다 (exit=$?)."

echo
echo "이제 서버실행.command로 서버를 켜세요."
read -rp "엔터를 누르면 창이 닫힙니다... " _
exit 0
