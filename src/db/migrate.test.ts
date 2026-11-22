import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, ensureCurrent, migrate, pendingSteps, SchemaBehindError, userVersion, type Migration } from './migrate.js';

const LATEST = MIGRATIONS[MIGRATIONS.length - 1]!.version;

const tableNames = (db: DatabaseSync) =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[])
    .map((r) => r.name);

test('MIGRATIONS: versions are 1..N with no gaps or repeats', () => {
  assert.deepEqual(
    MIGRATIONS.map((m) => m.version),
    MIGRATIONS.map((_, i) => i + 1),
  );
});

test('fresh DB: migrates to the latest version and creates the schema', () => {
  const db = new DatabaseSync(':memory:');
  assert.equal(userVersion(db), 0);

  assert.equal(migrate(db), LATEST);
  assert.equal(userVersion(db), LATEST);
  for (const t of ['member', 'attendance', 'newfamily_profile', 'newfamily_session', 'visit_log']) {
    assert.ok(tableNames(db).includes(t), `${t} missing`);
  }
  assert.ok(!tableNames(db).includes('visitor'), 'visitor should be gone');
});

test('re-running applies nothing and keeps data', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  db.exec("INSERT INTO member (name, stage, sok, role) VALUES ('홍길동', '성도', '길동속', '속장')");

  assert.equal(migrate(db), LATEST);
  const row = db.prepare('SELECT COUNT(*) AS n FROM member').get() as { n: number };
  assert.equal(row.n, 1);
});

