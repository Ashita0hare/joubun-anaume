// 学習記録の書き出し・読み込み（バックアップ）。ファイルの作り方と中身の検査は画面に依存しないので node でテストできる。
//
// 書き出すファイル（JSON）
//   { "type": "joubun-anaume-backup", "version": 1, "exportedAt": "2026-12-06T10:00:00+09:00",
//     "law": { "title": "特許法", "revisionId": "…" },
//     "counts": { "attempts": 120, "cards": 80, "settings": 1, "sessions": 1 },
//     "stores": { "settings": [...], "sessions": [...], "attempts": [...], "cards": [...] } }
//   - stores の中身は IndexedDB の 4 つの保存場所をそのまま写したもの
//   - 形を変えるときは version を上げ、古い版のファイルも読めるようにする

export const BACKUP_TYPE = "joubun-anaume-backup";
export const BACKUP_VERSION = 1;
export const STORE_NAMES = ["settings", "sessions", "attempts", "cards"];
// 各保存場所で、1 件ごとに必ずある項目（読み込むときの検査に使う）
const REQUIRED = { settings: ["key"], sessions: ["key"], attempts: ["holeId", "answeredAt"], cards: ["holeId", "stage", "due"] };
export const STORE_LABELS = { attempts: "解答の記録", cards: "復習の状態（穴）", settings: "設定", sessions: "出題中のセッション" };

/** 書き出すデータを作る。 */
export function buildBackup(stores, law, exportedAt) {
  const copy = Object.fromEntries(STORE_NAMES.map((name) => [name, stores[name] ?? []]));
  return {
    type: BACKUP_TYPE,
    version: BACKUP_VERSION,
    exportedAt,
    law: { title: law.title, revisionId: law.revisionId },
    counts: Object.fromEntries(STORE_NAMES.map((name) => [name, copy[name].length])),
    stores: copy,
  };
}

/** ファイル名（例：joubun-anaume-backup-20261206-1005.json）。 */
export function backupFileName(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `joubun-anaume-backup-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
    + `-${pad(date.getHours())}${pad(date.getMinutes())}.json`;
}

/**
 * 読み込むファイルの中身を確かめる。
 * 戻り値 { ok: true, backup, summary } か { ok: false, errors: [...] }。
 */
export function validateBackup(text) {
  let backup;
  try {
    backup = JSON.parse(text);
  } catch {
    return { ok: false, errors: ["JSON として読めません。このアプリで書き出したファイルを選んでください。"] };
  }
  const errors = [];
  if (backup?.type !== BACKUP_TYPE) errors.push("このアプリの学習記録のファイルではありません。");
  else if (!Number.isInteger(backup.version) || backup.version > BACKUP_VERSION) {
    errors.push(`ファイルの形の版（${backup.version}）に、このアプリは対応していません。アプリを新しい版にしてください。`);
  }
  if (errors.length) return { ok: false, errors };
  for (const name of STORE_NAMES) {
    const rows = backup.stores?.[name];
    if (!Array.isArray(rows)) {
      errors.push(`「${STORE_LABELS[name]}」がありません。`);
      continue;
    }
    const broken = rows.findIndex((r) => !r || REQUIRED[name].some((k) => r[k] === undefined || r[k] === null));
    if (broken >= 0) errors.push(`「${STORE_LABELS[name]}」の ${broken + 1} 件目が壊れています（${REQUIRED[name].join("・")} がない）。`);
  }
  if (errors.length) return { ok: false, errors };
  const summary = {
    exportedAt: backup.exportedAt ?? "不明",
    law: backup.law?.title ?? "不明",
    revisionId: backup.law?.revisionId ?? "不明",
    counts: Object.fromEntries(STORE_NAMES.map((name) => [name, backup.stores[name].length])),
  };
  return { ok: true, backup, summary };
}
