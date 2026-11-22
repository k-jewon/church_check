import type { DatabaseSync } from 'node:sqlite';
import { SCHEMA_SQL, SCHEMA_V2_SQL, SCHEMA_V3_SQL } from './schema.js';

export type Migration = {
  version: number;
  up: (db: DatabaseSync) => void;
  // 올리기 전에 운영자에게 보일 설명. 지우는 데이터가 있으면 몇 건인지까지 센다.
  describe?: (db: DatabaseSync) => string;
};

// v1의 방문자 행은 사람 레코드였고 연락처·동선을 들고 있었다. 새 모델에서는 방문이
// (날짜·이름) 줄이고 개인정보는 새가족 등록정보에만 생기므로 행을 두 갈래로 나눈다.
type VisitorRow = {
  name: string;
  phone: string | null;
  gender: string | null;
  birth_year: number | null;
  inviter: string | null;
  route: string | null;
  route_note: string | null;
  visit_date: string;
  promoted_member_id: number | null;
  created_at: string;
};

const VISITOR_ROWS = `SELECT name, phone, gender, birth_year, inviter, route, route_note, visit_date, promoted_member_id, created_at
   FROM visitor ORDER BY visit_date DESC, id DESC`;

/** 명단의 이름→사람. 구버전 방문자가 이미 명단에 있는 사람인지 보는 데 쓴다. */
function membersByName(db: DatabaseSync): Map<string, { id: number; birth_year: number | null }> {
  return new Map(
    (
      db.prepare('SELECT name, id, birth_year FROM member').all() as { name: string; id: number; birth_year: number | null }[]
    ).map((r) => [r.name, { id: r.id, birth_year: r.birth_year }]),
  );
}

/**
 * 사람 식별 key. 연락처가 있으면 연락처로 묶는다(서로 다른 이름의 같은 사람도 한 사람으로 본다).
 * 연락처가 없으면 이름+생년·성별로 묶어 같은 이름의 다른 사람을 분리한다.
 * shortcut: 연락처도 생년·성별도 없는 방문 행은 이름으로만 묶인다 — 같은 이름의 남남이 합쳐진다. 연락처 없는 행과 있는 행은 같은 사람이라도 따로 서는다. 사람 식별을 데이터로 해야 하면 그룹 규칙을 바꾼다.
 */
function identityKey(v: VisitorRow): string {
  if (v.phone) return `p:${v.phone}`;
  if (v.birth_year != null || v.gender) return `n:${v.name}|${v.birth_year ?? ''}|${v.gender ?? ''}`;
  return `n:${v.name}`;
}

type Move = { key: string; memberId: number | null; row: VisitorRow };

/**
 * 연락처·동선이 있는 방문자를 사람별로 묶고 등록정보를 붙일 사람을 정한다.
 * 승격된 행이 있으면 그 명단 사람, 명단에 같은 이름이 있어도 생년이 알리고 다르면 다른 사람으로 본다.
 * 둘 다 없으면 새 새가족으로 명단에 넣는다.
 */
function contactMoves(visitors: VisitorRow[], memberByName: Map<string, { id: number; birth_year: number | null }>): Move[] {
  const byIdentity = new Map<string, VisitorRow[]>();
  for (const v of visitors) {
    const key = identityKey(v);
    const rows = byIdentity.get(key) ?? [];
    rows.push(v);
    byIdentity.set(key, rows);
  }
  const moves: Move[] = [];
  for (const [key, rows] of byIdentity) {
    // 최신 방문 행이 우선이고 빈 칸은 이전 방문 행의 값으로 채운다 — 같은 사람이 일부 칸만 고쳐 적을 수 있다.
    const filled = <T>(pick: (r: VisitorRow) => T | null): T | null =>
      rows.map(pick).find((v) => v != null && v !== '') ?? null;
    const phone = filled((r) => r.phone);
    const route = filled((r) => r.route);
    const inviter = filled((r) => r.inviter);
    if (!phone && !route && !inviter) continue;
    const newest = rows[0]!;
    const first = rows[rows.length - 1]!;
    const birthYear = filled((r) => r.birth_year);
    const promoted = rows.find((r) => r.promoted_member_id != null)?.promoted_member_id ?? null;
    const onRoster = memberByName.get(newest.name);
    const samePerson = onRoster != null && (birthYear == null || onRoster.birth_year == null || onRoster.birth_year === birthYear);
    moves.push({
      key,
      memberId: promoted ?? (samePerson ? onRoster!.id : null),
      row: {
        ...newest,
        phone,
        route,
        inviter,
        gender: filled((r) => r.gender),
        birth_year: birthYear,
        route_note: filled((r) => r.route_note),
        created_at: first.created_at,
      },
    });
  }
  // 서로 다른 key가 한 명단 사람을 가리킬 수 있다(여러 이름이 같은 member로 승격됨) — 등록정보를 두 번 넣지 않는다.
  const taken = new Set<string>();
  return moves.filter((mv) => {
    const slot = mv.memberId != null ? `m:${mv.memberId}` : mv.key;
    if (taken.has(slot)) return false;
    taken.add(slot);
    return true;
  });
}

