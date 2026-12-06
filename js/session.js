// 出題のセッション（10 問ひと組）を作る・保存する・解答を記録する。
// セッションは IndexedDB の sessions に "current" として保存するので、途中でやめても再開できる。
// 解答すると、その穴の復習の状態（cards：段階と次の復習日）も更新する（⑤ 復習機能。srs.js）。

import * as db from "./db.js";
import { normalizeArticleInput } from "./data.js";
import {
  chipTexts, eligibleHoles, makeChoices, parseArticleRange, seededRandom, shuffleChips, withDefaults,
} from "./quiz.js";
import { addDays, applyAnswer, gradeOf, isDue, localDate, orphanCards, planSession } from "./srs.js";

/** 時差付きの日時（例：2026-12-13T21:00:00+09:00）。週次レポートの集計に使う。 */
export function isoWithOffset(date = new Date()) {
  const pad = (n) => String(Math.abs(n)).padStart(2, "0");
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:`
    + `${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
}

/** データの索引（ユニットID → ユニット・条、穴ID → 穴）。 */
export function indexData(data) {
  const units = new Map();
  const holes = new Map();
  data.articles.forEach((article, articleIndex) => {
    for (const unit of article.units) {
      units.set(unit.id, { unit, article, articleIndex });
      for (const hole of unit.holes) holes.set(hole.id, hole);
    }
  });
  return { units, holes };
}

export async function loadSettings() {
  return withDefaults(await db.getSetting("quiz"));
}

export async function saveSettings(settings) {
  await db.setSetting("quiz", settings);
}

/** 設定に合う穴の一覧と、条文の範囲の読めなかった部分。 */
export function eligibleFor(data, settings) {
  let articleSet = null;
  let errors = [];
  if (settings.articles.trim()) {
    const range = parseArticleRange(settings.articles, data.articles, normalizeArticleInput);
    articleSet = range.selected;
    errors = range.errors;
  }
  return { eligible: eligibleHoles(data, settings, articleSet), errors };
}

/** 穴ごとの復習の状態（穴ID → card）。 */
export async function loadCards() {
  return new Map((await db.getAll("cards")).map((c) => [c.holeId, c]));
}

/** 今日が期限の復習の数と、対応する穴がなくなった履歴（孤児）。 */
export async function reviewStatus(data) {
  const cards = await db.getAll("cards");
  const { holes } = indexData(data);
  const today = localDate();
  const orphans = orphanCards(cards, new Set(holes.keys()));
  const orphanIds = new Set(orphans.map((c) => c.holeId));
  const due = cards.filter((c) => !orphanIds.has(c.holeId) && isDue(c, today)).length;
  return { due, orphans, learned: cards.length - orphans.length, cards };
}

/**
 * 新しいセッションを作って保存する。出せる穴がなければ null。
 * overrides で設定の一部を変えられる（ホームの「今日の復習」は { range: "due" }）。
 */
export async function startSession(data, savedSettings, overrides = {}) {
  const settings = { ...savedSettings, ...overrides };
  const seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
  const rng = seededRandom(seed);
  const today = localDate();
  const { eligible } = eligibleFor(data, settings);
  const cards = await loadCards();
  const plan = planSession(eligible, cards, settings, rng, today);
  // 同じ語の復習が重なった穴は、段階を変えずに翌日へ回す
  for (const id of plan.bury) await db.put("cards", { ...cards.get(id), due: addDays(today, 1) });
  const picked = plan.questions;
  if (picked.length === 0) return null;
  const { units, holes } = indexData(data);
  const questions = picked.map((q) => {
    const unit = units.get(q.unitId).unit;
    const out = { ...q };
    if (settings.mode === "choice") {
      out.choices = Object.fromEntries(q.holeIds.map((id) => [id, makeChoices(holes.get(id), data, rng)]));
    }
    if (settings.mode === "order") {
      const hole = holes.get(q.holeIds[0]);
      out.chipOrder = shuffleChips(chipTexts(unit.text, hole.chips[settings.granularity], hole.end), rng);
    }
    return out;
  });
  const session = {
    key: "current",
    id: `s-${Date.now().toString(36)}-${seed.toString(36)}`,
    startedAt: isoWithOffset(),
    finishedAt: null,
    settings: {
      mode: settings.mode, multi: settings.multi, skeleton: settings.skeleton, granularity: settings.granularity,
      range: settings.range ?? "normal",
    },
    review: plan.review,     // 期限の来た復習の問題の数（先頭から）
    buried: plan.bury.length,
    law: data.law.title,
    revisionId: data.law.revisionId,
    questions,
    index: 0,            // いま解いている問題
    sub: 0,              // 複数穴のとき、いま答えている穴の番号
    answers: [],         // [{q, holeId, correct | self, given}]
  };
  await db.put("sessions", session);
  return session;
}

export async function currentSession() {
  return db.get("sessions", "current");
}

export async function saveSession(session) {
  await db.put("sessions", session);
}

/**
 * 解答を記録する（設計書 7.4 の項目）。result は { correct: true/false } か { self: "o" | "d" | "x" }。
 */
export async function recordAnswer(session, data, unitInfo, hole, result, given) {
  // 復習の状態を更新する（段階と次の復習日）。結果画面に次の復習日を出すため、解答にも写しておく
  const today = localDate();
  const old = await db.get("cards", hole.id);
  const card = {
    ...(old ?? { firstAnsweredAt: isoWithOffset() }),
    ...applyAnswer(old, gradeOf(result), today),
    holeId: hole.id,
    lastAnsweredAt: isoWithOffset(),
    // 孤児になったときに一覧に出すための写し（設計書 3.6）
    ref: unitInfo.unit.ref,
    answer: hole.answer.slice(0, 30),
    cat: hole.cat,
    kind: hole.kind ?? null,
    unitId: unitInfo.unit.id,
    articleNum: unitInfo.article.num,
    law: data.law.title,
    revisionId: data.law.revisionId,
  };
  await db.put("cards", card);
  const answer = { q: session.index, holeId: hole.id, given, ...result, stage: card.stage, nextDue: card.due };
  session.answers.push(answer);
  await db.put("attempts", {
    answeredAt: isoWithOffset(),
    sessionId: session.id,
    mode: session.settings.mode,
    holeId: hole.id,
    unitId: unitInfo.unit.id,
    articleNum: unitInfo.article.num,
    law: data.law.title,
    revisionId: data.law.revisionId,
    ...result,
    // 一覧表示（孤児の確認など）のための写し
    ref: unitInfo.unit.ref,
    cat: hole.cat,
    kind: hole.kind ?? null,
    answer: hole.answer.slice(0, 30),
    given: given ?? null,
  });
  await saveSession(session);
  return answer;
}
