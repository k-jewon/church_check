import { Hono } from 'hono';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { getDb, DB_PATH } from '../db/index.js';
import { LATEST_VERSION } from '../db/migrate.js';
import { applyBackup, inspectBackup, upgradeBackup, upgradeSteps, type BackupSummary } from '../db/restore.js';
import { alertScript, html, page, raw } from '../views/layout.js';
import {
  countMembers,
  createMember,
  deleteAllMembers,
  formatBirthYear,
  getMember,
  insertMany,
  isRole,
  listMembers,
  listSoks,
  normalizeBirthYear,
  buildSokStates,
  resolveAssignment,
  FIXED_SOKS,
  ROLES,
  type NewMember,
  setActive,
  updateMember,
  type Member,
} from '../domain/members.js';
import {
  deleteNewFamily,
  getProfile,
  isRoute,
  promoteToBeliever,
  registerNewFamily,
  ROUTES,
  sessionCounts,
  updateNewFamily,
  type NewProfile,
} from '../domain/newfamily.js';
import {
  parseProfileForm,
  profileForm,
  profileValues,
  profileValuesOf,
  type ProfileFormValues,
} from '../views/newfamily-form.js';
import { parseRoster } from '../import/excel.js';
import { buildGrid } from '../report/grid.js';
import { renderReportHTML } from '../report/template.js';
import { renderPdf } from '../report/pdf.js';
import { currentSunday, recentSundays } from '../domain/sundays.js';
import { countAttendance } from '../domain/attendance.js';
import { getTunnelUrl } from '../setup/tunnel.js';
import QRCode from 'qrcode';

const REPORT_TITLE = '청년부';

// 이 화면은 정식 성도 명단이다. 새가족은 속·직분이 비어 있는데 아래 폼이 둘 다
// 요구하므로, 저장하는 순간 신분이 성도로 바뀌고 직분은 드롭다운의 첫 값(속장)이
// 된다. 승격은 결정이지 수정 화면의 부수 효과가 아니므로 막아 둔다.
// 빗장은 남되 이제 갈 곳을 가리킨다 — 승격은 `/admin/newfamily` 가 맡는다.
const NEWFAMILY_LOCKED =
  '새가족은 이 화면에서 수정할 수 없습니다. 속·직분을 넣어 저장하면 정식 성도가 되어 버립니다. 새가족 관리에서 승격하세요.';

export const adminRoutes = new Hono();

// ---- Dashboard ----
adminRoutes.get('/', (c) => {
  const total = countMembers();
  const body = html`
    <div class="card">
      <h1>관리</h1>
      <p>등록 성도: <strong>${total}</strong>명</p>
      <ul class="menu">
        <li><a href="/admin/members">명단 관리</a></li>
        <li><a href="/admin/newfamily">새가족 관리</a></li>
        <li><a href="/admin/upload">명단 엑셀 업로드</a></li>
        <li><a href="/admin/template">명단 템플릿 내려받기</a></li>
        <li><a href="/admin/report">출석부 PDF 만들기</a></li>
        <li><a href="/admin/backup">전체 백업 다운로드</a></li>
        <li><a href="/admin/restore">백업 파일 복원</a></li>
        <li><a href="/admin/tunnel">폰 접속(QR)</a></li>
      </ul>
    </div>`;
  return c.html(page({ title: '관리', section: 'admin', body }));
});

// ---- Member list + add form ----
adminRoutes.get('/members', (c) => c.html(membersPage()));

function membersPage(opts?: { values?: FormValues; alert?: string }) {
  const members = listMembers();
  const soks = groupBySok(members);
  const list = soks.length
    ? soks.map(
        ([sok, rows]) => html`
          <div class="sok-block">
            <h3>${sok} <span class="muted">(${rows.length})</span></h3>
            <ul class="member-list">
              ${rows.map(
                (m) => html`
                  <li class="${m.active ? '' : 'inactive'}">
                    <span>${m.name}(${formatBirthYear(m.birth_year)}) · ${m.role ?? m.stage}${m.active ? raw('') : html` · <em>비활성</em>`}</span>
                    <span class="row-actions">
                      ${m.stage === '성도'
                        ? html`<a href="/admin/members/${m.id}/edit">수정</a>`
                        : raw('')}
                      <form method="post" action="/admin/members/${m.id}/active" class="inline">
                        <input type="hidden" name="active" value="${m.active ? '0' : '1'}" />
                        <button class="linklike" type="submit">${m.active ? '비활성' : '활성'}</button>
                      </form>
                    </span>
                  </li>`,
              )}
            </ul>
          </div>`,
      )
    : html`<p class="muted">등록된 성도가 없습니다. <a href="/admin/upload">엑셀 업로드</a>로 시작하세요.</p>`;

  const body = html`
    <div class="card">
      <h1>명단 관리</h1>
      ${list}
    </div>
    <div class="card">
      <h2>성도 추가</h2>
      ${memberForm({ action: '/admin/members', soks: sokOptions(), values: opts?.values })}
    </div>
    ${alertScript(opts?.alert)}`;
  return page({ title: '명단 관리', section: 'admin', body });
}