/** 확인 화면에 올리는 목록. 길면 잘라서 단락이 화면을 덮지 않게 한다. */
function listed(items: string[], cap = 12): string {
  return items.length > cap ? `${items.slice(0, cap).join(', ')}, 외 ${items.length - cap}건` : items.join(', ');
}

// Append-only. Version 1 is the schema as it stood before this runner existed;
// it is all CREATE ... IF NOT EXISTS, so re-running it on an existing DB is a no-op.
export const MIGRATIONS: Migration[] = [
  { version: 1, up: (db) => db.exec(SCHEMA_SQL), describe: () => '기본 표를 만든다' },
  {
    version: 2,
    up: (db) => {
      // 표를 다시 만들기 전에 읽는다. 빈 DB면 옮겨 할 행이 없어 전에와 같은 동작(재작성)이다.
      const members = db
        .prepare('SELECT id, name, birth_year, sok, role, active, created_at FROM member')
        .all() as { id: number; name: string; birth_year: number | null; sok: string; role: string; active: number; created_at: string }[];
      const attendance = db
        .prepare('SELECT member_id, service_date, status, updated_at FROM attendance')
        .all() as { member_id: number; service_date: string; status: string; updated_at: string }[];
      const visitors = db.prepare(VISITOR_ROWS).all() as VisitorRow[];
      // DROP 전에 읽는다: 표가 다시 만들어져도 명단의 이름·id는 그대로 옮겨진다.
      const moves = contactMoves(visitors, membersByName(db));

      db.exec(SCHEMA_V2_SQL);

      // v1에는 신분 개념이 없고 속·직분이 항상 채워져 있어 모든 행이 정식 성도 조건을 만족한다.
      const insMember = db.prepare(
        'INSERT INTO member (id, name, birth_year, stage, sok, role, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      );
      for (const m of members) insMember.run(m.id, m.name, m.birth_year, '성도', m.sok, m.role, m.active, m.created_at);

      // v1에는 당시 속 기록이 없다. 명단의 현재 속을 당시 속으로 박는다.
      const sokById = new Map(members.map((m) => [m.id, m.sok]));
      const insAttendance = db.prepare(
        'INSERT INTO attendance (member_id, service_date, status, stage_at, sok_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const a of attendance) insAttendance.run(a.member_id, a.service_date, a.status, '성도', sokById.get(a.member_id) ?? null, a.updated_at);

      // 방문은 줄로 남긴다. 모든 방문자 행은 날짜·이름 줄이 된다.
      const insVisit = db.prepare('INSERT INTO visit_log (visit_date, name, created_at) VALUES (?, ?, ?)');
      for (const v of visitors) insVisit.run(v.visit_date, v.name, v.created_at);

      // 연락처·동선은 그 사람의 등록정보로 옮긴다. 승격된 사람과 명단에 이미 있는 사람은
      // 새 명단을 만들지 않고 등록정보만 붙이고, 처음 들어오는 사람은 새가족으로 넣는다.
      const insNewMember = db.prepare("INSERT INTO member (name, birth_year, stage, created_at) VALUES (?, ?, '새가족', ?)");
      const setBirthYear = db.prepare('UPDATE member SET birth_year = ? WHERE id = ? AND birth_year IS NULL');
      const insProfile = db.prepare(
        'INSERT INTO newfamily_profile (member_id, phone, gender, inviter, route, route_note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      );
      for (const move of moves) {
        const p = move.row;
        const memberId =
          move.memberId ?? Number(insNewMember.run(p.name, p.birth_year, p.created_at).lastInsertRowid);
        if (move.memberId != null && p.birth_year != null) setBirthYear.run(p.birth_year, memberId);
        insProfile.run(memberId, p.phone, p.gender, p.inviter, p.route, p.route === '기타' ? p.route_note : null, p.created_at);
      }
    },
    describe: (db) => {
      const { n: m } = db.prepare('SELECT COUNT(*) AS n FROM member').get() as { n: number };
      const { n: a } = db.prepare('SELECT COUNT(*) AS n FROM attendance').get() as { n: number };
      const visitors = db.prepare(VISITOR_ROWS).all() as VisitorRow[];
      const moves = contactMoves(visitors, membersByName(db));
      if (m + a + visitors.length === 0) return '신분·속 스키마로 다시 만든다 — 옮길 행이 없다';
      const newMembers = moves.filter((mv) => mv.memberId == null).length;
      const attached = moves.length - newMembers;
      const moveNote = moves.length
        ? `연락처·동선이 있는 방문자 ${moves.length}명은 등록정보로 옮긴다(명단에 새 새가족 ${newMembers}명${attached ? `, 이미 있는 ${attached}명은 등록정보만 붙인다` : ''})`
        : '옮길 연락처·동선이 있는 방문자 행이 없다';
      const promoted = visitors.filter((v) => v.promoted_member_id != null);
      const lostNote = promoted.length
        ? ` 승격 시점은 남길 자리가 없어 빠진다 — 승격 추정 ${promoted.length}명: ${listed(promoted.map((v) => `${v.visit_date} ${v.name}`))}`
        : '';
      return `신분·속 스키마로 다시 만든다 — 명단 ${m}명·출석 ${a}건은 그대로 옮기고, 방문자 ${visitors.length}건은 방문 줄로 바꾼다. ${moveNote}${lostNote}`;
    },
  },
  {
    version: 3,
    up: (db) => db.exec(SCHEMA_V3_SQL),
    describe: (db) => {
      const etc = db
        .prepare(
          `SELECT attendance.service_date AS date, member.name AS name
           FROM attendance JOIN member ON member.id = attendance.member_id
           WHERE attendance.status = 'etc' ORDER BY attendance.service_date, member.name`,
        )
        .all() as { date: string; name: string }[];
      const detail = etc.length ? `(${listed(etc.map((r) => `${r.date} ${r.name}`))})` : '';
      return `출석 종류 \`기타\`를 없앤다 — 기타로 찍힌 출석 ${etc.length}건을 지운다${detail}`;
    },
  },
];

export const LATEST_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;

export function userVersion(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  return row.user_version;
}

/** Applies every migration newer than the DB's user_version, each in its own transaction. */
export function migrate(db: DatabaseSync, migrations: Migration[] = MIGRATIONS): number {
  const from = userVersion(db);
  for (const m of migrations) {
    if (m.version <= from) continue;
    db.exec('BEGIN');
    try {
      m.up(db);
      db.exec(`PRAGMA user_version = ${m.version}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  return userVersion(db);
}

// 데이터가 든 DB를 자동으로 올리지 않는다(소유자 결정 2026-10-07). 마이그레이션은 데이터를
// 지울 수 있고 되돌릴 수 없으므로, 백업한 뒤 `--migrate`로만 올린다. 표가 하나도 없는
// 빈 DB(첫 설치·테스트·시드)는 지울 것이 없으므로 바로 최신 스키마로 만든다.
export class SchemaBehindError extends Error {
  constructor(
    readonly from: number,
    readonly to: number,
  ) {
    super(
      `DB 스키마가 v${from}입니다. 이 실행파일은 v${to}가 필요합니다.\n` +
        '  서버를 켜기 전에 마이그레이션.bat(개발 환경은 npm run migrate)으로 DB를 올리세요.\n' +
        '  마이그레이션은 데이터를 지울 수 있으므로 README 「마이그레이션 주의 사항」을 먼저 읽으세요.',
    );
    this.name = 'SchemaBehindError';
  }
}

export function isEmpty(db: DatabaseSync): boolean {
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { n: number };
  return n === 0;
}

/** 빈 DB는 최신으로 만들고, 버전이 낮은 DB는 건드리지 않고 SchemaBehindError 를 던진다. */
export function ensureCurrent(db: DatabaseSync): void {
  if (isEmpty(db)) {
    migrate(db);
    return;
  }
  const from = userVersion(db);
  if (from < LATEST_VERSION) throw new SchemaBehindError(from, LATEST_VERSION);
}

/** 이 DB에 아직 적용되지 않은 단계와, 각 단계가 하는 일. */
export function pendingSteps(db: DatabaseSync): { version: number; describe: string }[] {
  const from = userVersion(db);
  return MIGRATIONS.filter((m) => m.version > from).map((m) => ({
    version: m.version,
    describe: m.describe?.(db) ?? '',
  }));
}
