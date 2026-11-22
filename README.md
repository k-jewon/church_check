# church_check — 교회 청년부 출석 프로그램

청년부 주일 출석을 **폰 웹으로 현장 입력**하고, 최근 기간 출석을 **A4 격자 PDF**로 뽑는 로컬 셀프호스팅 웹앱. 속(屬) 단위로 관리하며, 새신자 속 팀이 입력을 담당한다. 설계 배경은 Obsidian 볼트 `04-Projects/교회 청년부 출석 프로그램 개발 (church_check).md` 참고.

## 주요 기능
- 속별 성도 명단 관리 (엑셀 업로드 초기 적재 + 웹 CRUD)
- 주일 출석 입력: 상태 드롭다운 + 미출석자 검색-추가(칩) + "오늘 입력 현황"
- 출석 상태 5종: `● 예배전 · ◉ 찬양후 · ○ 찬양중 · 본 본당 · (빈칸) 결석` — 본당 외의 다른 예배에 간 것은 결석이다
- 출석부 PDF: 속 단위 격자(속장 생년순 배치) + **새가족·군인·방문·출석합계 섹션 자동 분리**, A4 1장 축소(과밀 시 다중 페이지)
- 새가족: 주일 현장에서도 등록(출석 체크 중에 생기므로) · 예배 후 모임 회차 체크 · 과정을 마치면 성도로 승격(속 배정). 등록정보 수정·오등록 삭제는 관리자 화면에서 한다. **등록정보 열람은 관리자 전용**
- 방문 기록: 그 주일에 온 사람의 이름만 남긴다(이력은 잇지 않는다)
- 전체 백업 다운로드
- 폰 접속용 QR: 서버가 cloudflared 터널을 자동으로 열고 접속 URL·QR을 콘솔과 **관리 → 폰 접속(QR)** 화면에 표시
- 2단계 암호(입력용 / 관리자용) — 최초 실행 시 콘솔에서 설정. **입력 모드**(파란 네비)와 **관리자 모드**(주황 네비)를 색·배지로 구별, 관리자는 모드 전환 링크로 이동

## 출석률 규칙
출석 = `예배전·찬양중·찬양후`. **본당·결석은 비출석**(본당예배는 심볼 `본`으로 표시만 되고 출석인원에는 포함하지 않는다. 분모는 기간 내 주일 수 유지). 사람은 **지금 신분·속** 한 자리에 한 줄로 선다 — 기간 중에 승격하거나 속을 옮긴 사람도, 지난 기간을 다시 뽑아도 지금의 속에 그려진다. 승격한 사람은 새가족 칸에서 빠진다. 출석합계의 청년 / 새가족+기타 구분만 **찍은 날의 신분·속**으로 센다.

## 특수 섹션 (PDF 섹션 자동 분리)
아래는 PDF에서 별도로 처리된다.
- `새가족`: 속이 아니라 신분이다. 새가족 섹션은 출석 심볼 대신 **모임 회차 `1주`~`4주` 칸에 모임 날짜**를 적는다. 속을 배정받지 못한 채 4회를 넘기면 `4주` 칸이 가장 최근 날짜를 보인다. 행은 첫 회차 날짜순이고 회차가 없는 사람은 뒤에 선다. 이름 옆에는 생년 대신 인도자 이름의 뒤 두 글자를 첨자로 단다.
- `군인`: 일반 속처럼 심볼로 출석 체크하되 PDF에서 별도 섹션으로 배치.
- `방문`: 명단이 아니라 **방문 기록**(`입력 → 방문 기록`)에 쌓인 (날짜, 이름) 줄이며, 속 격자에는 그리지 않고 **방문 섹션에 날짜별 이름**으로 출력. 출석과 같은 주일만 싣고, 방문이 없던 주일은 줄을 두지 않는다.
- **비고**: 마지막 출석(본당 포함, 기록이 없으면 명단 등록일)에서 3개월이 지난 사람은 속·새가족 격자에서 빠지고, 그중 6개월이 지나지 않은 사람을 비고에 성도 → 새가족 순으로 적는다. 새가족은 인도자가 있으면 `이름(인도자 뒤 두 글자)`로 적는다. 군인은 제외한다. 기준일은 출력 기간의 마지막 주일이다.
- **출석합계**(주차별): `청년`(일반 속·새가족속) / `새가족+기타`(새가족·군인·방문) / `합계`(둘의 합).
- **속 배치 순서**: 속장(없으면 최상위 직분자) 생년이 이른 순, 동일 생년이면 속장 이름 가나다순. 새가족·군인은 뒤에.

