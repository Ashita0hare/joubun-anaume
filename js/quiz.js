// 出題のしくみ（画面に依存しない部分。node でテストできる）。
//   - 出題の設定（既定値）
//   - 出題できる穴の絞り込み（形式・所在・かっこ書き・カテゴリ・準用規定・骨格読み。法域と条文の範囲は session.js の eligibleFor）
//   - 穴の選び方：「カテゴリ → 語（group）→ 穴」の 3 段階。カテゴリは比重で選ぶ。1 セッションで同じ語は 1 回まで（設計書 5 章）
//   - 選択式の選択肢（混同セット → 同じカテゴリの語）
//   - 並べ替えのチップのシャッフルと採点

import { normalizeAnswer } from "./normalize.js";

export const MODES = { choice: "選択式", input: "入力式", self: "自己採点", order: "並べ替え" };
export const WORD_CATS = ["proc", "effect", "person", "period", "object", "law", "parenEnd", "origin", "timing", "ref"];
export const BLOCK_KINDS = ["proviso", "paren", "latter"];
export const SESSION_SIZE = 10;
/** 1 セッションの問題数として選べる数（10〜100 問、10 問ごと。設計書 5.1）。 */
export const COUNT_CHOICES = Array.from({ length: 10 }, (_, i) => (i + 1) * 10);

/** 問題数を選べる数にそろえる（古い保存データや、おかしな値のときは 10 問）。 */
export function normalizeCount(n) {
  const v = Math.round(Number(n) / 10) * 10;
  return COUNT_CHOICES.includes(v) ? v : SESSION_SIZE;
}

/** 「新しい穴を最低 N 問」で選べる数（0 は今までどおり。設計書 9.1 の 4）。 */
export const NEW_MIN_CHOICES = [0, 1, 2, 3, 5, 10, 20, 30, 50];

/** 法域の既定（特許法だけ。実用新案法などは、出題の設定でチェックを付けたときだけ出す。設計書 8.1 の 3）。 */
export const DEFAULT_LAWS = ["patent"];

/** 出題の設定の既定値（カテゴリの比重は設計書 5 章の表）。 */
export function defaultSettings() {
  return {
    laws: Object.fromEntries(DEFAULT_LAWS.map((k) => [k, true])),   // 法域（法令の key → 出すか。ないものは出さない）
    mode: "choice",
    count: SESSION_SIZE,         // 1 セッションの問題数（10〜100）
    multi: false,               // 複数穴（1 問に同じ条文の穴を最大 3 つ）
    skeleton: false,             // 骨格読み（かっこ書きを隠し、かっこ書きの中の穴は出さない）
    granularity: "phrase",       // 並べ替えのチップ：phrase（句）/ bunsetsu（文節）
    locs: { main: true, proviso: true, latter: true },
    parenScope: "all",           // all / outside（かっこ書きの外だけ）/ inside（かっこ書きの中だけ）
    parenKinds: { exclude: true, include: true, limit: true, define: true, other: true },
    cats: Object.fromEntries(WORD_CATS.map((c) => [c, c !== "ref"])),   // 条番号は既定で出さない
    range: "normal",             // 出題の範囲：normal（復習＋新しい穴）/ due（今日の復習だけ）/ weak（苦手な穴だけ）/ weakArticles（苦手条文）
    newMin: 0,                   // 新しい穴を最低 N 問（range が normal のときだけ使う。問題数より多ければ問題数）
    blocks: Object.fromEntries(BLOCK_KINDS.map((k) => [k, true])),
    articleRanges: {},           // 法令ごとの条文の範囲（法令の key → 例：29-39, 68, 48の3）。空ならすべて
    jun: true,                   // 準用規定の条文（本文が「…準用する。」で終わるユニット）も出すか（設計書 8.1 の 5）
    weights: {
      proc: 20, effect: 20, person: 15, period: 15, object: 8, law: 7, parenEnd: 7, origin: 5, timing: 3, ref: 10,
      proviso: 40, paren: 40, latter: 20,
    },
    fontSize: "medium",
  };
}

/**
 * 法令が 1 つ（特許法）だったころの設定を、いまの形にする（設計書 8.1 の 3）。
 *   条文の範囲 articles（文字列）→ 特許法の欄 articleRanges.patent。法域 laws がなければ特許法だけ
 * セッションに残した設定（「同じ設定でもう○問」の request）にも使う。いまの形の設定はそのまま返す。
 */
export function upgradeSettings(saved) {
  if (!saved || typeof saved.articles !== "string") return saved;
  const { articles, ...rest } = saved;
  return { ...rest, laws: saved.laws ?? { patent: true }, articleRanges: saved.articleRanges ?? { patent: articles } };
}

