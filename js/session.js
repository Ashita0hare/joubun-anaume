// 出題のセッション（10〜100 問ひと組）を作る・保存する・解答を記録する。
// セッションは IndexedDB の sessions に "current" として保存するので、途中でやめても再開できる。
// 解答すると、その穴の復習の状態（cards：段階と次の復習日。srs.js）と、条の集計（stats：苦手条文。weak.js）も更新する。
// lib は全法令の条文データをまとめたもの（data.js の makeLibrary）。条には法令の印（lawKey・lawTitle）が付いている。

import * as db from "./db.js";
import { addAnswer, categoryOf, categoryRowKey } from "./category.js";
import { normalizeArticleInput } from "./data.js";
import {
  chipTexts, eligibleHoles, makeChoices, normalizePresets, parseArticleRange, seededRandom, selectedLaws, shuffleChips,
  upgradeSettings, withDefaults,
} from "./quiz.js";
import { addDays, applyAnswer, gradeOf, isDue, localDate, orphanCards, planSession } from "./srs.js";
import { loadArticleStats, statsMeta } from "./stats.js";
import { applyArticleAnswer, articleKey, weakArticleList } from "./weak.js";
import { articleIndexOf } from "./weekly.js";

/** 時差付きの日時（例：2026-12-13T21:00:00+09:00）。週次レポートの集計に使う。 */
export function isoWithOffset(date = new Date()) {
  const pad = (n) => String(Math.abs(n)).padStart(2, "0");
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:`
    + `${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
}

/** データの索引（ユニットID → ユニット・条、穴ID → 穴、穴ID → 法令名）。 */
export function indexData(lib) {
  const units = new Map();
  const holes = new Map();
  const holeLaws = new Map();
  lib.articles.forEach((article, articleIndex) => {
    for (const unit of article.units) {
      units.set(unit.id, { unit, article, articleIndex });
      for (const hole of unit.holes) {
        holes.set(hole.id, hole);
        holeLaws.set(hole.id, article.lawTitle);
      }
    }
  });
  return { units, holes, holeLaws };
}

export async function loadSettings() {
  return withDefaults(await db.getSetting("quiz"));
}

export async function saveSettings(settings) {
  await db.setSetting("quiz", settings);
}

/** 出題範囲のプリセット（設定 presets。出題の設定 quiz とは別の行なので、「既定に戻す」では消えない）。 */
export async function loadPresets() {
  return normalizePresets(await db.getSetting("presets"));
}

export async function savePresets(presets) {
  await db.setSetting("presets", presets);
}

/**
 * 設定に合う穴の一覧と、条文の範囲の読めなかった部分（設計書 8.1 の 3）。
 *   - 法域で選んだ法令の条だけ。条文の範囲は法令ごとの欄（articleRanges）で、空ならその法令のすべての条
 *   - errors：[{key, title, parts：読めなかった部分}]（読めなかった部分がある法令だけ）
 */
export function eligibleFor(lib, settings) {
  const articleSet = new Set();
  const errors = [];
  for (const key of selectedLaws(settings, lib.laws.map((x) => x.key))) {
    const law = lib.byKey.get(key);
    const text = settings.articleRanges?.[key] ?? "";
    const count = law.data.articles.length;
    if (!text.trim()) {
      for (let i = 0; i < count; i++) articleSet.add(law.offset + i);
      continue;
    }
    const range = parseArticleRange(text, law.data.articles, normalizeArticleInput);
    for (const i of range.selected) articleSet.add(law.offset + i);
    if (range.errors.length) errors.push({ key, title: law.title, parts: range.errors });
  }
  return { eligible: eligibleHoles(lib, settings, articleSet), errors };
}

/**
 * 出題の候補（設計書 5.1・5.2）。戻り値 { eligible, errors, articleOrder }。
 *   苦手条文（range が weakArticles）のときは、対象の条の穴だけにする（法域と条文の範囲の欄は使わない。対象は苦手条文の一覧）。
 *   対象は targets（"法令名|条番号" の配列。一覧で選んだ条）、なければ苦手条文のすべて（誤答の多い順）。
 *   weakStates：条の集計（loadArticleStats）。苦手条文のときだけ使う
 */
export function candidatesFor(lib, settings, weakStates = new Map(), targets = null) {
  if ((settings.range ?? "normal") !== "weakArticles") return { ...eligibleFor(lib, settings), articleOrder: [] };
  const index = new Map(lib.articles.map((a, i) => [articleKey(a.lawTitle, a.num), i]));
  const keys = targets ?? weakArticleList(weakStates.values(), articleIndexOf(lib)).map((s) => s.key);
  const articleOrder = keys.map((k) => index.get(k)).filter((i) => i !== undefined);
  return { eligible: eligibleHoles(lib, settings, new Set(articleOrder)), errors: [], articleOrder };
}

/**
 * セッションで使った法令の条文データの版（法令名 → 改正ID）。
 * 法令が 1 つだったころのセッションは law と revisionId（特許法）だけを持つ。
 */
export const sessionRevisions = (session) => session.revisions ?? (session.law ? { [session.law]: session.revisionId } : {});

/** セッションの条文データの版が、いまと同じか（違えば、穴がなくなっているかもしれないので再開しない）。 */
export const sameRevisions = (session, lib) => Object.entries(sessionRevisions(session))
  .every(([title, revisionId]) => lib.byTitle.get(title)?.law.revisionId === revisionId);

/** 続きから再開できるセッションか（終わっていない・条文データの版が同じ）。 */
export const isResumable = (session, lib) => !!session && !session.finishedAt && sameRevisions(session, lib);

/** 答えた問題の数（複数穴の問題は、1 つでも答えていれば数える）。 */
export const questionsDone = (session) => new Set(session.answers.map((a) => a.q)).size;

/**
 * いま表示する穴に、もう答えていればその解答（答えたあと「次へ」を押す前に中断したとき）。なければ null。
 * 再開したときに、同じ穴にもう一度答えて記録が二重にならないよう、答えた状態から始めるのに使う。
 */
export function answerFor(session) {
  const q = session.questions[session.index];
  if (!q) return null;
  const holeId = q.holeIds[session.sub];
  return session.answers.find((a) => a.q === session.index && a.holeId === holeId) ?? null;
}

/** 「ここまでで終える」：残りの問題を出さずにセッションを終える。 */
export async function finishEarly(session) {
  session.finishedAt = isoWithOffset();
  session.endedEarly = true;
  await saveSession(session);
}

/** 穴ごとの復習の状態（穴ID → card）。 */
export async function loadCards() {
  return new Map((await db.getAll("cards")).map((c) => [c.holeId, c]));
}

/**
 * 今日が期限の復習の数と、対応する穴がなくなった履歴（孤児）。
 *   dueByLaw：法令名 → 期限の来た穴の数（孤児は数えない）
 *   due：法域で選んだ法令の分だけ（settings がなければ全法令。設計書 8.1 の 3）
 */
export function reviewCounts(lib, cards, settings = null, today = localDate()) {
  const { holeLaws } = indexData(lib);
  const orphans = orphanCards(cards, new Set(holeLaws.keys()));
  const dueByLaw = Object.fromEntries(lib.laws.map((x) => [x.title, 0]));
  for (const c of cards) if (holeLaws.has(c.holeId) && isDue(c, today)) dueByLaw[holeLaws.get(c.holeId)] += 1;
  const chosen = settings ? lib.laws.filter((x) => settings.laws?.[x.key]) : lib.laws;
  const due = chosen.reduce((n, x) => n + dueByLaw[x.title], 0);
  return { due, dueByLaw, orphans, learned: cards.length - orphans.length, cards };
}

export async function reviewStatus(lib, settings = null) {
  return reviewCounts(lib, await db.getAll("cards"), settings);
}

/**
 * 新しいセッションを作って保存する。出せる穴がなければ null。
 * overrides で設定の一部を変えられる（ホームの「今日の復習」は { range: "due" }、苦手条文は { range: "weakArticles" }）。
 * targets：苦手条文の一覧で選んだ条（"法令名|条番号" の配列）。null なら苦手条文のすべて。
 * 問題数は設定の count。出せる問題が足りなければ、出せる数のセッションになる（size に設定した数を残す）。
 */
export async function startSession(lib, savedSettings, overrides = {}, targets = null) {
  // 以前のセッションの設定（「同じ設定でもう○問」）は、法令が 1 つだったころの形のことがある
  const settings = withDefaults({ ...savedSettings, ...upgradeSettings(overrides) });
  const seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
  const rng = seededRandom(seed);
  const today = localDate();
  const weakStates = settings.range === "weakArticles" ? await loadArticleStats() : new Map();
  const { eligible, articleOrder } = candidatesFor(lib, settings, weakStates, targets);
  const cards = await loadCards();
  const plan = planSession(eligible, cards, settings, rng, today, settings.count, articleOrder);
  // 同じ語の復習が重なった穴は、段階を変えずに翌日へ回す
  for (const id of plan.bury) await db.put("cards", { ...cards.get(id), due: addDays(today, 1) });
  const picked = plan.questions;
  if (picked.length === 0) return null;
  const { units, holes } = indexData(lib);
  const revisions = {};
  const questions = picked.map((q) => {
    const { unit, article } = units.get(q.unitId);
    const law = lib.byKey.get(article.lawKey);
    revisions[law.title] = law.law.revisionId;
    const out = { ...q };
    if (settings.mode === "choice") {
      // 選択肢のダミーは、その穴の法令の混同セットと語の一覧から選ぶ
      out.choices = Object.fromEntries(q.holeIds.map((id) => [id, makeChoices(holes.get(id), law.data, rng)]));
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
    size: settings.count,    // 設定した問題数（出せる問題が足りないと questions はこれより少ない）
    // 「同じ設定でもう○問」で同じ出題をくり返すための、使った設定一式（文字の大きさは除く）と、選んだ苦手条文
    request: { settings: requestSettings(settings), targets },
    review: plan.review,     // 期限の来た復習の問題の数（先頭から）
    buried: plan.bury.length,
    revisions,               // 出題した法令の条文データの版（法令名 → 改正ID）。版が変わったら再開しない
    questions,
    index: 0,            // いま解いている問題
    sub: 0,              // 複数穴のとき、いま答えている穴の番号
    answers: [],         // [{q, holeId, correct | self, given}]
  };
  await db.put("sessions", session);
  return session;
}

/** セッションに残す設定（文字の大きさは出題に関係しないので除く）。 */
function requestSettings(settings) {
  const { fontSize, ...rest } = settings;
  return rest;
}

export async function currentSession() {
  return db.get("sessions", "current");
}

export async function saveSession(session) {
  await db.put("sessions", session);
}

/**
 * 解答を記録する（設計書 7.4 の項目）。result は { correct: true/false } か { self: "o" | "d" | "x" }。
 * 解答の記録・復習の状態・条の集計・カテゴリ別の数・セッションを、1 つのトランザクションで書く（途中で失敗しても食い違わない）。
 * 戻り値 { answer, article }。article は条の集計（苦手条文。answer.articleEvent に「入った／卒業した」）。
 */
export async function recordAnswer(session, lib, unitInfo, hole, result, given) {
  // 復習の状態を更新する（段階と次の復習日）。結果画面に次の復習日を出すため、解答にも写しておく
  const today = localDate();
  const now = isoWithOffset();
  const law = lib.byKey.get(unitInfo.article.lawKey).law;           // その穴の法令（法令名・改正ID）
  const old = await db.get("cards", hole.id);
  const card = {
    ...(old ?? { firstAnsweredAt: now }),
    ...applyAnswer(old, gradeOf(result), today),
    holeId: hole.id,
    lastAnsweredAt: now,
    // 孤児になったときに一覧に出すための写し（設計書 3.6）
    ref: unitInfo.unit.ref,
    answer: hole.answer.slice(0, 30),
    cat: hole.cat,
    kind: hole.kind ?? null,
    unitId: unitInfo.unit.id,
    articleNum: unitInfo.article.num,
    law: law.title,
    revisionId: law.revisionId,
  };
  const attempt = {
    answeredAt: now,
    sessionId: session.id,
    mode: session.settings.mode,
    holeId: hole.id,
    unitId: unitInfo.unit.id,
    articleNum: unitInfo.article.num,
    law: law.title,
    revisionId: law.revisionId,
    ...result,
    // 一覧表示（孤児の確認など）のための写し
    ref: unitInfo.unit.ref,
    cat: hole.cat,
    kind: hole.kind ?? null,
    answer: hole.answer.slice(0, 30),
    given: given ?? null,
  };
  // 条の集計（苦手条文）。苦手条文に入った・卒業したことは、出題画面に出すため解答にも写しておく
  const previous = await db.get("stats", articleKey(attempt.law, attempt.articleNum));
  const { state, event } = applyArticleAnswer(previous, attempt);
  const article = { ...state, type: "article" };
  // カテゴリ別の正答率（設計書 9.1 の 2）
  const cat = categoryOf(attempt);
  const extra = [];
  if (cat) {
    const key = categoryRowKey(attempt.law, cat);
    const { type, law: _l, cat: _c, key: _k, ...counts } = (await db.get("stats", key)) ?? {};
    extra.push(["stats", { key, type: "category", law: attempt.law, cat, ...addAnswer(counts, attempt) }]);
  }
  const answer = { q: session.index, holeId: hole.id, given, ...result, stage: card.stage, nextDue: card.due, articleEvent: event };
  session.answers.push(answer);
  await db.addAttempt(attempt, [["cards", card], ["stats", article], ...extra, ["sessions", session]], (id) => [["stats", statsMeta(id)]]);
  return { answer, article };
}
