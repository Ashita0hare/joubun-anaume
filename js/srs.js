// ⑤ 復習のしくみ（間隔反復。Leitner 方式）。画面に依存しないので node でテストできる。
//   - 穴ごとに「段階」と「次の復習日」を持つ（IndexedDB の cards。1 件 = 1 つの穴）
//   - 段階ごとの間隔：段階1 = 1日、2 = 3日、3 = 7日、4 = 14日、5 = 30日
//   - ○：段階を 1 つ進める（最大 5）／△：段階を据え置き、同じ間隔でもう一度／×：段階 1（1 日後）に戻す
//     選択式・入力式・並べ替えは、正解を○、不正解を×とする
//   - 出題：期限の来た穴を先に（期限の古い順）。同じ語（group）の穴が重なったら 1 つだけ出し、残りは翌日に回す。
//     残りの枠は、まだ解いたことのない穴を「カテゴリ → 語 → 穴」で選ぶ。
//     「新しい穴を最低 N 問」（設定 newMin）のときは、先に新しい穴の枠を取っておく（設計書 9.1 の 4）
//   - 日付は端末の日付（日本時間）で扱い、"YYYY-MM-DD" の文字列で持つ

import { addMultiHoles, holeKey, pickQuestions, shuffle } from "./quiz.js";

export const INTERVALS = [1, 3, 7, 14, 30];        // 段階 1〜5 の間隔（日）
export const MAX_STAGE = INTERVALS.length;
export const RANGES = {
  normal: "復習＋新しい穴", due: "今日の復習だけ", weak: "苦手な穴だけ（穴単位）", weakArticles: "苦手条文（条文単位）",
};

const pad = (n) => String(n).padStart(2, "0");