---

## 개발 (소스에서 실행)

> 서버를 띄우고 화면을 눈으로 확인하며 테스트하는 상세 순서는 [RUNNING.md](RUNNING.md) 참고.

요구: Node.js 22+ (내장 `node:sqlite` 사용), PDF 생성 시 시스템 Chrome 또는 Edge.

```bash
npm install
cp config.example.json config.json
npm run setpw -- input <입력용암호>
npm run setpw -- admin <관리자암호>
npm run dev          # http://localhost:3000
```

명령:
- `npm run dev` / `npm start` — 서버 실행
- `npm test` — 단위 테스트
- `npm run migrate` — 데이터가 든 `data/church.db` 의 스키마를 올린다(아래 「마이그레이션 주의 사항」). 먼저 `data/` 를 복사해 두고 실행한다
- `npm run gen-template` — `template/roster-template.xlsx` 재생성
- `npm run build:exe` — 단일 실행파일 빌드(아래)

## 명단 초기 적재
1. 관리자로 로그인 → **명단 템플릿 내려받기**.
2. `이름 · 출생연도(2자리/4자리) · 속 · 직분(속장/부속장/속원)` 를 채운다.
   속마다 속장이 한 명 있어야 하고 속 이름은 속장 이름의 뒤 두 글자 + `속`이다(`새가족속`만 이름이 속장에서 나오지 않는다). 부속장은 한 명까지, `군인`속에는 속장·부속장이 없다. 어기면 행 번호와 함께 업로드가 거부된다 — 속 이름 오타가 조용히 별도 속으로 그려지는 것을 막는다.
3. **명단 엑셀 업로드**. (안전을 위해 명단이 비었을 때만 업로드 가능. 이후 소규모 변경은 웹에서, 전면 교체는 관리자 "전체 초기화" 후 재업로드.)

---

## 배포 (단일 실행파일)

`build.mjs` 가 **빌드에 사용한 Node 바이너리를 복사**해 단일 실행파일을 만든다(Node SEA). **크로스 컴파일은 불가** — Windows용은 Windows에서, macOS용은 macOS에서 **각각** 빌드해야 한다. `npm run build:exe` 는 현재 OS를 감지해 알맞은 산출물을 만든다.

| 대상 | 산출물 | 처리 |
|---|---|---|
| **Windows** | `church_check.exe` + `서버실행.bat` | Authenticode 서명 제거 → blob 주입 |
| **macOS** | `church_check` + `서버실행.command` + `church_check.app` + `-mac-arm64.dmg` | 유니버설→호스트 arch로 thin → blob 주입 → ad-hoc 재서명 → dmg 포장(`hdiutil`, macOS 기본 내장) |