/** 設定を既定値で補う（項目を増やしたときに、古い保存データでも動くように）。 */
export function withDefaults(raw) {
  const d = defaultSettings();
  const saved = upgradeSettings(raw);
  if (!saved) return d;
  const merged = { ...d, ...saved };
  for (const key of ["locs", "parenKinds", "cats", "blocks", "weights", "articleRanges"]) {
    merged[key] = { ...d[key], ...(saved[key] ?? {}) };
  }
  // 法域は、保存した選び方をそのまま使う（書いていない法令は出さない。あとで足した法令も、チェックを付けるまで出ない）
  merged.laws = { ...(saved.laws ?? d.laws) };
  merged.count = normalizeCount(merged.count);
  if (!NEW_MIN_CHOICES.includes(merged.newMin)) merged.newMin = 0;
  return merged;
}

/** 法域で選んでいる法令の key（laws：法令の key の並び。この順で返す）。 */
export const selectedLaws = (settings, laws) => laws.filter((key) => settings.laws?.[key]);

// ---------------------------------------------------------------- 出題範囲のプリセット（設計書 9.1 の 3）
//   設定 presets（IndexedDB の settings の 1 行）に [{ name, settings }] で持つ。最大 10 件
//   settings は出題の設定一式（文字の大きさは除き、問題数・法域・法令ごとの条文の範囲は含める）

export const MAX_PRESETS = 10;

/** プリセットに入れる設定（文字の大きさは出題に関係しないので除く。セッションの request と同じ形）。 */
export function presetSettings(settings) {
  const { fontSize, ...rest } = settings;
  return structuredClone(rest);
}

/** 保存したプリセットの一覧をそろえる（おかしな行は捨て、最大 10 件）。 */
export function normalizePresets(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter((p) => p && typeof p.name === "string" && p.name.trim() && p.settings && typeof p.settings === "object")
    .slice(0, MAX_PRESETS);
}

/**
 * プリセットを保存した後の一覧。同じ名前があれば、その場所で置き換える（上書き）。
 * 戻り値 { presets, replaced }。名前が空・11 件目になるときは { error } を返す（一覧は変えない）。
 */
export function putPreset(presets, name, settings) {
  const key = String(name ?? "").trim();
  if (!key) return { error: "名前を入れてください。" };
  const index = presets.findIndex((p) => p.name === key);
  const entry = { name: key, settings: presetSettings(settings) };
  if (index >= 0) return { presets: presets.map((p, i) => (i === index ? entry : p)), replaced: true };
  if (presets.length >= MAX_PRESETS) return { error: `保存できるのは${MAX_PRESETS}件までです。使わないものを削除してから保存してください。` };
  return { presets: [...presets, entry], replaced: false };
}

/** プリセットの設定を、いまの文字の大きさと合わせて出題の設定にする（古い形の設定も補う）。 */
export const presetToSettings = (preset, fontSize = "medium") => withDefaults({ ...upgradeSettings(preset.settings), fontSize });

// ---------------------------------------------------------------- 乱数（テストで同じ結果を出せるよう差し替えられる）

/** 種から決まる乱数（0 以上 1 未満）。 */
export function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (list, rng) => list[Math.floor(rng() * list.length)];

export function shuffle(list, rng) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------------------------------------------------------------- 条文の範囲

/** 「29-39, 68, 48の3」を、条の並び順の番号の集合にする。読めない部分は errors に入れる。 */
export function parseArticleRange(text, articles, normalize) {
  const index = new Map(articles.map((a, i) => [a.num, i]));
  const selected = new Set();
  const errors = [];
  for (const raw of String(text).split(/[,、，\s]+/).filter(Boolean)) {
    // 「29-39」は範囲、「48-3」は48条の3（後ろの数が小さい）。「〜」はいつも範囲
    const part = raw.normalize("NFKC");
    const dash = /^(\d+)-(\d+)$/.exec(part);
    const pieces = /[〜~]/.test(part) ? part.split(/[〜~]/)
      : dash && Number(dash[2]) > Number(dash[1]) ? [dash[1], dash[2]] : [part];
    const [from, to] = pieces.map((x) => normalize(x));
    const a = index.get(from);
    const b = to === undefined ? a : index.get(to);
    if (a === undefined || b === undefined) errors.push(raw);
    else for (let i = Math.min(a, b); i <= Math.max(a, b); i++) selected.add(i);
  }
  return { selected, errors };
}

// ---------------------------------------------------------------- 出題できる穴

