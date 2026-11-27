import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { DB_PATH, closeDb, getDb, openDbFile, useDb } from './index.js';
import { LATEST_VERSION, migrate, pendingSteps, userVersion } from './migrate.js';

export type BackupSummary = { version: number; members: number; attendance: number; visits: number };

function tableCount(db: DatabaseSync, candidates: string[]): number {
  const names = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name));
  const table = candidates.find((t) => names.has(t));
  if (!table) return 0;
  return (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
}

/** 올린 백업 파일을 검증한다: SQLite 파일·스키마 버전(현재 이하)·무결성·데이터 건수. */
export function inspectBackup(file: string): BackupSummary {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file);
    // node:sqlite는 첫 조회 때 헤더를 읽으므로 '열리는 파일'과 'DB 아닌 파일'이 여기서 갈린다.
    const names = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name));
    // 우리 표가 없는 SQLite 파일(다른 프로그램의 DB)은 빈 백업처럼 스왑되어 운영 데이터를 지운다.
    if (!names.has('member') && !names.has('visit_log') && !names.has('visitor')) {
      throw new Error('church_check의 표가 없는 SQLite 파일입니다. 관리자 → 전체 백업 다운로드에서 받은 .db 파일을 올리세요.');
    }
    const v = userVersion(db);
    if (v > LATEST_VERSION) {
      throw new Error(`백업의 스키마가 v${v}입니다. 지금 실행파일은 v${LATEST_VERSION}까지 다룹니다. 이 백업은 더 새로운 실행파일로 복원해야 합니다.`);
    }
    if ((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check !== 'ok') {
      throw new Error('백업 파일의 무결성 점검이 실패했습니다. 다른 백업을 시도하거나 백업.bat/복구.bat로 되돌리세요.');
    }
    // 구버전에는 방문 기록 표 이름이 다르다(v1은 visitor, v2부터 visit_log).
    return { version: v, members: tableCount(db, ['member']), attendance: tableCount(db, ['attendance']), visits: tableCount(db, ['visit_log', 'visitor']) };
  } catch (err) {
    if (err instanceof Error && err.message.includes('file is not a database')) {
      throw new Error('SQLite DB 파일로 열리지 않습니다. 관리자 → 전체 백업 다운로드에서 받은 .db 파일을 올리세요.');
    }
    throw err;
  } finally {
    db?.close();
  }
}

/** 백업 파일을 지금 스키마까지 올리는 단계들의 설명(이미 최신이면 빈 목록). */
export function upgradeSteps(file: string): { version: number; describe: string }[] {
  const db = new DatabaseSync(file);
  try {
    return pendingSteps(db);
  } finally {
    db.close();
  }
}

/** 올린 파일 자체를 먼저 업그레이드한다. 여기서 실패하면 운영 DB는 전혀 건드리지 않는다. */
export function upgradeBackup(file: string): void {
  const db = new DatabaseSync(file);
  try {
    migrate(db);
  } finally {
    db.close();
  }
}

function localStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** 지금 DB를 backup\<시각>-before-restore\ 에 먼저 남기고, 백업 파일로 DB를 덮어쓴다. 서버 안에서 켜진 채로 작동한다. */
export function applyBackup(file: string, dbPath = DB_PATH, backupRoot = resolve(process.cwd(), 'backup')): BackupSummary {
  const summary = inspectBackup(file);
  if (summary.version !== LATEST_VERSION) {
    throw new Error(`백업의 스키마가 v${summary.version}입니다. 운영 DB에 넣기 전에 upgradeBackup으로 지금 버전(v${LATEST_VERSION})까지 올려야 합니다.`);
  }
  // 같은 초 안에 두 번 복원하면 이름이 겹친다(VACUUM INTO는 기존 파일에 실패한다) — 번호를 붙인다.
  const stamp = localStamp();
  let folder = resolve(backupRoot, `${stamp}-before-restore`);
  for (let n = 2; existsSync(folder); n++) folder = resolve(backupRoot, `${stamp}-${n}-before-restore`);
  const snapshot = resolve(folder, 'data', 'church.db');
  mkdirSync(dirname(snapshot), { recursive: true });
  getDb().exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);

  closeDb();
  try {
    // 백업에는 -wal/-shm이 없으므로 남은 로그 파일이 새 DB에 덧씌워지지 않도록 지운다(복구.bat와 같은 순서).
    for (const side of [`${dbPath}-wal`, `${dbPath}-shm`]) {
      if (existsSync(side)) unlinkSync(side);
    }
    copyFileSync(file, dbPath);
  } catch (err) {
    // 원본 파일은 아직 그대로이므로 다시 열어 서버를 계속 켜 둔다.
    useDb(openDbFile(dbPath));
    throw err;
  }
  useDb(openDbFile(dbPath));
  return summary;
}
