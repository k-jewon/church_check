import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeDb, getDb, useDb } from './index.js';
import { SCHEMA_SQL } from './schema.js';
import { MIGRATIONS, ensureCurrent, migrate } from './migrate.js';
import { applyBackup, inspectBackup, upgradeBackup, upgradeSteps } from './restore.js';

function cleanup(dir: string): void {
  // Windows가 닫힌 DB 파일을 잠시 잠글 수 있어서 몇 번 다시 시도한다.
  for (let i = 0; i < 10; i++) {
    try {
      cleanup(dir);
      return;
    } catch {
      /* 다시 시도 */
    }
  }
}

function snapshotOf(members: number, dir: string): string {
  const src = join(dir, 'src.db');
  const snap = join(dir, 'snap.db');
  const db = new DatabaseSync(src);
  ensureCurrent(db);
  for (let i = 0; i < members; i++) {
    db.prepare("INSERT INTO member (name, stage, sok, role) VALUES (?, '성도', '1속', '속원')").run(`명단${i + 1}`);
  }
  db.exec(`VACUUM INTO '${snap}'`);
  db.close();
  return snap;
}

function memberCount(db: DatabaseSync): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM member').get() as { n: number }).n;
}

test('inspectBackup: 계산된 스냅샷의 스키마와 건수를 통과시킨다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'church-restore-'));
  try {
    assert.deepEqual(inspectBackup(snapshotOf(2, dir)), { version: 3, members: 2, attendance: 0, visits: 0 });
  } finally {
    cleanup(dir);
  }
});

test('inspectBackup: DB가 아닌 파일과 지금보다 새 스키마 백업은 거부하고 구버전 백업은 통과시킨다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'church-restore-'));
  try {
    const junk = join(dir, 'junk.db');
    writeFileSync(junk, 'not a database');
    assert.throws(() => inspectBackup(junk), /SQLite DB 파일/);

    const snap = snapshotOf(2, dir);
    const db = new DatabaseSync(snap);
    db.exec('PRAGMA user_version = 4');
    db.close();
    assert.throws(() => inspectBackup(snap), /v4/);

    // 마이그레이션 러너 이전의 구_old 빌드(v1 표, user_version 0)도 백업으로 받아들인다.
    const old = join(dir, 'old.db');
    const odb = new DatabaseSync(old);
    odb.exec(SCHEMA_SQL);
    odb.prepare("INSERT INTO member (name, sok, role) VALUES ('구버전', '1속', '속원')").run();
    odb.close();
    assert.equal(inspectBackup(old).version, 0);

    upgradeBackup(old);
    assert.deepEqual(inspectBackup(old), { version: 3, members: 1, attendance: 0, visits: 0 });
    assert.deepEqual(upgradeSteps(old), []);
  } finally {
    cleanup(dir);
  }
});

test('upgradeBackup: 구버전 백업 파일을 지금 스키마까지 올리고 데이터를 옮긴다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'church-restore-'));
  try {
    const old = join(dir, 'old.db');
    const db = new DatabaseSync(old);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 2));
    db.prepare("INSERT INTO member (id, name, stage, sok, role) VALUES (1, '홍길동', '성도', '길동속', '속장')").run();
    db.prepare("INSERT INTO attendance (member_id, service_date, status, stage_at, sok_at) VALUES (1, '2026-08-23', 'etc', '성도', '길동속')").run();
    db.close();

    assert.deepEqual(upgradeSteps(old).map((s) => s.version), [3]);
    upgradeBackup(old);
    assert.deepEqual(inspectBackup(old), { version: 3, members: 1, attendance: 0, visits: 0 });

    // 화면 복원의 실제 순서(inspect → upgrade → apply)가 구버전 백업으로 스왑까지 이어진다.
    const target = join(dir, 'church.db');
    useDb(new DatabaseSync(target));
    ensureCurrent(getDb());
    getDb().prepare("INSERT INTO member (name, stage, sok, role) VALUES ('현재 성도', '성도', '1속', '속원')").run();
    const summary = applyBackup(old, target, join(dir, 'backup'));
    assert.equal(summary.members, 1);
    assert.equal(memberCount(getDb()), 1);
  } finally {
    closeDb();
    cleanup(dir);
  }
});

test('applyBackup: 직전 상태를 백업에 남기고 DB를 백업 파일로 덮어쓴다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'church-restore-'));
  try {
    const target = join(dir, 'church.db');
    const db = new DatabaseSync(target);
    useDb(db);
    ensureCurrent(db);
    for (let i = 0; i < 5; i++) {
      db.prepare("INSERT INTO member (name, stage, sok, role) VALUES (?, '성도', '1속', '속원')").run(`현재${i + 1}`);
    }

    const summary = applyBackup(snapshotOf(2, dir), target, join(dir, 'backup'));
    assert.deepEqual(summary, { version: 3, members: 2, attendance: 0, visits: 0 });
    assert.equal(memberCount(getDb()), 2);

    const folder = readdirSync(join(dir, 'backup')).find((f) => f.endsWith('-before-restore'));
    assert.ok(folder);
    const before = join(dir, 'backup', folder, 'data', 'church.db');
    assert.ok(existsSync(before));
    const bd = new DatabaseSync(before);
    const kept = memberCount(bd);
    bd.close();
    assert.equal(kept, 5);
  } finally {
    closeDb();
    cleanup(dir);
  }
});
