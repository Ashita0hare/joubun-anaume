// 学習記録の書き出し・読み込み（バックアップ）。ファイルの作り方と中身の検査は画面に依存しないので node でテストできる。
//
// 書き出すファイル（JSON）
//   { "type": "joubun-anaume-backup", "version": 1, "exportedAt": "2026-12-06T10:00:00+09:00",
//     "law": { "title": "特許法", "revisionId": "…" },      ← 最初の法令（法令が 1 つだったころの形。古い版のアプリも読めるように残す）
//     "laws": [ { "title": "特許法", "revisionId": "…" }, { "title": "実用新案法", "revisionId": "…" } ],   ← 全法令（情報として足す）
//     "counts": { "attempts": 120, "cards": 80, "settings": 1, "sessions": 1 },
//     "stores": { "settings": [...], "sessions": [...], "attempts": [...], "cards": [...] } }
//   - stores の中身は IndexedDB の 4 つの保存場所をそのまま写したもの
//   - 形を変えるときは version を上げ、古い版のファイルも読めるようにする

import { daysBetween } from "./srs.js";

export const BACKUP_TYPE = "joubun-anaume-backup";
export const BACKUP_VERSION = 1;
export const STORE_NAMES = ["settings", "sessions", "attempts", "cards"];
// 各保存場所で、1 件ごとに必ずある項目（読み込むときの検査に使う）
const REQUIRED = { settings: ["key"], sessions: ["key"], attempts: ["holeId", "answeredAt"], cards: ["holeId", "stage", "due"] };
export const STORE_LABELS = { attempts: "解答の記録", cards: "復習の状態（穴）", settings: "設定", sessions: "出題中のセッション" };

/**
 * 書き出すデータを作る。laws は条文データの law（法令名・改正ID）の配列（1 つなら配列でなくてもよい）。
 * 形は version 1 のまま、法令の一覧 laws を情報として足す（設計書 8.1 の 6）。
 */
export function buildBackup(stores, laws, exportedAt) {
  const copy = Object.fromEntries(STORE_NAMES.map((name) => [name, stores[name] ?? []]));
  const list = (Array.isArray(laws) ? laws : [laws]).map((law) => ({ title: law.title, revisionId: law.revisionId }));
  return {
    type: BACKUP_TYPE,
    version: BACKUP_VERSION,
    exportedAt,
    law: list[0],
    laws: list,
    counts: Object.fromEntries(STORE_NAMES.map((name) => [name, copy[name].length])),
    stores: copy,
  };
}