adminRoutes.post('/members', async (c) => {
  const body = await c.req.parseBody();
  const parsed = parseMemberForm(body, { members: listMembers() });
  if ('error' in parsed) {
    return c.html(membersPage({ values: formValues(body), alert: parsed.error }), 400);
  }
  createMember(parsed.value);
  return c.redirect('/admin/members');
});

adminRoutes.get('/members/:id/edit', (c) => {
  const id = Number(c.req.param('id'));
  const m = getMember(id);
  if (!m) return c.html(errorPage('성도를 찾을 수 없습니다.', '/admin/members'), 404);
  if (m.stage !== '성도') return c.html(errorPage(NEWFAMILY_LOCKED, '/admin/members'), 400);
  return c.html(editPage(m));
});

function editPage(m: Member, opts?: { values?: FormValues; alert?: string }) {
  const body = html`
    <div class="card">
      <h1>성도 수정</h1>
      ${memberForm({
        action: `/admin/members/${m.id}`,
        member: m,
        soks: sokOptions(),
        values: opts?.values,
      })}
    </div>
    ${alertScript(opts?.alert)}`;
  return page({ title: '성도 수정', section: 'admin', body });
}

adminRoutes.post('/members/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const existing = getMember(id);
  if (!existing) return c.html(errorPage('성도를 찾을 수 없습니다.', '/admin/members'), 404);
  if (existing.stage !== '성도') return c.html(errorPage(NEWFAMILY_LOCKED, '/admin/members'), 400);
  const rawBody = await c.req.parseBody();
  const parsed = parseMemberForm(rawBody, {
    members: listMembers(),
    member: existing,
  });
  if ('error' in parsed) {
    return c.html(editPage(existing, { values: formValues(rawBody), alert: parsed.error }), 400);
  }
  updateMember(id, parsed.value);
  return c.redirect('/admin/members');
});

adminRoutes.post('/members/:id/active', async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.parseBody();
  setActive(id, String(body.active) === '1');
  return c.redirect('/admin/members');
});

// ---- 새가족 ----
// 개인정보(연락처·성별·인도자·경로)가 모이는 유일한 화면이라 `/admin/*` 아래에만
// 둔다. 주일 현장의 출석 체크에는 이 정보가 필요 없다.
// 근거: context/wayfinder/tickets/12-방문-새가족-등록-경로-통합.md
adminRoutes.get('/newfamily', (c) => c.html(newFamilyPage()));

function newFamilyPage(opts?: { values?: ProfileFormValues; alert?: string }) {
  const rows = listMembers().filter((m) => m.stage === '새가족');
  const counts = sessionCounts();

  const list = rows.length
    ? html`
        <ul class="member-list">
          ${rows.map((m) => {
            const p = getProfile(m.id);
            const detail = [p?.phone, p?.gender, p?.inviter ? `인도 ${p.inviter}` : '', routeLabel(p)]
              .filter(Boolean)
              .join(' · ');
            return html`
              <li class="${m.active ? '' : 'inactive'}">
                <span>
                  ${m.name}(${formatBirthYear(m.birth_year)}) ·
                  <strong>${sessionLabel(counts.get(m.id) ?? 0)}</strong>
                  ${detail ? html` <span class="muted">${detail}</span>` : raw('')}
                </span>
                <span class="row-actions">
                  <a href="/admin/newfamily/${m.id}/edit">수정</a>
                  <a href="/admin/newfamily/${m.id}/promote">성도로 승격</a>
                  <form method="post" action="/admin/newfamily/${m.id}/delete" class="inline"
                    onsubmit="return confirm('${m.name} 님을 지웁니다. 등록정보·모임 회차·이미 찍힌 출석이 함께 사라지며 되돌릴 수 없습니다. 계속합니까?');">
                    <button class="linklike" type="submit">삭제</button>
                  </form>
                </span>
              </li>`;
          })}
        </ul>`
    : html`<p class="muted">진행 중인 새가족이 없습니다.</p>`;

  const body = html`
    <div class="card">
      <h1>새가족 관리</h1>
      ${list}
      <p class="muted">회차는 예배가 아니라 <strong>예배 후 새가족 모임</strong> 참여이며, 주일 출석 입력 화면에서 체크합니다.</p>
    </div>
    <div class="card">
      <h2>새가족 등록</h2>
      ${profileForm('/admin/newfamily', opts?.values)}
    </div>
    ${alertScript(opts?.alert)}`;
  return page({ title: '새가족 관리', section: 'admin', body });
}

