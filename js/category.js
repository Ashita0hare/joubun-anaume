// カテゴリ別の正答率（設計書 9.1 の 2）。画面に依存しないので node でテストできる。
//   - カテゴリは語句穴 10 種類（解答の記録の cat）とブロック穴 3 種類（kind）
//   - 正答率は選択式・入力式・並べ替えで求め、自己採点は ○△× の件数を別に数える（週次レポートと同じ）
//   - 法令ごとに数え、合計は法令ごとの数を足して出す（設定・データ画面の「法令ごとの内訳」に使う）
//   - 学習管理アプリ用の JSON（weekly.js の buildWeekly）には入れない（version 1 のまま）

import { BLOCK_KIND_NAMES, HOLE_CAT_NAMES } from "./data.js";
import { BLOCK_KINDS, WORD_CATS } from "./quiz.js";

/** カテゴリの並び（語句穴 → ブロック穴）。 */
export const CATEGORY_KEYS = [...WORD_CATS, ...BLOCK_KINDS];

/** カテゴリの表示名（ブロック穴は「ブロック穴（ただし書）」）。 */
export const categoryName = (key) => (BLOCK_KINDS.includes(key) ? `ブロック穴（${BLOCK_KIND_NAMES[key]}）` : HOLE_CAT_NAMES[key] ?? key);

/** 解答のカテゴリ（ブロック穴は kind、語句穴は cat）。わからなければ null。 */
export function categoryOf(attempt) {
  const key = attempt.kind || attempt.cat;
  return CATEGORY_KEYS.includes(key) ? key : null;
}

/** まだ解答のないカテゴリの数。answered・correct は自動採点、o・d・x は自己採点。 */
export const emptyCounts = () => ({ answered: 0, correct: 0, o: 0, d: 0, x: 0 });

/** 1 回の解答を数に足す（新しいオブジェクトを返す）。 */
export function addAnswer(counts, attempt) {
  const c = { ...emptyCounts(), ...(counts ?? {}) };
  if (attempt.mode === "self") {
    if (["o", "d", "x"].includes(attempt.self)) c[attempt.self] += 1;
  } else if (typeof attempt.correct === "boolean") {
    c.answered += 1;
    if (attempt.correct) c.correct += 1;
  }
  return c;
}

/** 集計の行のキー（例："cat|特許法|period"）。条の集計（"特許法|48_3"）と重ならない形。 */
export const categoryRowKey = (law, cat) => `cat|${law}|${cat}`;

/**
 * 解答の記録から、法令ごと・カテゴリごとの数を作る。
 * 戻り値 Map：法令名 → { カテゴリ → 数 }（カテゴリのわからない解答・法令名のない解答は数えない）。
 */
export function buildCategoryStats(attempts) {
  const byLaw = new Map();
  for (const a of attempts) {
    const cat = categoryOf(a);
    if (!cat || a.law == null) continue;
    const table = byLaw.get(a.law) ?? {};
    table[cat] = addAnswer(table[cat], a);
    byLaw.set(a.law, table);
  }
  return byLaw;
}

/** 法令ごとの数を足した合計（{ カテゴリ → 数 }）。tables は { カテゴリ → 数 } の並び。 */
export function sumTables(tables) {
  const total = {};
  for (const table of tables) {
    for (const [cat, c] of Object.entries(table)) {
      const t = total[cat] ?? emptyCounts();
      total[cat] = Object.fromEntries(Object.keys(t).map((k) => [k, t[k] + (c[k] ?? 0)]));
    }
  }
  return total;
}

/** 解答のあるカテゴリの行（決まった並び）：[{ key, name, ...数 }]。 */
export function categoryRows(table) {
  return CATEGORY_KEYS.filter((k) => table[k] && table[k].answered + table[k].o + table[k].d + table[k].x > 0)
    .map((k) => ({ key: k, name: categoryName(k), ...table[k] }));
}

/** 正答率（「75%」。自動採点の解答がなければ「—」）。 */
export const ratePercent = (c) => (c.answered ? `${Math.round((c.correct / c.answered) * 100)}%` : "—");

/** テキストの週次レポートに入れる行（解答がなければ空の配列）。 */
export function categoryTextLines(table) {
  const rows = categoryRows(table);
  if (!rows.length) return [];
  return [
    "カテゴリ別の正答率（自己採点は○△×の件数）",
    ...rows.map((r) => {
      const parts = [];
      if (r.answered) parts.push(`${r.answered}問中 ${r.correct}問正解（${ratePercent(r)}）`);
      if (r.o + r.d + r.x) parts.push(`自己採点 ○${r.o}　△${r.d}　×${r.x}`);
      return `・${r.name}：${parts.join("　")}`;
    }),
  ];
}
