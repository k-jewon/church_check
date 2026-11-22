#!/bin/bash
# macOS 설치 프로그램 (Windows setup.exe에 대응). dmg 안의 설치 세트를 ~/Applications/church_check 에
# 복사하고 암호를 config.json 에 미리 넣는다. 설치 위치가 사용자 폴더인 까닭은 최초 실행이
# config.json·data/ 를 같은 폴더에 쓰는데 /Applications 는 쓰기 권한이 없기 때문이다(Windows의 %LOCALAPPDATA%와 같은 이유).
cd "$(dirname "$0")"

fail() { echo "$1"; read -rp "엔터를 누르면 창이 닫힙니다... " _; exit 1; }

DEST="$HOME/Applications/church_check"

# 실행 중인 운영 창·서버는 파일을 잠기므로 교체할 수 없다.
if pgrep -x church_check >/dev/null; then
  fail "[중단] 서버가 실행 중입니다. 운영 창에서 서버를 멈춘 뒤 다시 실행하세요."
fi
if pgrep -f church_check.app >/dev/null; then
  fail "[중단] 운영 창(church_check.app)이 열려 있습니다. 창을 닫은 뒤 다시 실행하세요."
fi

mkdir -p "$HOME/Applications" || fail "[중단] ~/Applications 를 만들지 못했습니다."

# 기존 config.json·data·backup 은 건드리지 않는다(암호·출석 데이터 보존). 파일 단위로 덮어쓴다.
mkdir -p "$DEST" || fail "[중단] $DEST 를 만들지 못했습니다."
for item in 서버실행.command 서버멈춤.command 백업.command 복구.command 마이그레이션.command 업데이트.command 설치.command church_check church_check.app cloudflared cloudflared.exe public template config.example.json; do
  [ -e "$item" ] || continue
  if [ -d "$item" ]; then
    mkdir -p "$DEST/$item" && cp -Rf "$item"/. "$DEST/$item/" || fail "[실패] $item 복사 실패"
  else
    cp -f "$item" "$DEST/" || fail "[실패] $item 복사 실패"
  fi
done
[ -f "$DEST/church_check" ] || fail "[중단] $DEST 에 church_check 가 없습니다. dmg를 압축 해제한 폴더에서 실행하세요."

chmod +x "$DEST/church_check" "$DEST/cloudflared" "$DEST"/*.command 2>/dev/null
# 다운로드로 받은 파일의 Gatekeeper 격리 속성 해제(있으면)
xattr -dr com.apple.quarantine "$DEST" 2>/dev/null

# 암호를 config.json 에 미리 담아 첫 실행의 콘솔 질문을 없앤다. Windows 마법사와 같은 제약.
if [ -f "$DEST/config.json" ]; then
  echo "config.json 이 이미 있습니다 — 암호 질문을 건너뜁니다(암호 변경은 운영 창에서 합니다)."
else
  if [ ! -f "$DEST/config.example.json" ]; then
    fail "[중단] config.example.json 이 없어 암호를 저장할 수 없습니다."
  fi
  printf '입력용 암호 (출석 입력자): '
  read -s -r IN
  printf '\n관리자 암호 (관리 화면): '
  read -s -r ADM
  echo
  if [ -z "$IN" ] || [ -z "$ADM" ]; then
    fail "[중단] 두 암호 모두 입력해야 합니다."
  fi
  case "$IN$ADM" in *'"'*) fail "[중단] 암호에 따옴표(\")는 쓸 수 없습니다." ;; esac
  (cd "$DEST" && ./church_check --setpw input "$IN") || echo "[안내] 입력용 암호를 저장하지 못했습니다. 첫 실행에서 다시 묻습니다."
  (cd "$DEST" && ./church_check --setpw admin "$ADM") || echo "[안내] 관리자 암호를 저장하지 못했습니다. 첫 실행에서 다시 묻습니다."
  # 암호 글자는 남기지 않는다 — 길이만 표시한다.
  echo "암호 저장: input=${#IN}자, admin=${#ADM}자"
  unset IN ADM
fi

echo "설치 완료: $DEST"
echo "운영 창: $DEST/church_check.app 을 더블클릭(서버 시작·멈춤·업데이트·암호 저장·출석 화면·폰 접속 QR)."
echo "콘솔 창 모드로 쓰려면 $DEST/서버실행.command 를 더블클릭하세요."
if ! open "$DEST/church_check.app" 2>/dev/null; then
  echo "[안내] 운영 창을 열지 못했습니다. Gatekeeper 경고가 뜨면 church_check.app 을 우클릭 → 열기 로 1회 허용하세요."
fi
read -rp "엔터를 누르면 창이 닫힙니다... " _
exit 0