adminRoutes.post('/newfamily', async (c) => {
  const body = await c.req.parseBody();
  const parsed = parseProfileForm(body);
  if ('error' in parsed) {
    return c.html(newFamilyPage({ values: profileValues(body), alert: parsed.error }), 400);
  }
  registerNewFamily(parsed.member, parsed.profile);
  return c.redirect('/admin/newfamily');
});

// 수정 — 이름·생년과 등록정보만 고친다. 속·직분 칸이 없으므로 저장이 승격으로
// 새지 않는다. 명단 관리 화면이 새가족을 막아 둔 이유가 여기서 풀린다.
adminRoutes.get('/newfamily/:id/edit', (c) => {
  const m = getMember(Number(c.req.param('id')));
  if (!m) return c.html(errorPage('새가족을 찾을 수 없습니다.', '/admin/newfamily'), 404);
  if (m.stage !== '새가족') return c.html(errorPage('이미 정식 성도입니다.', '/admin/newfamily'), 400);
  return c.html(editNewFamilyPage(m, profileValuesOf(m, getProfile(m.id))));
});

function editNewFamilyPage(m: Member, values: ProfileFormValues, alert?: string) {
  const body = html`
    <div class="card">
      <h1>새가족 수정</h1>
      ${profileForm(`/admin/newfamily/${m.id}`, values, '저장')}
      <p class="muted">모임 회차는 주일 출석 입력 화면에서 체크합니다. 속 배정은 <a href="/admin/newfamily/${m.id}/promote">승격</a>에서 합니다.</p>
      <p><a href="/admin/newfamily">← 새가족 관리</a></p>
    </div>
    ${alertScript(alert)}`;
  return page({ title: '새가족 수정', section: 'admin', body });
}

adminRoutes.post('/newfamily/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const m = getMember(id);
  if (!m) return c.html(errorPage('새가족을 찾을 수 없습니다.', '/admin/newfamily'), 404);
  if (m.stage !== '새가족') return c.html(errorPage('이미 정식 성도입니다.', '/admin/newfamily'), 400);

  const body = await c.req.parseBody();
  const parsed = parseProfileForm(body);
  if ('error' in parsed) {
    return c.html(editNewFamilyPage(m, profileValues(body), parsed.error), 400);
  }
  updateNewFamily(id, parsed.member, parsed.profile);
  return c.redirect('/admin/newfamily');
});

// 삭제 — 오등록을 되돌리는 일이다. 출석까지 함께 지워지므로 새가족에만 둔다.
adminRoutes.post('/newfamily/:id/delete', (c) => {
  const id = Number(c.req.param('id'));
  if (!deleteNewFamily(id)) {
    return c.html(errorPage('새가족을 찾을 수 없습니다.', '/admin/newfamily'), 404);
  }
  return c.redirect('/admin/newfamily');
});

// 승격 — 속을 배정하는 일이지 인적사항을 고치는 일이 아니므로 속·직분만 받는다.
// 배정 판정은 성도 추가와 같은 도메인 규칙을 그대로 쓴다.
adminRoutes.get('/newfamily/:id/promote', (c) => {
  const m = getMember(Number(c.req.param('id')));
  if (!m) return c.html(errorPage('새가족을 찾을 수 없습니다.', '/admin/newfamily'), 404);
  if (m.stage !== '새가족') return c.html(errorPage('이미 정식 성도입니다.', '/admin/newfamily'), 400);
  return c.html(promotePage(m));
});