test('a DB already at the latest version skips the migration body', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA user_version = ${LATEST}`);

  const ran: number[] = [];
  const spied: Migration[] = MIGRATIONS.map((m) => ({ version: m.version, up: () => ran.push(m.version) }));
  migrate(db, spied);
  assert.deepEqual(ran, []);
});

test('a failing migration rolls back and leaves the version untouched', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);

  const broken: Migration[] = [
    {
      version: LATEST + 1,
      up: (d) => {
        d.exec('CREATE TABLE half_done (id INTEGER)');
        d.exec('THIS IS NOT SQL');
      },
    },
  ];
  assert.throws(() => migrate(db, broken));
  assert.equal(userVersion(db), LATEST);
  assert.ok(!tableNames(db).includes('half_done'));
});

test('v3: 예배 축의 `기타` 행은 지우고 다른 행은 남기며, 이후 `기타`를 받지 않는다', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, MIGRATIONS.filter((m) => m.version <= 2));
  db.exec("INSERT INTO member (id, name, stage, sok, role) VALUES (1, '홍길동', '성도', '길동속', '속장')");
  db.exec(`INSERT INTO attendance (member_id, service_date, status, stage_at, sok_at) VALUES
    (1, '2026-09-06', 'before', '성도', '길동속'),
    (1, '2026-09-13', 'etc',    '성도', '길동속'),
    (1, '2026-09-20', 'main',   '성도', '길동속')`);

  migrate(db);

  const rows = db.prepare('SELECT service_date, status FROM attendance ORDER BY service_date').all();
  assert.deepEqual(
    rows.map((r) => ({ ...r })),
    [
      { service_date: '2026-09-06', status: 'before' },
      { service_date: '2026-09-20', status: 'main' },
    ],
  );
  assert.throws(() =>
    db.exec("INSERT INTO attendance (member_id, service_date, status, stage_at, sok_at) VALUES (1, '2026-09-27', 'etc', '성도', '길동속')"),
  );
});

// ---------------------------------------------------------------------------
// 구버전 백업 지원: v1 표에 행이 있으면 마이그레이션이 행을 잃지 않고 새 스키마로 옮긴다.
// ---------------------------------------------------------------------------
test('v1→v3: 구버전 명단·출석·방문자가 옮겨지고, 기타 출석만 마지막 단계에서 사라진다', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, MIGRATIONS.filter((m) => m.version === 1));
  db.exec("INSERT INTO member (id, name, birth_year, sok, role, active) VALUES (1, '홍길동', 1990, '길동속', '속장', 1)");
  db.exec("INSERT INTO member (id, name, birth_year, sok, role, active) VALUES (2, '김철수', 1995, '길동속', '속원', 1)");
  db.exec(`INSERT INTO attendance (member_id, service_date, status) VALUES
    (1, '2026-08-16', 'before'),
    (2, '2026-08-16', 'etc'),
    (1, '2026-08-23', 'main')`);
  db.exec("INSERT INTO visitor (name, visit_date) VALUES ('방문자', '2026-08-16')");
  db.exec("INSERT INTO visitor (name, phone, gender, birth_year, inviter, route, visit_date) VALUES ('박신자', '010-1111', '여', 2001, '홍길동', '지인소개', '2026-08-16')");
  db.exec("INSERT INTO visitor (name, phone, birth_year, inviter, route, visit_date) VALUES ('박신자', '010-1111', 2001, '김철수', '온라인', '2026-08-23')");
  db.exec("INSERT INTO visitor (name, phone, visit_date, promoted_member_id) VALUES ('김철수', '010-2222', '2026-08-02', 2)");

  const steps = pendingSteps(db);
  assert.deepEqual(steps.map((s) => s.version), [2, 3]);
  assert.match(steps[0]!.describe, /명단 2명·출석 3건/);
  assert.match(steps[0]!.describe, /방문자 4건은 방문 줄/);
  assert.match(steps[0]!.describe, /새 새가족 1명/);
  assert.match(steps[0]!.describe, /이미 있는 1명은 등록정보만 붙인다/);
  assert.match(steps[1]!.describe, /기타.*1건/);

  assert.equal(migrate(db), LATEST);

  assert.deepEqual(
    db.prepare('SELECT name, birth_year, stage, sok, role FROM member ORDER BY id').all().map((r) => ({ ...r })),
    [
      { name: '홍길동', birth_year: 1990, stage: '성도', sok: '길동속', role: '속장' },
      { name: '김철수', birth_year: 1995, stage: '성도', sok: '길동속', role: '속원' },
      { name: '박신자', birth_year: 2001, stage: '새가족', sok: null, role: null },
    ],
  );
  // 승격된 방문자(k-3)는 명단을 새로 만들지 않고 그 사람의 등록정보만 갖는다.
  assert.deepEqual(
    db.prepare('SELECT member_id, phone, gender, inviter, route, (SELECT birth_year FROM member WHERE id = newfamily_profile.member_id) AS birth_year FROM newfamily_profile ORDER BY member_id').all().map((r) => ({ ...r })),
    [
      { member_id: 2, phone: '010-2222', gender: null, birth_year: 1995, inviter: null, route: null },
      { member_id: 3, phone: '010-1111', gender: '여', birth_year: 2001, inviter: '김철수', route: '온라인' },
    ],
  );
  assert.deepEqual(
    db.prepare('SELECT service_date, status, stage_at, sok_at FROM attendance ORDER BY service_date').all().map((r) => ({ ...r })),
    [
      { service_date: '2026-08-16', status: 'before', stage_at: '성도', sok_at: '길동속' },
      { service_date: '2026-08-23', status: 'main', stage_at: '성도', sok_at: '길동속' },
    ],
  );
  assert.deepEqual(
    db.prepare('SELECT visit_date, name FROM visit_log ORDER BY visit_date, name').all().map((r) => ({ ...r })),
    [
      { visit_date: '2026-08-02', name: '김철수' },
      { visit_date: '2026-08-16', name: '박신자' },
      { visit_date: '2026-08-16', name: '방문자' },
      { visit_date: '2026-08-23', name: '박신자' },
    ],
  );
});

test('v1→v3: 같은 이름의 다른 사람은 생년으로 분리되고, 같은 연락처는 이름이 달라져도 한 사람으로 묶는다', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, MIGRATIONS.filter((m) => m.version === 1));
  db.exec("INSERT INTO member (id, name, birth_year, sok, role, active) VALUES (1, '김기영', 1990, '기영속', '속장', 1)");
  db.exec("INSERT INTO visitor (name, phone, birth_year, route, visit_date) VALUES ('김기영', '010-1111', 1990, '전도', '2026-08-16')");
  db.exec("INSERT INTO visitor (name, phone, birth_year, route, visit_date) VALUES ('김기영', '010-2222', 1995, '온라인', '2026-08-23')");
  db.exec("INSERT INTO visitor (name, phone, visit_date) VALUES ('이순자', '010-3333', '2026-08-16')");
  db.exec("INSERT INTO visitor (name, phone, inviter, visit_date) VALUES ('순자', '010-3333', '김기영', '2026-08-23')");

  assert.equal(migrate(db), LATEST);

  // 명단 김기영(1990)과 같은 이름의 1995년 방문자는 다른 사람이라 새가족으로 따로 선다.
  // 같은 연락처의 이순자·순자 행은 한 사람으로 묶이고 최신 방문 행의 이름이 남는다.
  assert.deepEqual(
    db.prepare('SELECT name, birth_year, stage FROM member ORDER BY id').all().map((r) => ({ ...r })),
    [
      { name: '김기영', birth_year: 1990, stage: '성도' },
      { name: '순자', birth_year: null, stage: '새가족' },
      { name: '김기영', birth_year: 1995, stage: '새가족' },
    ],
  );
  assert.deepEqual(
    db.prepare('SELECT member_id, phone, route, inviter FROM newfamily_profile ORDER BY member_id').all().map((r) => ({ ...r })),
    [
      { member_id: 1, phone: '010-1111', route: '전도', inviter: null },
      { member_id: 2, phone: '010-3333', route: null, inviter: '김기영' },
      { member_id: 3, phone: '010-2222', route: '온라인', inviter: null },
    ],
  );
});

test('pendingSteps: 지우는 기타 출석과 빠지는 승격 시점을 날짜·이름까지 보여 준다', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, MIGRATIONS.filter((m) => m.version === 1));
  db.exec("INSERT INTO member (id, name, birth_year, sok, role) VALUES (1, '홍길동', 1990, '길동속', '속장')");
  db.exec("INSERT INTO attendance (member_id, service_date, status) VALUES (1, '2026-08-16', 'etc')");
  db.exec("INSERT INTO visitor (name, phone, visit_date, promoted_member_id) VALUES ('박신자', '010-1', '2026-08-02', 1)");

  const steps = pendingSteps(db);
  assert.match(steps[0]!.describe, /승격 추정 1명: 2026-08-02 박신자/);
  assert.match(steps[1]!.describe, /기타로 찍힌 출석 1건을 지운다\(2026-08-16 홍길동\)/);
});

// ---------------------------------------------------------------------------
// 자동 마이그레이션은 빈 DB에서만 한다. 데이터가 든 DB는 명시적으로만 올린다(--migrate).
// ---------------------------------------------------------------------------
test('ensureCurrent: 빈 DB는 최신 스키마로 바로 만든다', () => {
  const db = new DatabaseSync(':memory:');

  ensureCurrent(db);
  assert.equal(userVersion(db), LATEST);
});

test('ensureCurrent: 버전이 낮은 DB는 올리지 않고 멈춘다', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, MIGRATIONS.filter((m) => m.version <= 2));
  db.exec("INSERT INTO member (name, stage, sok, role) VALUES ('홍길동', '성도', '길동속', '속장')");

  assert.throws(() => ensureCurrent(db), SchemaBehindError);
  assert.equal(userVersion(db), 2, '아무것도 바꾸지 않아야 한다');
});

test('ensureCurrent: 최신 DB는 그대로 연다', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);

  assert.doesNotThrow(() => ensureCurrent(db));
});

test('pendingSteps: 올라갈 단계마다 하는 일을 적고, v3은 지울 기타 행 수를 센다', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, MIGRATIONS.filter((m) => m.version <= 2));
  db.exec("INSERT INTO member (id, name, stage, sok, role) VALUES (1, '홍길동', '성도', '길동속', '속장')");
  db.exec(`INSERT INTO attendance (member_id, service_date, status, stage_at, sok_at) VALUES
    (1, '2026-09-06', 'etc', '성도', '길동속'),
    (1, '2026-09-13', 'etc', '성도', '길동속'),
    (1, '2026-09-20', 'before', '성도', '길동속')`);

  const steps = pendingSteps(db);
  assert.deepEqual(steps.map((s) => s.version), [3]);
  assert.match(steps[0]!.describe, /기타.*2건/);
});
