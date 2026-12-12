// 週次レポートと、学習管理アプリ用の JSON（設計書 7 章）。画面に依存しないので node でテストできる。
//   - 週は月曜〜日曜。解答がどの週に入るかは、解答日時（answeredAt）の先頭 10 文字＝端末の日付で決める
//   - 画面を開いたときの週：今日が日曜ならその週、月〜土なら直前に終わった週（学習管理アプリと同じ）
//   - 解答数・正解数は選択式・入力式・並べ替え。自己採点は ○△× の件数で別に数える
//   - 苦手な条文：その週の誤答（自動採点の不正解＋自己採点の×。△は含めない）が 2 回以上の条
//   - カテゴリ別の正答率（設計書 9.1 の 2）はテキストにだけ入れる。学習管理アプリ用の JSON は version 1 のまま変えない

import { categoryTextLines } from "./category.js";
import { addDays } from "./srs.js";

export const WEEKLY_TYPE = "joubun-anaume-weekly";
export const WEEKLY_VERSION = 1;
export const SCHEDULE_APP_URL = "https://claude.ai/artifact/EvF5NvbHTx4GQoF6qaCCrM";
export const WEAK_MIN_WRONG = 2;
export const TEXT_TOP = 10;
const SCORED_MODES = ["choice", "input", "order"];
const MODE_LABELS = { choice: "選択式", input: "入力式", order: "並べ替え" };
const WEEKDAYS = "日月火水木金土";

/** 曜日（0＝日曜 … 6＝土曜）。date は "YYYY-MM-DD"。 */
export function weekday(date) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** その日を含む週の月曜日。 */
export const mondayOf = (date) => addDays(date, -((weekday(date) + 6) % 7));

/** 画面を開いたときに表示する週の月曜日。 */
export const defaultWeekStart = (today) => (weekday(today) === 0 ? mondayOf(today) : addDays(mondayOf(today), -7));

/** 週の日曜日。 */
export const weekEnd = (start) => addDays(start, 6);

/** 条番号（48_3）→ 学習管理アプリの条文ID（48-3）。 */
export const articleId = (num) => String(num).replace(/_/g, "-");

/** 条文データにない条のときの表示名（48_3 → 48条の3）。 */
export function articleLabelOf(num) {
  const [head, ...rest] = String(num).split("_");
  return `${head}条${rest.map((x) => `の${x}`).join("")}`;
}

/**
 * 条文データの条の一覧（"法令名|条番号" → { title, label, caption, order, lawKey, lawTitle }）。
 * data は全法令をまとめたもの（data.js の makeLibrary。条に lawTitle がある）か、1 つの法令の条文データ。
 */
export function articleIndexOf(data) {
  return new Map(data.articles.map((a, order) => {
    const law = a.lawTitle ?? data.law.title;
    return [`${law}|${a.num}`, { title: a.title, label: a.label, caption: a.caption ?? "", order, lawKey: a.lawKey ?? null, lawTitle: law }];
  }));
}

export const inWeek = (attempt, start, end) => {
  const day = String(attempt.answeredAt ?? "").slice(0, 10);
  return day >= start && day <= end;
};

/** 誤答か（自動採点の不正解、または自己採点の ×）。 */
const isWrong = (a) => (a.mode === "self" ? a.self === "x" : a.correct === false);

/**
 * 1 週間の集計を、学習管理アプリ用の JSON の形（設計書 7.2）で返す。
 *   attempts：解答の記録（ほかの週の分が混ざっていてもよい）
 *   start：週の月曜日、articles：articleIndexOf の戻り値、generatedAt：作った日時（時差付き）
 */
