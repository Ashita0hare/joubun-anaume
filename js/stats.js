// 集計（IndexedDB の stats）の読み書き。設計書 5.2。
//   - 苦手条文のための条ごとの集計（weak.js の applyArticleAnswer）を、解答のたびに更新して保存する。
//     解答の記録（attempts）を毎回すべて読んで数えると、記録が増えたときに遅くなるため
//     （PC の Chrome で 3 万 6500 件を読むのに約 0.6〜0.9 秒。スマホはその数倍）
//   - 集計は解答の記録から作り直せるので、書き出しファイルには入れない（読み込んだあとに作り直す）
//   - 行の形：条の集計 { key: "特許法|48_3", type: "article", …weak.js の項目 }
//             カテゴリ別の正答率 { key: "cat|特許法|period", type: "category", law, cat, …category.js の数 }（設計書 9.1 の 2）
//             目印 { key: "meta", version: STATS_VERSION, lastAttemptId: 最後に反映した解答の番号 }
//   - 起動時に、目印と解答の記録の最後の番号を比べ、違えば作り直す（DB の版を上げた直後・数え方を変えたとき など）

import * as db from "./db.js";
import { buildCategoryStats, categoryRowKey } from "./category.js";
import { buildArticleStats } from "./weak.js";

/** 集計の数え方の版。数え方や項目を変えたら上げる（次の起動時に、解答の記録から作り直す）。 */
export const STATS_VERSION = 2;            // 2：カテゴリ別の正答率を足した

/** 目印の行。 */
export const statsMeta = (lastAttemptId) => ({ key: "meta", version: STATS_VERSION, lastAttemptId: lastAttemptId ?? null });

/** 解答の記録から、集計の保存場所の中身（行の配列）を作る。 */
export function statsRows(attempts) {
  const articles = [...buildArticleStats(attempts).values()].map((s) => ({ ...s, type: "article" }));
  const categories = [...buildCategoryStats(attempts)].flatMap(([law, table]) => Object.entries(table)
    .map(([cat, counts]) => ({ key: categoryRowKey(law, cat), type: "category", law, cat, ...counts })));
  const last = attempts.reduce((m, a) => (typeof a.id === "number" && (m === null || a.id > m) ? a.id : m), null);
  return [...articles, ...categories, statsMeta(last)];
}

/** 集計が解答の記録と合っているか（合っていなければ作り直す）。 */
export function statsUpToDate(meta, lastAttemptId) {
  if (!meta) return lastAttemptId == null;                        // まだ解答がなければ、集計も空でよい
  return meta.version === STATS_VERSION && (meta.lastAttemptId ?? null) === (lastAttemptId ?? null);
}

/**
 * アプリの起動時に呼ぶ。集計が解答の記録と合っていなければ、解答の記録から作り直す。
 * onRebuild は作り直しを始めるときに呼ぶ（画面に「集計しています」と出すため）。戻り値は作り直したか。
 */
export async function ensureStats(onRebuild = () => {}) {
  const [meta, lastAttemptId] = await Promise.all([db.get("stats", "meta"), db.lastKey("attempts")]);
  if (statsUpToDate(meta, lastAttemptId)) return false;
  onRebuild();
  await db.replaceStores({ stats: statsRows(await db.getAll("attempts")) });
  return true;
}

/** 条ごとの集計（"法令名|条番号" → 集計）。 */
export async function loadArticleStats() {
  const rows = await db.getAll("stats");
  return new Map(rows.filter((r) => r.type === "article").map((r) => [r.key, r]));
}

/** カテゴリ別の数（Map：法令名 → { カテゴリ → 数 }）。 */
export async function loadCategoryStats() {
  const byLaw = new Map();
  for (const r of await db.getAll("stats")) {
    if (r.type !== "category") continue;
    const { key, type, law, cat, ...counts } = r;
    byLaw.set(law, { ...(byLaw.get(law) ?? {}), [cat]: counts });
  }
  return byLaw;
}