function promotePage(m: Member, opts?: { sok?: string; role?: string; alert?: string }) {
  const role = opts?.role ?? '속원';
  const sok = opts?.sok ?? '';
  const body = html`
    <div class="card">
      <h1>성도로 승격</h1>
      <p><strong>${m.name}</strong>(${formatBirthYear(m.birth_year)}) — 새가족 과정을 마치고 속을 배정받습니다.</p>
      <form method="post" action="/admin/newfamily/${m.id}/promote">
        <label>직분
          <select name="role">
            ${ROLES.map((r) => html`<option value="${r}" ${role === r ? raw('selected') : raw('')}>${r}</option>`)}
          </select>
        </label>
        <label>속 (속장은 비워 두면 <strong>이름에서 새 속이 만들어집니다</strong>)
          <select name="sok">
            <option value="">— 선택 —</option>
            ${sokOptions().map((s) => html`<option value="${s}" ${sok === s ? raw('selected') : raw('')}>${s}</option>`)}
          </select>
        </label>
        <button type="submit">승격</button>
      </form>
      <p class="muted">등록정보와 회차 기록은 그대로 남고, 이미 찍힌 출석도 당시 신분인 <code>새가족</code>으로 남습니다.</p>
      <p><a href="/admin/newfamily">← 새가족 관리</a></p>
    </div>
    ${alertScript(opts?.alert)}`;
  return page({ title: '성도로 승격', section: 'admin', body });
}

adminRoutes.post('/newfamily/:id/promote', async (c) => {
  const id = Number(c.req.param('id'));
  const m = getMember(id);
  if (!m) return c.html(errorPage('새가족을 찾을 수 없습니다.', '/admin/newfamily'), 404);
  if (m.stage !== '새가족') return c.html(errorPage('이미 정식 성도입니다.', '/admin/newfamily'), 400);

  const body = await c.req.parseBody();
  const role = String(body.role ?? '').trim();
  const sok = String(body.sok ?? '').trim();
  const reject = (alert: string) => c.html(promotePage(m, { sok, role, alert }), 400);
  if (!isRole(role)) return reject('직분이 올바르지 않습니다.');

  const assigned = resolveAssignment({
    id,
    name: m.name,
    role,
    sok: sok || null,
    soks: buildSokStates(listMembers()),
  });
  if (!assigned.ok) return reject(assigned.error);

  promoteToBeliever(id, assigned.sok, role);
  return c.redirect('/admin/members');
});

// 4회를 채우고도 속을 배정받지 못하면 계속 `4주차`로 보인다 — 관계자가 배정되지
// 않은 사실을 빠르게 인지하기 위한 표기다(소유자 확정).
function sessionLabel(done: number): string {
  if (done === 0) return '회차 없음';
  return done >= 4 ? '4주차' : `${done}주차`;
}

function routeLabel(p: { route: string | null; route_note: string | null } | undefined): string {
  if (!p?.route) return '';
  return p.route === '기타' && p.route_note ? `기타(${p.route_note})` : p.route;
}

// ---- Template download ----
adminRoutes.get('/template', (c) => {
  const file = readFileSync(resolve(process.cwd(), 'template', 'roster-template.xlsx'));
  c.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  c.header('Content-Disposition', 'attachment; filename="roster-template.xlsx"');
  return c.body(file);
});

// ---- Upload (initial only) + reset ----
adminRoutes.get('/upload', (c) => {
  const total = countMembers();
  const marks = countAttendance();
  const body =
    total > 0
      ? html`
          <div class="card">
            <h1>명단 업로드</h1>
            <p class="error">이미 ${total}명이 등록되어 있어 업로드가 차단됩니다.</p>
            <p>소규모 변경은 <a href="/admin/members">명단 관리</a>에서 하세요. 전체를 다시 올리려면 아래에서 초기화해야 합니다.</p>
            <p class="error">초기화는 명단 ${total}명뿐 아니라 <strong>출석 기록 ${marks}건까지 함께 지웁니다.</strong> 되돌릴 수 없으니 먼저 <a href="/admin/backup">백업</a>을 받으세요.</p>
            <form method="post" action="/admin/reset" onsubmit="return confirm('명단 ${total}명과 출석 기록 ${marks}건을 모두 삭제합니다. 되돌릴 수 없습니다. 계속합니까?');">
              <label>확인 문구에 <code>DELETE</code> 를 입력<input name="confirm" placeholder="DELETE" /></label>
              <button type="submit" class="danger">전체 초기화</button>
            </form>
          </div>`
      : html`
          <div class="card">
            <h1>명단 업로드</h1>
            <p><a href="/admin/template">템플릿(xlsx)</a>을 내려받아 <code>이름·출생연도·속·직분</code>을 채운 뒤 업로드하세요.</p>
            <form method="post" action="/admin/upload" enctype="multipart/form-data">
              <label>명단 파일<input type="file" name="file" accept=".xlsx" required /></label>
              <button type="submit">업로드</button>
            </form>
          </div>`;
  return c.html(page({ title: '명단 업로드', section: 'admin', body }));
});