export function buildWeekly(attempts, start, articles, generatedAt) {
  const end = weekEnd(start);
  const rows = attempts.filter((a) => inWeek(a, start, end))
    .sort((a, b) => String(a.answeredAt).localeCompare(String(b.answeredAt)));
  const byMode = Object.fromEntries(SCORED_MODES.map((m) => [m, { answered: 0, correct: 0 }]));
  byMode.self = { o: 0, d: 0, x: 0 };
  const revisions = {};
  const sessions = new Set();
  const perArticle = new Map();
  for (const a of rows) {
    if (a.sessionId) sessions.add(a.sessionId);
    if (a.law && a.revisionId) revisions[a.law] = a.revisionId;     // 日時の順に上書き → 最後に使った版
    if (a.mode === "self") {
      if (a.self in byMode.self) byMode.self[a.self] += 1;
    } else if (byMode[a.mode]) {
      byMode[a.mode].answered += 1;
      if (a.correct === true) byMode[a.mode].correct += 1;
    }
    const key = `${a.law}|${a.articleNum}`;
    const article = perArticle.get(key) ?? { law: a.law, num: a.articleNum, wrong: 0, answered: 0 };
    article.answered += 1;
    if (isWrong(a)) article.wrong += 1;
    perArticle.set(key, article);
  }
  const order = (x) => articles.get(`${x.law}|${x.num}`)?.order ?? Number.MAX_SAFE_INTEGER;
  const weak = [...perArticle.values()].filter((x) => x.wrong >= WEAK_MIN_WRONG)
    .sort((x, y) => y.wrong - x.wrong || y.wrong / y.answered - x.wrong / x.answered || order(x) - order(y)
      || String(x.law).localeCompare(String(y.law)) || String(x.num).localeCompare(String(y.num), "ja", { numeric: true }));
  const sum = (key) => SCORED_MODES.reduce((n, m) => n + byMode[m][key], 0);
  return {
    type: WEEKLY_TYPE,
    version: WEEKLY_VERSION,
    week_start: start,
    week_end: end,
    generated_at: generatedAt,
    law_revision_ids: revisions,
    summary: { sessions: sessions.size, answered: sum("answered"), correct: sum("correct"), by_mode: byMode },
    weak_articles: weak.map((x) => ({
      law: x.law,
      article_id: articleId(x.num),
      label: articles.get(`${x.law}|${x.num}`)?.title ?? articleLabelOf(x.num),
      wrong: x.wrong,
      answered: x.answered,
    })),
  };
}

/** 「2026-12-07（月）」。 */
export const dayLabel = (date) => `${date}（${WEEKDAYS[weekday(date)]}）`;

const percent = (correct, answered) => (answered ? `${Math.round((correct / answered) * 100)}%` : "—");

/**
 * テキストの週次レポート（コピーして使う）。report は buildWeekly の戻り値。
 * laws は いまの条文データの law（法令名・改正ID・施行日）の配列（施行日を出すため。1 つなら配列でなくてもよい）。
 * categories：その週のカテゴリ別の数（全法令の合計。{ カテゴリ → 数 }。category.js）。なければ入れない。
 */
export function weeklyText(report, articles, laws, categories = null) {
  const current = Array.isArray(laws) ? laws : [laws];
  const s = report.summary;
  const lines = [
    "条文穴埋め 週次レポート",
    `期間：${dayLabel(report.week_start)} 〜 ${dayLabel(report.week_end)}`,
  ];
  const revisions = Object.entries(report.law_revision_ids);
  for (const [title, revisionId] of revisions) {
    const law = current.find((x) => x.title === title && x.revisionId === revisionId);
    const date = law ? `施行日 ${law.enforcementDate} の版、` : "";
    lines.push(`条文データ：${title}（${date}改正ID ${revisionId}）`);
  }
  const self = s.by_mode.self;
  const selfCount = self.o + self.d + self.x;
  if (s.answered + selfCount === 0) {
    lines.push("", "この週の解答はありません。");
    return lines.join("\n");
  }
  lines.push("",
    `解答数：${s.answered}問　正解：${s.correct}問　正答率：${percent(s.correct, s.answered)}`,
    "（選択式・入力式・並べ替えの合計。自己採点は別に数えます）");
  for (const mode of SCORED_MODES) {
    const m = s.by_mode[mode];
    if (m.answered) lines.push(`・${MODE_LABELS[mode]}：${m.answered}問中 ${m.correct}問正解（${percent(m.correct, m.answered)}）`);
  }
  if (selfCount) lines.push(`・自己採点：○${self.o}　△${self.d}　×${self.x}`);
  lines.push(`セッション：${s.sessions}回`);
  const catLines = categories ? categoryTextLines(categories) : [];
  if (catLines.length) lines.push("", ...catLines);
  lines.push("", `この週の苦手条文トップ${TEXT_TOP}（誤答${WEAK_MIN_WRONG}回以上）`);
  const top = report.weak_articles.slice(0, TEXT_TOP);
  if (!top.length) lines.push(`誤答が${WEAK_MIN_WRONG}回以上の条文はありません。`);
  top.forEach((w, i) => {
    const info = articles.get(`${w.law}|${w.article_id.replace(/-/g, "_")}`);
    const name = `${info?.label ?? w.label}${info?.caption ?? ""}`;
    lines.push(`${i + 1}. ${w.law} ${name}　誤答${w.wrong}／解答${w.answered}`);
  });
  return lines.join("\n");
}