/** 穴の出題用のカテゴリ（語句穴はカテゴリ、ブロック穴は種類）。 */
export const holeKey = (hole) => (hole.type === "block" ? hole.kind : hole.cat);

/**
 * 設定に合う穴の一覧 [{hole, unit, article, articleIndex}]。
 * articleSet：条の並び順の番号の集合（null ならすべて）。法域と条文の範囲は、この集合で絞る（session.js の eligibleFor）。
 */
export function eligibleHoles(data, settings, articleSet = null) {
  const out = [];
  const mode = settings.mode;
  data.articles.forEach((article, articleIndex) => {
    if (articleSet && !articleSet.has(articleIndex)) return;
    for (const unit of article.units) {
      for (const hole of unit.holes) {
        if (!isEligible(hole, unit, mode, settings)) continue;
        out.push({ hole, unit, article, articleIndex });
      }
    }
  });
  return out;
}

function isEligible(hole, unit, mode, s) {
  const isBlock = hole.type === "block";
  if ((mode === "choice" || mode === "input") && isBlock) return false;          // 選択式・入力式は語句穴だけ
  if (mode === "order" && (!isBlock || (hole.chips?.[s.granularity]?.length ?? 0) < 2)) return false;   // 並べ替えはブロック穴（2 枚以上）
  if (mode === "choice" && hole.cat === "effect" && !hole.forms) return false;   // 効果は選択肢を作れたものだけ
  if (isBlock ? !s.blocks[hole.kind] : !s.cats[hole.cat]) return false;
  if (!s.locs[hole.loc]) return false;
  if (unit.jun && s.jun === false) return false;                                   // 準用規定の条文を外したとき
  const inParen = isBlock ? hole.kind === "paren" || hole.paren !== null : hole.paren !== null;
  if (s.skeleton && inParen) return false;                                        // 骨格読み：かっこ書きの中は出さない
  if (s.parenScope === "outside" && inParen) return false;
  if (s.parenScope === "inside" && !inParen) return false;
  if (inParen) {
    const kind = isBlock && hole.kind === "paren" ? hole.parenKind : hole.paren?.kind;
    if (kind && !s.parenKinds[kind]) return false;
  }
  return true;
}

// ---------------------------------------------------------------- 穴の選び方（カテゴリ → 語 → 穴）

/**
 * 1 セッション分の問題を選ぶ。戻り値 [{unitId, articleIndex, holeIds: [...]}]。
 *   - カテゴリを比重で選ぶ（選択式・入力式は語句穴のカテゴリ、並べ替えはブロック穴の種類、自己採点は両方を半分ずつ）
 *   - カテゴリの中で語（group）を均等に選び、その語の穴を 1 つ選ぶ
 *   - 1 セッションで同じ語は 1 回まで。複数穴のときも、同じ問題に同じ語の穴は入れない
 *   - 複数穴の 2 つ目・3 つ目は、残りの語が残りの問題数より多いときだけ足す（問題数を優先する。設計書 5.1）
 *   used：すでにこのセッションで使った語（復習で出す語など）。ここで選んだ語も足していく
 */
export function pickQuestions(eligible, settings, rng, size = SESSION_SIZE, used = new Set()) {
  const byKey = new Map();               // カテゴリ → (語 → 候補の配列)
  for (const e of eligible) {
    const key = holeKey(e.hole);
    if (!byKey.has(key)) byKey.set(key, new Map());
    const groups = byKey.get(key);
    if (!groups.has(e.hole.group)) groups.set(e.hole.group, []);
    groups.get(e.hole.group).push(e);
  }
  const weightOf = (key) => {
    const w = settings.weights[key] ?? 0;
    if (settings.mode !== "self") return w;
    // 自己採点は語句穴とブロック穴を半分ずつ：それぞれの比重の合計で割ってそろえる
    const family = BLOCK_KINDS.includes(key) ? BLOCK_KINDS : WORD_CATS;
    const total = family.filter((k) => byKey.has(k)).reduce((sum, k) => sum + (settings.weights[k] ?? 0), 0);
    return total ? w / total : 0;
  };
  // まだ使っていない語の数（比重 0 のカテゴリは数えない）
  const freeGroups = () => [...byKey.keys()].filter((k) => weightOf(k) > 0)
    .reduce((n, k) => n + [...byKey.get(k).keys()].filter((g) => !used.has(g)).length, 0);
  const questions = [];
  while (questions.length < size) {
    const keys = [...byKey.keys()].filter((k) => weightOf(k) > 0 && [...byKey.get(k).keys()].some((g) => !used.has(g)));
    if (keys.length === 0) break;
    const total = keys.reduce((sum, k) => sum + weightOf(k), 0);
    let r = rng() * total;
    const key = keys.find((k) => (r -= weightOf(k)) < 0) ?? keys[keys.length - 1];
    const groups = [...byKey.get(key).keys()].filter((g) => !used.has(g));
    const group = pick(groups, rng);
    const first = pick(byKey.get(key).get(group), rng);
    used.add(group);
    const spare = settings.multi ? freeGroups() - (size - questions.length - 1) : 0;
    const holes = settings.multi ? addMultiHoles(first, eligible, used, rng, spare) : [first];
    questions.push({ unitId: first.unit.id, articleIndex: first.articleIndex, holeIds: holes.map((x) => x.hole.id) });
  }
  return questions;
}