adminRoutes.post('/upload', async (c) => {
  if (countMembers() > 0) {
    return c.html(errorPage('이미 명단이 있어 업로드할 수 없습니다.', '/admin/upload'), 409);
  }
  const body = await c.req.parseBody();
  const file = body['file'];
  if (!(file instanceof File)) {
    return c.html(errorPage('파일이 없습니다.', '/admin/upload'), 400);
  }
  const buf = Buffer.from(await file.arrayBuffer());
  const { members, errors } = await parseRoster(buf);

  if (errors.length) {
    const body2 = html`
      <div class="card">
        <h1>업로드 오류</h1>
        <p class="error">${errors.length}건의 오류로 업로드를 중단했습니다. (전부 통과해야 저장됩니다.)</p>
        <ul>${errors.map((e) => html`<li>${e}</li>`)}</ul>
        <a href="/admin/upload">다시 시도</a>
      </div>`;
    return c.html(page({ title: '업로드 오류', section: 'admin', body: body2 }), 400);
  }
  if (!members.length) {
    return c.html(errorPage('유효한 행이 없습니다.', '/admin/upload'), 400);
  }
  insertMany(members);
  return c.redirect('/admin/members');
});

adminRoutes.post('/reset', async (c) => {
  const body = await c.req.parseBody();
  if (String(body.confirm) !== 'DELETE') {
    return c.html(errorPage('확인 문구가 일치하지 않습니다.', '/admin/upload'), 400);
  }
  deleteAllMembers();
  return c.redirect('/admin/upload');
});

// ---- backup (full DB snapshot) ----
adminRoutes.get('/backup', (c) => {
  const tmp = resolve(dirname(DB_PATH), 'backup-tmp.db');
  getDb().exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  try {
    const file = readFileSync(tmp);
    const stamp = new Date().toISOString().slice(0, 10);
    c.header('Content-Type', 'application/octet-stream');
    c.header('Content-Disposition', `attachment; filename="church-backup-${stamp}.db"`);
    return c.body(file as unknown as ArrayBuffer);
  } finally {
    try {
      unlinkSync(tmp);
    } catch {
      /* ignore */
    }
  }
});

// ---- restore (apply a downloaded .db snapshot, server stays running) ----
// 올린 파일은 고정 이름의 임시로 저장해 확인 단계까지 유지한다. 경로를 받지 않으므로 경로 조작이 불가능하다.
const RESTORE_TMP = resolve(dirname(DB_PATH), 'restore-tmp.db');
const RESTORE_WORD = 'RESTORE';

function visitsNow(): number {
  return (getDb().prepare('SELECT COUNT(*) AS n FROM visit_log').get() as { n: number }).n;
}

adminRoutes.get('/restore', (c) => {
  const body = html`
    <div class="card">
      <h1>백업 파일 복원</h1>
      <p><a href="/admin/backup">전체 백업 다운로드</a>로 받은 <code>.db</code> 파일을 올리면 지금 DB를 그 백업의 상태로 되돌립니다. 서버가 켜진 상태에서도 작동합니다.</p>
      <p>구버전 스키마의 백업도 복원할 수 있습니다. 복원 전에 스키마를 지금 버전까지 올리며, 지우거나 바꾸는 일을 확인 화면에서 미리 보여 줍니다. 지금 실행파일보다 새 스키마의 백업은 거부됩니다.</p>
      <p class="muted">되돌리기 직전 상태는 <code>backup\\&lt;시각&gt;-before-restore\\</code>에 먼저 남으므로 복구.bat으로 되돌릴 수 있습니다.</p>
      <form method="post" action="/admin/restore" enctype="multipart/form-data">
        <label>백업 파일<input type="file" name="file" accept=".db" required /></label>
        <button type="submit">올리기</button>
      </form>
    </div>`;
  return c.html(page({ title: '백업 파일 복원', section: 'admin', body }));
});

