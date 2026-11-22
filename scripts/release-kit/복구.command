#!/bin/bash
# backup/ 에서 고른 백업으로 data/ 의 DB와 실행파일을 되돌린다.
# 되돌리기 전에 지금 상태를 backup/<시각>-before-restore/ 로 먼저 백업하므로 복구도 되돌릴 수 있다.
cd "$(dirname "$0")"

fail() { echo "$1"; read -rp "엔터를 누르면 창이 닫힙니다... " _; exit 1; }

if pgrep -x church_check >/dev/null; then
  fail "[중단] 서버가 실행 중입니다. 서버 창을 닫은 뒤 다시 실행하세요."
fi
if [ ! -d backup ]; then
  fail "[중단] backup 폴더가 없습니다. 먼저 백업.command로 백업을 만드세요."
fi

echo "백업 목록 (최근 것이 위):"
ls -1dt backup/*/ 2>/dev/null | sed 's|^backup/||;s|/$||'
echo
read -rp "복구할 백업 이름 (엔터 = 가장 최근): " PICK
if [ -z "$PICK" ]; then
  PICK=$(ls -1dt backup/*/ 2>/dev/null | head -1 | sed 's|^backup/||;s|/$||')
fi
SRC="backup/${PICK}"
if [ ! -f "$SRC/data/church.db" ]; then
  fail "[중단] $SRC/data/church.db 가 없습니다."
fi
read -rp "$SRC 로 되돌립니다. 계속할까요? (y/N): " OK
if [ "$OK" != "y" ]; then
  echo "취소했습니다."
  read -rp "엔터를 누르면 창이 닫힙니다... " _
  exit 1
fi

if [ -f data/church.db ]; then
  ./백업.command auto -before-restore || fail "[중단] 지금 상태를 먼저 백업하지 못해 복구하지 않았습니다."
fi

# 백업에 없는 -wal/-shm이 남으면 옛 DB에 새 로그가 덧씌워지므로 먼저 지운다.
mkdir -p data
for f in church.db church.db-wal church.db-shm; do
  [ -f "data/$f" ] && rm -f "data/$f"
done
for f in church.db church.db-wal church.db-shm; do
  if [ -f "$SRC/data/$f" ]; then
    cp -f "$SRC/data/$f" "data/" || broken
  fi
done
if [ -f "$SRC/church_check" ]; then
  cp -f "$SRC/church_check" "." || broken
fi

for f in data/church.db data/church.db-wal data/church.db-shm church_check; do
  if [ -f "$SRC/$f" ]; then
    cmp -s "$SRC/$f" "$f" || broken
  fi
done

chmod +x church_check 2>/dev/null
echo "복구 완료: $SRC"
echo "이제 서버실행.command로 서버를 켜세요."
read -rp "엔터를 누르면 창이 닫힙니다... " _
exit 0

broken() {
  echo "[실패] 복구 중 파일 복사가 어긋났습니다. backup 폴더의 *-before-restore 백업으로 다시 복구하세요."
  read -rp "엔터를 누르면 창이 닫힙니다... " _
  exit 1
}