/**
 * 複数穴：first と同じ条文ユニットの、別の語の語句穴を、重ならないように足す（first と合わせて最大 3 つ）。
 * limit：足してよい数（残りの語が少ないときは減らす。0 以下なら足さない）。足した語は used に入れる。
 * 戻り値は穴の配列（条文の中の位置の順）。
 */
export function addMultiHoles(first, eligible, used, rng, limit) {
  const holes = [first];
  if (first.hole.type !== "word" || limit <= 0) return holes;
  const max = 1 + Math.min(2, limit);
  const others = shuffle(eligible.filter((e) => e.unit === first.unit && e.hole.type === "word" && !used.has(e.hole.group)), rng);
  for (const e of others) {
    if (holes.length >= max) break;
    if (holes.some((x) => x.hole.group === e.hole.group || overlaps(x.hole, e.hole))) continue;
    holes.push(e);
    used.add(e.hole.group);
  }
  return holes.sort((a, b) => a.hole.start - b.hole.start);
}

const overlaps = (a, b) => a.start < b.end && b.start < a.end;

// ---------------------------------------------------------------- 選択式の選択肢

/**
 * 選択肢（答えを含む）。効果は動詞を活用させた 4 つの形。それ以外は混同セット → 同じカテゴリの語の順にダミーを選ぶ。
 * 時期・かっこ末尾のように語が 3 つしかないセットは 3 択。
 * data は穴のある法令の条文データ（混同セットと語の一覧は法令ごと。ほかの法令に固有の語はダミーに使わない）。
 */
export function makeChoices(hole, data, rng, count = 4) {
  if (hole.cat === "effect" && hole.forms) return shuffle(unique(Object.values(hole.forms)), rng);
  const answer = hole.answer;
  const key = normalizeAnswer(answer);
  const sets = (data.confusionSets ?? []).filter((s) => s.cat === hole.cat && s.items.includes(answer));
  const fromSets = shuffle(unique(sets.flatMap((s) => s.items)), rng);
  const fromPool = shuffle(data.pools?.[hole.cat] ?? [], rng);
  const smallSet = sets.length > 0 && ["timing", "parenEnd"].includes(hole.cat);
  const want = smallSet ? Math.min(count, unique(sets.flatMap((s) => s.items)).length) : count;
  const dummies = [];
  for (const w of [...fromSets, ...(smallSet ? [] : fromPool)]) {
    if (dummies.length >= want - 1) break;
    if (normalizeAnswer(w) === key || dummies.some((d) => normalizeAnswer(d) === normalizeAnswer(w))) continue;
    dummies.push(w);
  }
  return shuffle([answer, ...dummies], rng);
}

const unique = (list) => [...new Set(list)];

// ---------------------------------------------------------------- 並べ替え

/** チップの文字列（開始位置の配列とブロックの終わりから）。 */
export function chipTexts(text, starts, end) {
  return starts.map((s, i) => text.slice(s, starts[i + 1] ?? end));
}

/** チップを並べ替える。正解と同じ並び（文字列の並びで比べる）にならないようにする。2 枚なら入れ替える。 */
export function shuffleChips(texts, rng) {
  const order = texts.map((_, i) => i);
  if (texts.length < 2) return order;
  if (texts.length === 2) return texts[0] === texts[1] ? order : [1, 0];
  if (new Set(texts).size === 1) return order;          // すべて同じ文字なら並べ替えようがない
  for (let tries = 0; tries < 100; tries++) {
    const s = shuffle(order, rng);
    if (s.some((i, k) => texts[i] !== texts[k])) return s;
  }
  return [...order.slice(1), order[0]];
}

/** 採点：置いたチップの文字列の並びが正解と同じなら正解（同じ文字のチップは入れ替わっていてもよい）。 */
export function isCorrectOrder(placedTexts, correctTexts) {
  return placedTexts.length === correctTexts.length && placedTexts.every((t, i) => t === correctTexts[i]);
}