adminRoutes.post('/restore', async (c) => {
  const body = await c.req.parseBody();
  const file = body['file'];
  if (!(file instanceof File)) return c.html(errorPage('파일이 없습니다.', '/admin/restore'), 400);
  writeFileSync(RESTORE_TMP, Buffer.from(await file.arrayBuffer()));
  let backup: BackupSummary;
  try {
    backup = inspectBackup(RESTORE_TMP);
  } catch (err) {
    try {
      unlinkSync(RESTORE_TMP);
    } catch {
      /* ignore */
    }
    return c.html(errorPage(err instanceof Error ? err.message : String(err), '/admin/restore'), 400);
  }
  const now = { members: countMembers(), attendance: countAttendance(), visits: visitsNow() };
  const steps = upgradeSteps(RESTORE_TMP);
  const upgradeNote = steps.length
    ? html`
        <p>백업의 스키마가 v${backup.version}입니다. 복원 전에 지금 버전(v${LATEST_VERSION})까지 올립니다. 각 단계가 하는 일:</p>
        <ul>${steps.map((s) => html`<li>v${s.version}: ${s.describe}</li>`)}</ul>`
    : '';
  const confirmBody = html`
    <div class="card">
      <h1>복원 확인</h1>
      <p>올린 백업: 명단 <strong>${backup.members}</strong>명 · 출석 <strong>${backup.attendance}</strong>건 · 방문 기록 <strong>${backup.visits}</strong>건</p>
      <p>지금 DB: 명단 <strong>${now.members}</strong>명 · 출석 <strong>${now.attendance}</strong>건 · 방문 기록 <strong>${now.visits}</strong>건</p>
      ${upgradeNote}
      <p class="error">복원하면 지금 DB가 백업의 상태로 바뀌고 되돌릴 수 없습니다. 직전 상태는 백업 폴더의 <code>*-before-restore</code>에 남습니다.</p>
      <form method="post" action="/admin/restore/confirm">
        <label>확인 문구에 <code>${RESTORE_WORD}</code> 를 입력<input name="confirm" placeholder="${RESTORE_WORD}" /></label>
        <button type="submit" class="danger">복원</button>
      </form>
      <a href="/admin/restore">다시 고르기</a>
    </div>`;
  return c.html(page({ title: '복원 확인', section: 'admin', body: confirmBody }));
});

adminRoutes.post('/restore/confirm', async (c) => {
  const body = await c.req.parseBody();
  if (String(body.confirm) !== RESTORE_WORD) return c.html(errorPage('확인 문구가 일치하지 않습니다.', '/admin/restore'), 400);
  if (!existsSync(RESTORE_TMP)) return c.html(errorPage('올린 백업 파일이 없습니다. 다시 업로드하세요.', '/admin/restore'), 400);
  try {
    // 올린 파일을 먼저 업그레이드한 뒤 스왑한다. 업그레이드가 실패하면 운영 DB는 전혀 건드리지 않는다.
    const fromVersion = inspectBackup(RESTORE_TMP).version;
    upgradeBackup(RESTORE_TMP);
    const summary = applyBackup(RESTORE_TMP);
    unlinkSync(RESTORE_TMP);
    const upgradeLine =
      fromVersion < LATEST_VERSION
        ? html`<p>백업의 스키마를 v${fromVersion}에서 v${LATEST_VERSION}로 올리며 복원했습니다.</p>`
        : '';
    const done = html`
      <div class="card">
        <h1>복원 완료</h1>
        <p>백업의 상태로 되돌렸습니다: 명단 <strong>${summary.members}</strong>명 · 출석 <strong>${summary.attendance}</strong>건 · 방문 기록 <strong>${summary.visits}</strong>건</p>
        ${upgradeLine}
        <p class="muted">되돌리기 직전 상태는 <code>backup\\*-before-restore\\</code>에 있습니다. 더 되돌리려면 복구.bat를 쓰세요.</p>
        <a href="/admin">관리로</a>
      </div>`;
    return c.html(page({ title: '복원 완료', section: 'admin', body: done }));
  } catch (err) {
    // 올린 파일은 남아 있으니 확인 재시도나 다시 고르기가 가능합니다.
    return c.html(errorPage(err instanceof Error ? err.message : String(err), '/admin'), 500);
  }
});