### 사전 준비 (1회)
1. **Node.js 24.x 설치** — 빌드하려는 OS에서(개발·검증 버전, `node:sqlite` 무플래그 동작, 최소 22.5+). [nodejs.org](https://nodejs.org) → `node -v` 확인.
2. **macOS만**: `codesign`·`lipo` 필요(Xcode Command Line Tools). 대개 설치돼 있고, 없으면 `xcode-select --install`. Mac이 없으면 GitHub Actions의 **build-mac** 워크플로우(`Actions` → 수동 실행, `macos-latest` 러너)가 같은 산출물을 만들어 릴리스에 올린다.
3. **Windows 빌드 머신만**: 설치 마법사(`setup.exe`)를 만들려면 Inno Setup를 1회 설치 — `winget install --id JRSoftware.InnoSetup`. 없으면 setup.exe 없이 zip만 나온다.
4. 소스 가져오기 + **빌드 도구 포함** 의존성 설치:
   ```
   git clone https://github.com/k-jewon/church_check.git
   cd church_check
   npm install
   ```

### 빌드
```
npm run build:exe
```
esbuild 번들 → SEA blob 생성 → 런타임 복사·서명 → blob 주입 → cloudflared 내려받기 순으로 진행된다. 완료되면 **`release/`** 에 배포 세트가 생성된다:
```
release/
├── church_check(.exe)              # Node 런타임 내장 (Chromium 미포함, ~90–130MB)
├── 서버실행.bat / .command       # 더블클릭 실행 (OS별) — 콘솔 창 모드
├── 설치.command                  # macOS: dmg 안의 설치 프로그램 — ~/Applications/church_check에 복사 + 암호 저장 (Windows setup.exe에 대응)
├── electron/  shell/             # Windows: Electron 운영 창(서버 시작·멈춤·업데이트·암호 변경). zip에는 안 들어감
├── church_check.app              # macOS: 같은 운영 창을 .app 번들로 동봉. zip에는 안 들어감(갱신은 dmg 재복사)
├── 서버시작.vbs                  # Windows: electron이 없을 때 폴백 — 콘솔 창 없이 서버를 켜고 브라우저 창을 열기
├── 서버멈춤.bat / .command       # hidden 서버와 터널 자식(cloudflared)을 함께 멈춤
├── 백업.bat / .command           # 서버를 끈 채 DB·실행파일 백업과 되돌리기
├── 마이그레이션.bat / .command   # 백업한 뒤 DB 스키마를 올린다
├── 업데이트.bat / .ps1 / .command # 최신 릴리스로 실행파일·자산만 교체 (config.json·data 보존)
├── cloudflared(.exe)               # 폰 접속(QR) 터널 — 자동 동봉
├── public/  template/              # 정적 자산 (실행파일 옆에 있어야 함)
└── config.example.json
```
중간 산출물은 `build/` 에서 만들고 빌드 끝에 지운다. cloudflared 는 `.cache/` 에 보관돼 재빌드 시 다시 받지 않는다. `dist/` 는 `npm run build`(tsc) 전용이라 배포와 섞이지 않는다.

같은 내용을 담은 **배포용 zip**(`church_check-<버전>-win.zip` / `-mac-arm64.zip`)도 프로젝트 루트에 함께 생성된다. 압축을 풀면 버전명 폴더 하나가 나온다(약 52MB → 해제 시 ~151MB). zip에는 서버 자산만 담는다 — 운영 창 실행파일은 창이 실행 중이면 잠겨 있어 교체할 수 없다(Windows는 `setup.exe`, macOS는 `dmg`에만 동봉).

macOS 빌드에서는 **`church_check-<버전>-mac-arm64.dmg`**도 같은 루트에 생성된다(`hdiutil`, macOS 기본 내장). 운영 창(`church_check.app`)까지 담긴 **첫 설치용** 포장이고, zip은 갱신용이다.

Windows 빌드 머신에는 **설치 마법사**(`church_check-<버전>-win-setup.exe`, 소스는 `installer.nsi`)도 같은 루트에 생성된다. `%LOCALAPPDATA%\church_check`에 깔고 시작 메뉴에 `church_check` 폴더를 등록하며(ProgramFiles는 최초 실행이 `config.json`·`data/`를 못 써서 UAC가 걸린다), 설치 중 입력용·관리자 암호를 받아 `church_check.exe --setpw <input|admin> <암호>`로 `config.json`을 미리 만든다. 대상 PC에서는 node·npm 설치 필요가 없다(실행파일에 Node 런타임이 들어 있다). 제거는 제어판 프로그램 목록에서 하고, 설치 파일이 넣지 않은 `config.json`·`data/`는 지우지 않는다. 빌드 머신에 `electron`(devDependency)이 있으면 운영 창(`electron/` + `shell/`)을 함께 동봉한다 — 없으면 `서버시작.vbs` 폴백으로 설치되고 setup.exe 크기가 작게 나온다.

### 배포 (GitHub Releases)
비개발자에게는 **저장소가 아니라 릴리스 zip**을 준다. `git clone` 으로는 실행파일을 받을 수 없다(`release/` 는 git 에 올리지 않는다 — exe 99MB 가 GitHub 파일당 100MB 제한에 걸리고, 빌드할 때마다 저장소가 불어난다).

```
npm run build:exe
gh release create v0.1.0 church_check-0.1.0-win-setup.exe church_check-0.1.0-win.zip --title "v0.1.0" --notes "..."
# 이미 있는 릴리스에 추가(예: mac 빌드를 나중에 올릴 때)
gh release upload v0.1.0 church_check-0.1.0-mac-arm64.zip church_check-0.1.0-mac-arm64.dmg
```
Windows·macOS 는 각 OS 에서 빌드해 **같은 릴리스에 자산**을 올린다. 버전은 `package.json` 의 `version` 을 따르므로, 새 버전을 낼 때 그 값을 먼저 올린다.

받는 사람 안내(Windows):
1. 릴리스 페이지에서 `*-win-setup.exe` 다운로드 → 더블클릭.
2. SmartScreen에 "More info" → "Run anyway"(무서명이라 1회). 마법사에서 **입력용·관리자 암호**를 입력하면 `config.json`이 미리 만들어진다 — 첫 실행의 암호 질문이 없다.
3. 시작 메뉴의 `church_check` → **church_check 열기** 더블클릭. **운영 창**(`church_check 운영`)이 열린다 — 이 창에 서버 시작·멈춤·업데이트·암호 변경·출석 화면·폰 접속(QR) 버튼이 있고, 콘솔 창은 뜨지 않는다. 설치 위치는 `%LOCALAPPDATA%\church_check`(node·npm 설치 불필요).
4. 서버를 닫을 때는 운영 창의 **서버 멈춤**(시작 메뉴의 `church_check 서버 멈춤`도 같은 동작). 터널 자식(cloudflared)까지 함께 멈춘다. 폰 접속 QR은 운영 창의 **폰 접속(QR)** 버튼으로 창이 열리고(QR 이미지가 화면에 표시된다), 관리자 로그인이 되어 있으면 바로 QR가 보인다 — 로그인되어 있지 않으면 그 창에서 먼저 로그인하면 QR 화면으로 이어진다.
5. 새 버전은 운영 창의 **업데이트**(먼저 서버를 멈추고 GitHub 릴리스의 zip을 받아 실행파일·자산과 **운영 창 코드**를 교체 — `config.json`·`data/` 보존) 또는 같은 setup.exe를 다시 실행. 릴리스가 아직 없거나 새 자산이 없으면 **최신입니다**로 표시된다(실패가 아니다). zip에는 Electron 실행파일이 들어 있지 않다(창이 실행 중이면 잠겨 있어 교체할 수 없다) — Electron 자체가 바뀌면 setup.exe를 다시 설치한다. 암호를 바꿀 때도 운영 창에서 **암호 저장**을 누른다(서버를 먼저 멈추고 `config.json`에 저장한다).

macOS 받는 사람 안내: 릴리스의 `*-mac-arm64.dmg`를 받아 열고 **`설치.command`를 더블클릭**하면 `~/Applications/church_check`에 설치되고 입력용·관리자 암호를 그때 묻는다(Windows 마법사와 같은 순서, node·npm 설치 불필요). 설치 완료 후 운영 창(`church_check.app`)이 열리고, 콘솔 창 모드로 쓰려면 `서버실행.command`를 더블클릭한다. dmg 안에서 바로 실행하면 읽기 전용이라 `config.json`·`data/`가 만들어지지 않는다(`서버실행.command`가 먼저 안내한다). 첫 실행에 Gatekeeper 경고가 날 수 있어 실행파일을 우클릭 → **열기** 로 1회 허용한다. 같은 `설치.command`를 다시 실행하면 기존 `config.json`·`data/`는 그대로 두고 실행파일·자산만 교체한다(암호 질문은 건너뜁니다). 운영 창은 Windows와 같은 버튼(서버 시작·멈춤·업데이트·암호 저장·출석 화면·폰 접속 QR)을 제공한다. 새 버전은 운영 창의 **업데이트**가 zip을 받아 실행파일·자산만 교체한다(`config.json`·`data/` 보존) — `church_check.app`은 zip에 없으므로 운영 창 자체는 dmg를 다시 열어 `설치.command`를 실행해 갱신한다. zip만 받는 경우에도 ** 반드시 압축을 풀고** 폴더의 `서버실행.command`를 실행한다(zip 안에서 바로 실행하면 임시 폴더에서 돌아가 `config.json`·`data/`가 엉뚱한 곳에 생긴다).

**PDF는 PC에 설치된 Chrome/Edge를 사용**한다(Windows는 Edge 기본 탑재, macOS는 Chrome 등 필요). 실행파일에 Chromium을 넣지 않아 용량을 줄였다. 표준 경로에 없으면 `config.json` 의 `chromePath` 로 지정한다.

> **macOS 실행파일은 빌드한 아키텍처 전용**이다. Apple Silicon(arm64)에서 빌드하면 arm64 맥에서만 실행된다. Intel 맥 대상이면 Intel 맥에서(또는 `arch -x86_64` 환경으로) 빌드한다.

### 빌드 문제 해결
| 증상 | 원인 / 해결 |
|---|---|
| `Unsupported build OS` | Linux 등에서 빌드 → Windows 또는 macOS에서 빌드 |
| (win) 실행 시 `node:sqlite` 오류 | Node 버전이 낮음 → 22.5+ (권장 24)로 다시 빌드 |
| (mac) `codesign`/`lipo` 없음 | Xcode CLT 미설치 → `xcode-select --install` |
| (mac) "개발자를 확인할 수 없어 열 수 없음" | Gatekeeper. 실행파일 **우클릭 → 열기** 로 1회 허용(`서버실행.command` 가 격리 속성 자동 해제 시도) |
| `postject`/`esbuild` 없음 | `npm install` 을 `--production` 으로 함 → 그냥 `npm install` |
| 실행은 되는데 화면이 깨짐 | `public/`·`template/` 이 실행파일 옆에 없음 → `release/` 통째로 복사 |

### 대상 PC에서 최초 설정
> **`release/` 안에서 직접 서버를 켜지 말 것.** 실행하면 그 폴더에 `config.json`(암호)과 `data/`(출석 DB)가 생기고, 그대로 넘기면 함께 유출된다. 빌드한 PC에서 운영도 하려면 `release/` 를 다른 이름의 폴더(예: `church_check_운영`)로 **복사한 뒤 거기서** 실행한다. 빌드 시 `release/` 에 그런 파일이 남아 있으면 경고가 출력된다.

1. `release/` 폴더를 통째로 대상 PC에 복사(또는 릴리스 zip 을 받아 압축 해제).
2. **실행**: `서버실행.bat`(Windows) / `서버실행.command`(macOS) 더블클릭.
   - macOS에서 **다운로드로 받았다면** 첫 실행 시 Gatekeeper 경고가 날 수 있다 → 실행파일 우클릭 → **열기** 1회(`서버실행.command` 가 격리 속성 해제를 시도한다).
   - **최초 1회**: 콘솔(터미널) 창에서 **입력용 암호**·**관리자 암호**를 물어본다(입력 글자는 안 보임). 입력하면 `config.json` 이 자동 생성된다. 미리 만든 `config.json` 을 넣어두면 이 단계는 건너뛴다.
   - 이후 실행부터는 바로 서버가 뜬다. `http://localhost:3000` 접속. **창을 닫으면 서버가 종료**된다.

### 폰에서 접속 (외부 터널 + QR 자동)
`npm run build:exe` 가 **cloudflared 를 자동으로 내려받아 `release/` 에 넣는다**. 그대로 복사해 쓰면 별도 설치 없이 서버가 **터널을 열고 접속용 QR을 만든다**.

- 서버를 켜면 콘솔 창에 접속 URL과 QR이 출력된다.
- 관리자로 로그인 → **관리 → 폰 접속(QR)** 화면에서도 QR·URL을 볼 수 있다(폰으로 스캔·공유하기 편함).
- 빌드 PC가 오프라인이면 다운로드가 실패하고 경고만 남는다. 이때는 [릴리스 페이지](https://github.com/cloudflare/cloudflared/releases)에서 받아 **`cloudflared`(Windows는 `cloudflared.exe`) 를 실행파일 옆에 두면** 된다(PATH 설치도 가능).
- cloudflared 가 없으면 터널은 건너뛰고 로컬(같은 Wi-Fi에서 이 PC의 IP)로만 접속 가능하다.

> **이 URL은 서버를 껐다 켤 때마다 바뀐다.** URL이 공개되므로 앱 로그인(암호)이 유일한 접근 통제다.

### 업데이트 (새 버전 배포)
새 버전이 DB 스키마를 올려야 하면 서버는 켜지지 않고 `마이그레이션.bat` 을 실행하라고 안내한다(아래 「마이그레이션 주의 사항」). 그래서 순서를 지킨다.

1. 서버 창을 닫는다.
2. 새 릴리스의 **`백업.bat` · `복구.bat` · `마이그레이션.bat`** 을 운영 폴더에 복사한다(처음 한 번. 이미 있으면 새것으로 덮어쓴다).
3. 운영 폴더에서 **`백업.bat`** 을 실행한다 → `backup\<날짜-시각>\` 에 `data\` 의 DB와 **지금의(옛) `church_check.exe`** 가 담긴다. 실행파일을 바꾸기 **전**에 해야 옛 실행파일이 남는다.
4. **`church_check.exe` · `public/` · `template/`** 를 운영 폴더에 덮어쓴다. `config.json` 과 `data/` 는 그대로 두면 암호·출석 데이터가 유지된다. cloudflared 는 바뀌지 않으므로 교체할 필요 없다.
5. `서버실행.bat` 으로 켠다. 켜지면 끝이다. **"DB 스키마가 vN입니다"** 하고 멈추면 6으로 간다.
6. **`마이그레이션.bat`** 을 실행한다. 한 번 더 백업한 뒤 올라갈 단계와 지울 데이터 건수를 보여 준다. 내용을 읽고 `업데이트` 를 입력해야 올라가고, 그 밖의 입력은 아무것도 바꾸지 않고 끝난다. 올린 뒤 `서버실행.bat` 으로 켠다.

새 버전에 문제가 있으면 서버를 끄고 **`복구.bat`** 을 실행해 3의 백업을 고른다. DB와 실행파일이 함께 그때로 돌아간다 — DB만 되돌리면 새 실행파일이 그 DB로는 켜지지 않는다. 복구 직전 상태는 `backup\<날짜-시각>-before-restore\` 로 먼저 남으므로 복구도 되돌릴 수 있다.

macOS는 같은 순서를 `.command` 판본으로 실행한다: 전체 설치는 dmg의 `설치.command`(암호를 그때 묻고 `~/Applications/church_check`에 설치), 갱신은 운영 창의 **업데이트**(`업데이트.command`가 zip으로 실행파일·자산만 교체 — `config.json`·`data/` 보존), 백업·복구·마이그레이션은 `백업.command` · `복구.command` · `마이그레이션.command`, 실행은 `서버실행.command`. 운영 창(`church_check.app`)은 zip에 없으므로 dmg를 다시 열어 `설치.command`를 실행해 갱신한다.

### 마이그레이션 주의 사항
DB 스키마의 버전은 `data/church.db` 안에 적혀 있고(`user_version`), 실행파일마다 필요한 버전이 정해져 있다. 버전을 올리는 일이 마이그레이션이다.

- **자동으로 올리지 않는다.** 데이터가 든 DB의 버전이 낮으면 서버는 아무것도 바꾸지 않고 멈춘다. 올리는 길은 `마이그레이션.bat`(개발 환경은 `npm run migrate`) 하나뿐이고, `업데이트` 를 직접 입력해야 진행한다. DB 파일이 없는 첫 설치만 서버가 바로 최신 스키마로 만든다 — 지울 데이터가 없기 때문이다.
- **데이터를 지울 수 있고, 되돌릴 수 없다.** 예: v3 은 출석 종류 `기타` 를 없애면서 `기타` 로 찍힌 출석을 지운다(교회 확인: 다른 예배는 결석이다). `마이그레이션.bat` 이 단계마다 무엇을 몇 건 지우는지 보여 주므로, 숫자를 확인한 뒤 입력한다.
- **올리기 전에 반드시 백업한다.** `마이그레이션.bat` 이 스스로 `backup\<날짜-시각>-before-migrate\` 를 남기지만, 이것은 이미 새 실행파일로 바꾼 뒤의 사본이다. 옛 실행파일까지 되돌리려면 위 「업데이트」 3의 백업이 있어야 한다.
- **올린 DB를 옛 실행파일로 열지 않는다.** 옛 실행파일은 새 스키마를 모른다. 되돌릴 때는 `복구.bat` 으로 DB와 실행파일을 함께 되돌린다.
- **서버가 켜져 있으면 하지 않는다.** `백업.bat` · `복구.bat` · `마이그레이션.bat` 은 서버가 켜져 있으면 실행을 거부한다.
- **도중에 실패하면 그 단계 전체가 취소된다.** 단계마다 트랜잭션으로 적용하므로 DB는 실패한 단계 바로 앞 버전에 그대로 남는다. 오류 문구를 그대로 개발 담당자에게 전한다.

### 백업
- 관리자 → **전체 백업 다운로드** 로 DB 스냅샷(`.db`)을 받는다.
- 그 스냅샷은 관리자 → **백업 파일 복원** 으로 되돌린다. 서버가 켜진 상태에서도 작동하고, 구버전 스키마 백업도 복원된다 — 복원 전에 스키마를 지금 버전까지 올리며 지우거나 빠지는 일을 확인 화면에 미리 보여 준다(지우는 출석과 빠지는 승격 시점은 날짜·이름까지 적는다). 구버전 방문자 행은 모두 방문 줄로 남고, 연락처·동선이 들어 있는 사람은 새가족 등록정보로 옮겨진다(사람은 연락처로 묶고 연락처가 없으면 이름·생년·성별로 묶는다 — 둘 다 적히지 않은 행은 같은 이름이면 합쳐진다). 지금 실행파일보다 새 스키마의 백업은 거부된다. 되돌리기 직전 상태는 `backup\<시각>-before-restore\` 에 먼저 남는다.
- 서버를 끈 상태라면 운영 폴더의 **`백업.bat`** 으로 `backup\` 에 남기고 **`복구.bat`** 으로 되돌린다(위 「업데이트」 참고). 두 스크립트는 서버가 켜져 있으면 실행을 거부한다. `backup\` 에는 출석 데이터가 들어 있으므로 다른 사람에게 폴더를 넘길 때 함께 넘기지 않는다.
- 권장: `data/` 폴더(또는 release 전체)를 OneDrive/Google Drive 동기화 폴더에 두면 자동 백업이 된다. 매주 PDF도 그 자체로 스냅샷 역할을 한다.

---

## 기술 스택
Node.js + TypeScript · Hono · htmx · `node:sqlite` · puppeteer-core · exceljs. 단일 exe는 esbuild 번들 + Node SEA(postject).
