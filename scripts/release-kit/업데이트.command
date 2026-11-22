#!/bin/bash
# 설치 폴더의 실행파일·자산을 최신 릴리스 zip(또는 로컬 zip)으로 교체한다.
# config.json / data/ 는 건드리지 않는다 — zip에는 그것들이 들어 있지 않다(build.mjs가 거부한다).
# 운영 창(church_check.app)은 zip에 없으므로 dmg 재복사로만 갱신된다(번들 안을 수정하면 서명이 깨진다).
# exit code: 0=교체 완료, 2=릴리스 없음(최신), 그 외=실패  (Windows판 업데이트.ps1과 동일)
# 출력은 ASCII 중심: Windows PowerShell과 달리 여기는 UTF-8이지만 main.cjs가 'Update done:'만 한국어로 바꾼다.
cd "$(dirname "$0")"

repo="k-jewon/church_check"
case "$(uname -m)" in
  arm64 | aarch64) target="mac-arm64" ;;
  *) target="mac-x64" ;;
esac

tmp=$(mktemp -d) || { echo "Update failed: cannot make a temp folder."; exit 1; }
zip="$tmp/update.zip"

if [ -n "$1" ]; then
  cp -f "$1" "$zip" || { echo "Update failed: cannot read the zip."; rm -rf "$tmp"; exit 1; }
  tag="$1"
else
  rel=$(curl -s -f "https://api.github.com/repos/$repo/releases/latest") || {
    echo "Up to date: no release published yet."
    rm -rf "$tmp"
    exit 2
  }
  tag=$(printf '%s' "$rel" | grep -o '"tag_name": *"[^"]*' | sed 's/.*"//' | head -1)
  url=$(printf '%s' "$rel" | grep -o '"browser_download_url": *"[^"]*' | sed 's/.*"//' | grep -- "-${target}\.zip$" | head -1)
  if [ -z "$url" ]; then
    echo "Up to date: no zip in the latest release."
    rm -rf "$tmp"
    exit 2
  fi
  curl -s -f -L "$url" -o "$zip" || { echo "Update failed: download failed."; rm -rf "$tmp"; exit 1; }
fi

unzip -q "$zip" -d "$tmp" || { echo "Cannot read the zip layout."; rm -rf "$tmp"; exit 1; }
src=$(find "$tmp" -mindepth 1 -maxdepth 1 -type d | head -1)
if [ -z "$src" ]; then
  echo "Cannot read the zip layout."
  rm -rf "$tmp"
  exit 1
fi

# 폴더째 덮으면 안 쪽에 다시 nesting(public/public)이 생기므로 항목 단위로 복사한다.
for item in "$src"/*; do
  name=$(basename "$item")
  case "$name" in shell | church_check.app | config.json | data | backup) continue ;; esac
  if [ -d "$item" ]; then
    mkdir -p "./$name" && cp -Rf "$item"/. "./$name/" || { echo "Update failed: $name"; rm -rf "$tmp"; exit 1; }
  else
    cp -f "$item" "." || { echo "Update failed: $name"; rm -rf "$tmp"; exit 1; }
  fi
done

chmod +x church_check cloudflared *.command 2>/dev/null
# 다운로드로 새로 받은 실행파일의 Gatekeeper 격리 속성 해제(있으면)
xattr -dr com.apple.quarantine ./church_check ./cloudflared 2>/dev/null

rm -rf "$tmp"
echo "Update done: $tag (config.json and data preserved)"
exit 0