// ---- phone access (cloudflared tunnel QR) ----
adminRoutes.get('/tunnel', async (c) => {
  const url = getTunnelUrl();
  const body = url
    ? html`
        <div class="card">
          <h1>폰 접속 (QR)</h1>
          <p>폰 카메라로 아래 QR을 찍으면 이 화면에 접속됩니다.</p>
          <img src="${await QRCode.toDataURL(url, { margin: 1, width: 320 })}" alt="접속 QR" style="max-width:320px;width:100%;height:auto" />
          <p><a href="${url}">${url}</a></p>
          <p class="muted">이 주소는 서버를 끄면 사라지고, 다시 켜면 새 주소가 생깁니다.</p>
        </div>`
    : html`
        <div class="card">
          <h1>폰 접속 (QR)</h1>
          <p class="muted">아직 외부 접속 주소가 준비되지 않았습니다. cloudflared 가 있으면 서버 시작 후 몇 초 안에 만들어지니 잠시 뒤 새로고침 하세요.</p>
          <p class="muted">계속 안 나오면 cloudflared 가 없는 경우입니다. <a href="https://github.com/cloudflare/cloudflared/releases">cloudflared 내려받기</a> → 파일 이름을 <code>cloudflared.exe</code>(macOS는 <code>cloudflared</code>)로 두고 프로그램과 같은 폴더에 넣은 뒤 다시 실행하세요.</p>
          <p class="muted">그 전까지는 같은 Wi-Fi에서 이 PC의 IP(<code>http://&lt;이 PC의 IP&gt;:3000</code>)로 접속할 수 있습니다.</p>
        </div>`;
  return c.html(page({ title: '폰 접속(QR)', section: 'admin', body }));
});

// ---- report (PDF) ----
adminRoutes.get('/report', (c) => {
  const recent = recentSundays(new Date(), 4);
  const from = recent[0];
  const to = currentSunday(new Date());
  const body = html`
    <div class="card">
      <h1>출석부 PDF 만들기</h1>
      <form id="rf" method="get" action="/admin/report/pdf" target="_blank">
        <label>시작 주일<input type="date" name="from" id="from" value="${from}" required /></label>
        <label>종료 주일<input type="date" name="to" id="to" value="${to}" required /></label>
        <div class="btn-row">
          <button type="button" class="linklike" onclick="preset()">최근 4주</button>
          <button type="submit" formaction="/admin/report/preview">미리보기(HTML)</button>
          <button type="submit">PDF 다운로드</button>
        </div>
      </form>
      <p class="muted">범위 안의 모든 주일이 열로 표시됩니다. A4 1장에 맞게 축소되며, 너무 작아지면(7pt 미만) 여러 장으로 나뉩니다.</p>
    </div>
    <script>
      function preset(){
        var t=new Date();
        function sun(off){var d=new Date(t);d.setDate(t.getDate()-t.getDay()-off*7);return d.toISOString().slice(0,10);}
        document.getElementById('to').value=sun(0);
        document.getElementById('from').value=sun(3);
      }
    </script>`;
  return c.html(page({ title: '출석부 PDF', section: 'admin', body }));
});

adminRoutes.get('/report/preview', (c) => {
  const from = String(c.req.query('from') ?? '');
  const to = String(c.req.query('to') ?? '');
  const grid = buildGrid(from, to);
  return c.html(renderReportHTML(grid, { title: REPORT_TITLE, from, to }));
});

adminRoutes.get('/report/pdf', async (c) => {
  const from = String(c.req.query('from') ?? '');
  const to = String(c.req.query('to') ?? '');
  const grid = buildGrid(from, to);
  const htmlStr = renderReportHTML(grid, { title: REPORT_TITLE, from, to });
  const pdf = await renderPdf(htmlStr);
  c.header('Content-Type', 'application/pdf');
  c.header('Content-Disposition', `attachment; filename="attendance_${from}_${to}.pdf"`);
  return c.body(pdf as unknown as ArrayBuffer);
});