/** 端末の日付（"YYYY-MM-DD"）。 */
export function localDate(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 日付に日数を足す（"YYYY-MM-DD" → "YYYY-MM-DD"）。 */
export function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** 2 つの日付の差（日数）。 */
export function daysBetween(from, to) {
  const ms = (s) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((ms(to) - ms(from)) / 86400000);
}

/** 解答を ○（o）・△（d）・×（x）にする。 */
export function gradeOf(result) {
  if (result.self) return result.self;
  return result.correct ? "o" : "x";
}

/**
 * 解答を反映した後の段階と次の復習日。card は前回までの状態（初めてなら null）。
 * 戻り値は card に上書きする項目 { stage, due, reviews, lapses, lastResult }。
 */
export function applyAnswer(card, grade, today) {
  const stage = card?.stage ?? 0;                  // 0 = まだ解いたことがない
  let next;
  if (grade === "o") next = Math.min(stage + 1, MAX_STAGE);
  else if (grade === "d") next = Math.max(stage, 1);   // 据え置き（初めてなら段階 1）
  else next = 1;
  return {
    stage: next,
    due: addDays(today, INTERVALS[next - 1]),
    reviews: (card?.reviews ?? 0) + 1,
    lapses: (card?.lapses ?? 0) + (grade === "x" ? 1 : 0),
    lastResult: grade,
  };
}

export const isDue = (card, today) => !!card && card.due <= today;

/** 苦手な穴：最後の結果が × か △、または これまでに × が 2 回以上。 */
export const isWeak = (card) => !!card && (card.lastResult === "x" || card.lastResult === "d" || (card.lapses ?? 0) >= 2);

/**
 * 1 セッション分の問題を決める。
 *   eligible：設定に合う穴 [{hole, unit, article, articleIndex}]、cards：穴ID → card の Map
 *   range："normal"（期限の来た復習 → 残りは新しい穴）／"due"（期限の来た復習だけ）／"weak"（苦手な穴だけ）
 *         ／"weakArticles"（苦手条文。eligible は対象の条の穴、articleOrder は条を出す順）
 *   size：問題数。出せる問題が足りなければ、出せる数で終わる（maxQuestions と同じ数）
 * 戻り値 { questions, review: 復習の問題数, bury: 翌日に回す穴ID の配列 }
 */
export function planSession(eligible, cards, settings, rng, today, size = 10, articleOrder = []) {
  const range = settings.range ?? "normal";
  if (range === "weak") {
    const weak = eligible.filter((e) => isWeak(cards.get(e.hole.id)));
    return { questions: pickQuestions(weak, settings, rng, size), review: 0, bury: [] };
  }
  if (range === "weakArticles") {
    return { questions: pickByArticles(eligible, articleOrder, cards, settings, rng, size), review: 0, bury: [] };
  }
  // 期限の来た穴（期限の古い順、同じなら段階の低い順）。同じ語は 1 つだけ出し、残りは翌日に回す
  const due = eligible.filter((e) => isDue(cards.get(e.hole.id), today))
    .sort((a, b) => cards.get(a.hole.id).due.localeCompare(cards.get(b.hole.id).due)
      || cards.get(a.hole.id).stage - cards.get(b.hole.id).stage || a.hole.id.localeCompare(b.hole.id));
  const fresh = range === "normal" ? eligible.filter((e) => !cards.has(e.hole.id)) : [];
  // 新しい穴を最低 N 問（設計書 9.1 の 4）：新しい穴の枠を「N と、出せる新しい語の数の、少ないほう」だけ取っておく
  const reserve = range === "normal" ? Math.min(newMinOf(settings, size), freshGroupCount(fresh, settings)) : 0;
  const used = new Set();
  const questions = [];
  const bury = [];
  const overflow = [];                           // 取っておいた枠のために、後回しにした復習
  const asQuestion = (e) => ({ unitId: e.unit.id, articleIndex: e.articleIndex, holeIds: [e.hole.id], review: true });
  for (const e of due) {
    if (used.has(e.hole.group)) {
      bury.push(e.hole.id);
      continue;
    }
    if (questions.length >= size - reserve) {      // 枠からあふれた穴は、期限のまま（翌日以降に出る）
      if (questions.length + overflow.length < size) overflow.push(e);
      continue;
    }
    used.add(e.hole.group);
    questions.push(asQuestion(e));
  }
  const freshQuestions = range === "normal" && questions.length < size
    ? pickQuestions(fresh, settings, rng, size - questions.length, used) : [];
  // まだ空きがあれば、後回しにした復習で埋める（新しい穴の語と重なる復習は、期限のまま翌日以降に出る）
  for (const e of overflow) {
    if (questions.length + freshQuestions.length >= size) break;
    if (used.has(e.hole.group)) continue;
    used.add(e.hole.group);
    questions.push(asQuestion(e));
  }
  const review = questions.length;
  return { questions: [...questions, ...freshQuestions], review, bury };
}

/** 新しい穴の最低の数（設定 newMin。問題数より多ければ問題数）。 */
export const newMinOf = (settings, size) => Math.max(0, Math.min(Number(settings.newMin) || 0, size));

/** 新しい穴として出せる語の数（比重 0 のカテゴリは数えない。pickQuestions が選べる語の数）。 */
function freshGroupCount(fresh, settings) {
  return new Set(fresh.filter((e) => (settings.weights?.[holeKey(e.hole)] ?? 0) > 0).map((e) => e.hole.group)).size;
}

/**
 * 苦手条文の出題（設計書 5.2）：条を articleOrder の順に 1 問ずつ回して選ぶ（一部の条に偏らないように）。
 *   - 条の中では、前回 × か △ だった穴を先に、残りは無作為。正解済みの穴・期限前の穴も出す
 *   - 1 セッションで同じ語は 1 回まで。複数穴は pickQuestions と同じく、語が足りるときだけ足す
 */
export function pickByArticles(eligible, articleOrder, cards, settings, rng, size, used = new Set()) {
  const lastWasWrong = (e) => ["x", "d"].includes(cards.get(e.hole.id)?.lastResult);
  const byArticle = new Map(articleOrder.map((i) => [i, []]));
  for (const e of shuffle(eligible, rng)) byArticle.get(e.articleIndex)?.push(e);
  for (const list of byArticle.values()) list.sort((a, b) => lastWasWrong(b) - lastWasWrong(a));   // 並べ替えても同じ組の中の順は保つ
  const freeGroups = () => new Set(eligible.filter((e) => byArticle.has(e.articleIndex) && !used.has(e.hole.group))
    .map((e) => e.hole.group)).size;
  const questions = [];
  let progressed = true;
  while (questions.length < size && progressed) {
    progressed = false;
    for (const index of byArticle.keys()) {
      if (questions.length >= size) break;
      const first = byArticle.get(index).find((e) => !used.has(e.hole.group));
      if (!first) continue;
      used.add(first.hole.group);
      progressed = true;
      const spare = settings.multi ? freeGroups() - (size - questions.length - 1) : 0;
      const holes = settings.multi ? addMultiHoles(first, eligible.filter((e) => e.articleIndex === index), used, rng, spare) : [first];
      questions.push({ unitId: first.unit.id, articleIndex: first.articleIndex, holeIds: holes.map((x) => x.hole.id) });
    }
  }
  return questions;
}

/**
 * この条件で出題できる問題の最大の数（設計書 5.1）。1 セッションで同じ語は 1 回までなので、候補の穴の「語の種類の数」。
 *   normal：期限の来た穴と解いたことのない穴、due：期限の来た穴、weak：苦手な穴、weakArticles：対象の条の穴
 *   新しい穴・苦手な穴は「カテゴリ → 語 → 穴」で選ぶので、比重 0 のカテゴリは数えない
 */
export function maxQuestions(eligible, cards, settings, today) {
  const range = settings.range ?? "normal";
  const weighted = (e) => (settings.weights?.[holeKey(e.hole)] ?? 0) > 0;
  const groups = new Set();
  const add = (list) => list.forEach((e) => groups.add(e.hole.group));
  if (range === "weakArticles") add(eligible);
  else if (range === "weak") add(eligible.filter((e) => isWeak(cards.get(e.hole.id)) && weighted(e)));
  else {
    add(eligible.filter((e) => isDue(cards.get(e.hole.id), today)));
    if (range === "normal") add(eligible.filter((e) => !cards.has(e.hole.id) && weighted(e)));
  }
  return groups.size;
}

/** 対応する穴が条文データにない履歴（孤児）。設計書 3.6。 */
export function orphanCards(cards, holeIds) {
  return [...cards].filter((c) => !holeIds.has(c.holeId));
}
