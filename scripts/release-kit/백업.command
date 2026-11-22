#!/bin/bash
# 서버를 끈 상태에서 data/ 의 DB와 지금 실행파일을 backup/<시각>/ 에 복사한다.
# 실행파일까지 담는 까닭: 새 버전은 첫 실행 때 DB 스키마를 올리므로, 옛 DB는 옛 실행파일로
# 열어야 그대로 돌아온다. 복구는 복구.command가 한다. (Windows 판본 백업.bat와 동일한 범위)
# 인자: 첫째가 auto 면 멈추지 않는다(복구.command가 부른다). 둘째는 폴더 이름 뒤에 붙는다.
cd "$(dirname "$0")"

pause() { [ "$1" = auto ] || read -rp "엔터를 누르면 창이 닫힙니다... " _; }

if pgrep -x church_check >/dev/null; then
  echo "[중단] 서버가 실행 중입니다. 서버 창을 닫은 뒤 다시 실행하세요."
  pause "$1"; exit 1
fi
if [ ! -f data/church.db ]; then
  echo "[중단] data/church.db 가 없습니다. 이 파일을 church_check 옆에서 실행하세요."
  pause "$1"; exit 1
fi

STAMP=$(date +%Y%m%d-%H%M%S)
DEST="backup/${STAMP}${2}"
mkdir -p "$DEST/data" || { echo "[중단] backup 폴더를 만들지 못했습니다."; pause "$1"; exit 1; }

for f in church.db church.db-wal church.db-shm; do
  if [ -f "data/$f" ]; then
    cp -f "data/$f" "$DEST/data/" || { echo "[실패] data/$f 복사 실패"; pause "$1"; exit 1; }
  fi
done
if [ -f church_check ]; then
  cp -f church_check "$DEST/" || { echo "[실패] church_check 복사 실패"; pause "$1"; exit 1; }
fi

# 복사본이 원본과 바이트 단위로 같은지 확인한다.
for f in data/church.db data/church.db-wal data/church.db-shm church_check; do
  if [ -f "$f" ]; then
    cmp -s "$f" "$DEST/$f" || { echo "[실패] 복사본이 원본과 다릅니다: $DEST/$f"; pause "$1"; exit 1; }
  fi
done

echo "백업 완료: $DEST"
pause "$1"
exit 0