// ---- helpers ----
function groupBySok(members: Member[]): [string, Member[]][] {
  const map = new Map<string, Member[]>();
  for (const m of members) {
    const key = m.sok ?? m.stage; // 새가족은 속이 없다
    const arr = map.get(key) ?? [];
    arr.push(m);
    map.set(key, arr);
  }
  return [...map.entries()]; // listMembers already sorted by sok, role, name
}

// 속은 반드시 속장을 갖는다(군인속만 예외). **속은 속장이 생기면서 생기므로**
// 속 이름을 따로 받지 않는다 — 속장을 넣고 속을 비워 두면 그 사람의 이름에서
// 만들어진다. 나머지 직분은 있는 속에서 고르기만 한다. 자유 입력이면 오타 한 건이
// 그 사람을 조용히 별도 속으로 그린다.
// 거부되면 같은 화면을 다시 그리므로, 방금 넣은 값이 살아 있어야 한다.
export interface FormValues {
  name: string;
  birth_year: string;
  sok: string;
  role: string;
}

function formValues(body: Record<string, unknown>): FormValues {
  return {
    name: String(body.name ?? '').trim(),
    birth_year: String(body.birth_year ?? '').trim(),
    sok: String(body.sok ?? '').trim(),
    role: String(body.role ?? '').trim(),
  };
}

function memberForm(opts: { action: string; member?: Member; soks: string[]; values?: FormValues }) {
  const m = opts.member;
  const v = opts.values;
  const name = v?.name ?? m?.name ?? '';
  const birth = v?.birth_year ?? (m ? formatBirthYear(m.birth_year) : '');
  const role = v?.role ?? m?.role ?? '속원';
  const sok = v?.sok ?? m?.sok ?? '';
  return html`
    <form method="post" action="${opts.action}">
      <label>이름<input name="name" value="${name}" required /></label>
      <label>출생연도 (2자리 또는 4자리 · 미입력 가능)<input name="birth_year" value="${birth}" /></label>
      <label>직분
        <select name="role">
          ${ROLES.map((r) => html`<option value="${r}" ${role === r ? raw('selected') : raw('')}>${r}</option>`)}
        </select>
      </label>
      <label>속 (속장은 비워 두면 <strong>이름에서 새 속이 만들어집니다</strong>)
        <select name="sok">
          <option value="">— 선택 —</option>
          ${opts.soks.map((s) => html`<option value="${s}" ${sok === s ? raw('selected') : raw('')}>${s}</option>`)}
        </select>
      </label>
      <button type="submit">저장</button>
    </form>`;
}

// 군인속은 속장이 없고 새가족속은 이름이 속장에서 나오지 않는다. 둘 다 위 규칙으로는
// 만들어질 수 없으므로 목록에 항상 둔다.
function sokOptions(): string[] {
  return [...new Set([...listSoks(), ...FIXED_SOKS])].sort((a, b) => a.localeCompare(b, 'ko'));
}

// 이 화면은 정식 성도 명단이다. 새가족은 속·직분이 없으므로 여기서 만들지 않는다.
type ParsedForm = { value: NewMember } | { error: string };
function parseMemberForm(
  body: Record<string, unknown>,
  opts: { members: Member[]; member?: Member },
): ParsedForm {
  const name = String(body.name ?? '').trim();
  const sok = String(body.sok ?? '').trim();
  const role = String(body.role ?? '').trim();
  const birthRaw = String(body.birth_year ?? '').trim();
  const birth = birthRaw === '' ? null : normalizeBirthYear(birthRaw);
  if (!name) return { error: '이름을 입력하세요.' };
  if (birthRaw !== '' && birth === null) return { error: '출생연도가 올바르지 않습니다.' };
  if (!isRole(role)) return { error: '직분이 올바르지 않습니다.' };

  // 속 배정은 도메인 규칙이다. 화면은 판정을 그대로 쓴다.
  const assigned = resolveAssignment({
    id: opts.member?.id,
    name,
    role,
    sok: sok || null,
    current: opts.member?.sok ? { sok: opts.member.sok, role: opts.member.role! } : undefined,
    soks: buildSokStates(opts.members),
  });
  if (!assigned.ok) return { error: assigned.error };
  return { value: { name, birth_year: birth, stage: '성도', sok: assigned.sok, role } };
}

function errorPage(message: string, back: string) {
  return page({
    title: '오류',
    section: 'admin',
    body: html`<div class="card"><h1>오류</h1><p class="error">${message}</p><a href="${back}">돌아가기</a></div>`,
  });
}