/** ファイル名（例：joubun-anaume-backup-20261206-1005.json）。 */
export function backupFileName(date = new Date(), ext = "json") {
  const pad = (n) => String(n).padStart(2, "0");
  return `joubun-anaume-backup-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
    + `-${pad(date.getHours())}${pad(date.getMinutes())}.${ext}`;
}

/** 読み込むときに選べるファイル（共有で .txt として保存したものも読める）。 */
export const BACKUP_ACCEPT = ".json,.txt,application/json,text/plain";

/**
 * スマホの共有メニュー（Google ドライブなど）に渡すファイル。共有を使わないときは null（ダウンロードにする）。設計書 6.3。
 *   - スマホ（nav.userAgentData.mobile。ない場合は UA に Android・iPhone・iPad）だけ。PC はダウンロードのほうが扱いやすいため
 *   - Chrome は共有できるファイルの種類が決まっていて、.json は入っていない（.txt は入っている）。
 *     しかも Chrome の canShare は種類を確かめない（.exe でも true を返し、実際の共有で断られる）。
 *     そこで、canShare が種類を確かめるブラウザでだけ .json を試し、それ以外は中身は同じまま .txt（text/plain）にする
 *   name は .json のファイル名。nav は navigator（テストでは偽物を渡す）
 */
export function shareableFile(json, name, nav) {
  const mobile = nav.userAgentData?.mobile ?? /Android|iPhone|iPad|iPod/i.test(nav.userAgent ?? "");
  if (!mobile || typeof nav.share !== "function" || typeof nav.canShare !== "function") return null;
  const can = (file) => {
    try {
      return nav.canShare({ files: [file] });
    } catch {
      return false;
    }
  };
  const checksType = !can(new File([""], "check.unknown-type", { type: "application/x-unknown-type" }));
  const asJson = new File([json], name, { type: "application/json" });
  const asText = new File([json], name.replace(/\.json$/, ".txt"), { type: "text/plain" });
  return (checksType ? [asJson, asText] : [asText]).find(can) ?? null;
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
  // 法令の一覧（laws）のない、法令が 1 つだったころのファイルは law だけ
  const laws = Array.isArray(backup.laws) ? backup.laws : backup.law ? [backup.law] : [];
  const summary = {
    exportedAt: backup.exportedAt ?? "不明",
    law: laws.map((x) => x.title).join("・") || "不明",
    revisionId: backup.law?.revisionId ?? "不明",
    laws,
    counts: Object.fromEntries(STORE_NAMES.map((name) => [name, backup.stores[name].length])),
  };
  return { ok: true, backup, summary };
}

// ---------------------------------------------------------------- 最終バックアップ（設計書 6.5）
// 「書き出す」を押した日時を設定 lastBackupAt に入れる（書き出すファイルの settings にも入る）。
// 実際にファイルを保存できたかは、ブラウザからは分からないので、押した時点で記録する。

/** 書き出しを促すまでの日数。「消されにくい保存」が許可されていないときは短くする。 */
export const BACKUP_DUE_DAYS = { persisted: 7, notPersisted: 3 };

/** 設定（settings）の最終バックアップの日時を at にする。 */
export function withBackupTime(stores, at) {
  const settings = (stores.settings ?? []).filter((s) => s.key !== "lastBackupAt");
  return { ...stores, settings: [...settings, { key: "lastBackupAt", value: at }] };
}

/** 読み込むときの中身。最終バックアップの日時がない古いファイルでは、そのファイルを書き出した日時を入れる。 */
export function storesToRestore(backup) {
  const has = backup.stores.settings.some((s) => s.key === "lastBackupAt");
  return has || !backup.exportedAt ? backup.stores : withBackupTime(backup.stores, backup.exportedAt);
}

/**
 * 最終バックアップの状態。日付は日時の先頭 10 文字（端末の日付）で比べる。
 *   lastBackupAt：最後に「書き出す」を押した日時（なければ null）
 *   firstAnsweredAt：いちばん古い解答の日時（なければ null）
 *   records：解答の記録と復習の状態の件数の合計（0 なら促さない）
 *   persisted：消されにくい保存が true（許可済み）／false（許可されていない）／null（このブラウザでは申請できない）
 *   today："YYYY-MM-DD"
 * 戻り値 { days：最終バックアップから何日か（なければ null）, never, due：促すか, strong：強めに促すか, limit：促すまでの日数 }
 *   - 許可済みなら 7 日を過ぎたら促す。まだ一度も書き出していなければ、学習を始めてから 7 日を過ぎたら促す
 *   - 許可されていなければ 3 日を過ぎたら促す。まだ一度も書き出していなければ、すぐに促す
 */
export function backupStatus({ lastBackupAt, firstAnsweredAt, records, persisted, today }) {
  const strong = persisted !== true;
  const limit = strong ? BACKUP_DUE_DAYS.notPersisted : BACKUP_DUE_DAYS.persisted;
  const never = !lastBackupAt;
  const days = never ? null : daysBetween(String(lastBackupAt).slice(0, 10), today);
  let due = false;
  if (records > 0) {
    if (!never) due = days > limit;
    else if (strong) due = true;
    else due = !firstAnsweredAt || daysBetween(String(firstAnsweredAt).slice(0, 10), today) > limit;
  }
  return { days, never, due, strong, limit };
}
