// 画面「ホーム」「出題の設定」「結果」「設定・データ」。

import * as db from "./db.js";
import { BLOCK_KIND_NAMES, HOLE_CAT_NAMES, LOC_NAMES, PAREN_KIND_NAMES, withLaw } from "./data.js";
import { categoryRows, ratePercent, sumTables } from "./category.js";
import {
  BLOCK_KINDS, COUNT_CHOICES, DEFAULT_LAWS, MAX_PRESETS, MODES, NEW_MIN_CHOICES, WORD_CATS, defaultSettings, presetToSettings, putPreset,
  upgradeSettings,
} from "./quiz.js";
import { isGood } from "./quiz-screen.js";
import {
  candidatesFor, currentSession, indexData, isResumable, isoWithOffset, loadCards, loadPresets, loadSettings, questionsDone,
  reviewStatus, savePresets, saveSettings, startSession,
} from "./session.js";
import { INTERVALS, RANGES, daysBetween, localDate, maxQuestions, newMinOf } from "./srs.js";
import { loadArticleStats, loadCategoryStats, statsRows } from "./stats.js";
import {
  BACKUP_ACCEPT, STORE_NAMES, backupFileName, backupStatus, buildBackup, shareableFile, storesToRestore, validateBackup,
  withBackupTime,
} from "./backup.js";
import { persistence, requestPersistenceAgain, usageMB } from "./storage.js";
import { appBar, h, present } from "./ui.js";
import { appVersion, updateNotice, updateStatus } from "./update.js";
import { weakArticleList } from "./weak.js";
import { articleIndexOf } from "./weekly.js";

/** 文字サイズの設定を画面に反映する。 */
export function applyFontSize(settings) {
  document.documentElement.dataset.fontSize = settings.fontSize;
}

/** 法域で選んでいる法令（lib.laws の要素の配列）。 */
const chosenLaws = (lib, s) => lib.laws.filter((x) => s.laws?.[x.key]);

/** 法域が既定（特許法だけ）か。既定のときは、ホームの要約に法域を出さない（いままでと同じ表示）。 */
const defaultLawChoice = (lib, s) => {
  const keys = chosenLaws(lib, s).map((x) => x.key);
  return keys.length === DEFAULT_LAWS.length && DEFAULT_LAWS.every((k) => keys.includes(k));
};

/**
 * 設定の要約（ホームのボタンの下の小さい字）。showLaw：法域を常に出す（プリセット。設計書 9.1 の 3）。
 * いまの設定のボタンは、法域が既定（特許法だけ）でないときだけ出す。
 */
function settingsSummary(lib, s, { showLaw = false } = {}) {
  const laws = chosenLaws(lib, s);
  const range = s.range ?? "normal";
  const parts = [];
  if (showLaw || !defaultLawChoice(lib, s)) parts.push(laws.length ? laws.map((x) => x.title).join("・") : "法域なし");
  parts.push(MODES[s.mode], s.multi ? "複数穴" : "1問1穴");
  if (s.skeleton) parts.push("骨格読み");
  if (range !== "normal") parts.push(RANGES[s.range]);
  else if (newMinOf(s, s.count) > 0) parts.push(`新しい穴を最低${newMinOf(s, s.count)}問`);
  if (s.jun === false) parts.push("準用規定を除く");
  const ranges = laws.filter((x) => (s.articleRanges?.[x.key] ?? "").trim());
  for (const x of ranges) parts.push(`範囲 ${laws.length > 1 ? `${x.title} ` : ""}${s.articleRanges[x.key].trim()}`);
  return parts.join("・");
}

/** 法域で外している法令の、期限の来た復習（「（実用新案法 5件は法域で外しています）」。設計書 8.1 の 3）。 */
function excludedDueText(lib, settings, status) {
  const out = lib.laws.filter((x) => !settings.laws?.[x.key] && status.dueByLaw[x.title] > 0)
    .map((x) => `${x.title} ${status.dueByLaw[x.title]}件`);
  return out.length ? `（${out.join("・")}は法域で外しています）` : null;
}

const NO_QUESTION_TEXT = {
  due: "いまの出題の形・設定で出せる、期限の来た復習はありません。",
  weak: "苦手な穴（最後に×・△だった穴など）は、いまの設定ではありません。",
  weakArticles: "苦手条文がないか、いまの出題の形・絞り込みで出せる穴がありません。",
  normal: "この設定で出題できる穴がありません（解いたことのない穴が残っていないか、絞り込みが狭すぎます）。",
  noLaw: "法域が選ばれていません。「出題の設定」で、出題する法令を1つ以上選んでください。",
};

/**
 * 新しいセッションを始めて出題画面へ。box はお知らせを出す場所（div）。
 *   overrides：設定の一部を変える（今日の復習・苦手条文・同じ設定でもう一度）。targets：苦手条文の一覧で選んだ条
 *   - 途中のセッションがあれば、まず画面の中で確かめる（残りの問題が出なくなるため。設計書 5.1）
 *   - 出せる穴がなければ box に知らせる
 */
export async function begin(lib, box, overrides = {}, targets = null, force = false) {
  const current = await currentSession();
  if (!force && isResumable(current, lib)) {
    const rest = current.questions.length - questionsDone(current);
    box.replaceChildren(h("div", { class: "confirm-box", role: "status" },
      h("p", {}, `途中のセッション（${current.index + 1} / ${current.questions.length}問目）があります。`),
      h("p", { class: "small" }, `新しく始めると、残りの${rest}問は出題されません（答えた分の記録は残ります）。`),
      h("div", { class: "confirm-actions" },
        h("button", { class: "primary", onclick: () => begin(lib, box, overrides, targets, true) }, "新しく始める"),
        h("a", { class: "button", href: "#/quiz" }, "続きから"))));
    return;
  }
  const settings = await loadSettings();
  const session = await startSession(lib, settings, overrides, targets);
  if (!session) {
    const merged = { ...settings, ...upgradeSettings(overrides) };     // startSession と同じ設定で、出せなかった理由を選ぶ
    const range = merged.range ?? "normal";
    const noLaw = range !== "weakArticles" && chosenLaws(lib, merged).length === 0;
    box.replaceChildren(h("p", { class: "warn", role: "status" },
      noLaw ? NO_QUESTION_TEXT.noLaw : NO_QUESTION_TEXT[range] ?? NO_QUESTION_TEXT.normal));
    return;
  }
  location.hash = location.hash === "#/quiz" ? "#/quiz?" : "#/quiz";
}

/** この設定で出題できる問題の最大の数（設計書 5.1）。cards：穴ID → card の Map。 */
function maxFor(lib, settings, weakStates, cards) {
  const { eligible } = candidatesFor(lib, settings, weakStates);
  return maxQuestions(eligible, cards, settings, localDate());
}

/** ボタンの要約に添える「この設定では最大○問」（出せる問題が足りないときだけ）。 */
const maxNote = (max, count) => (max === 0 ? "・この設定では出題できる問題がありません" : max < count ? `・この設定では最大${max}問` : "");

// ---------------------------------------------------------------- ホーム

export async function renderHome(root, lib, flash = null) {
  const settings = await loadSettings();
  applyFontSize(settings);
  const session = await currentSession();
  const resumable = isResumable(session, lib);
  const status = await reviewStatus(lib, settings);
  const backup = await loadBackupState();
  const weakStates = await loadArticleStats();
  const weakCount = weakArticleList(weakStates.values(), articleIndexOf(lib)).length;
  const cardMap = new Map(status.cards.map((c) => [c.holeId, c]));
  const startNote = maxNote(maxFor(lib, settings, weakStates, cardMap), settings.count);
  // 保存した出題範囲（プリセット）：1 タップで始める（いまの出題の設定は変えない。設計書 9.1 の 3）
  const presetButtons = (await loadPresets()).map((p) => {
    const s = presetToSettings(p, settings.fontSize);
    return h("button", { class: "wide preset-start", onclick: () => begin(lib, message, p.settings) },
      `${p.name}（${s.count}問）`, h("small", {}, settingsSummary(lib, s, { showLaw: true }) + maxNote(maxFor(lib, s, weakStates, cardMap), s.count)));
  });
  const message = h("div", { class: "start-message" });
  const exportFromHome = async () => {
    const result = await exportRecords(lib);
    renderHome(root, lib, result);
  };
  const { changed, added } = await checkRevisions(lib);
  const excluded = excludedDueText(lib, settings, status);
  root.replaceChildren(
    appBar("条文穴埋め", null),
    h("main", { class: "home" },
      flash ? h("p", { class: `data-flash ${flash.ok ? "ok" : "ng"}`, role: "status" }, flash.text) : null,
      updateNotice(),
      changed.length ? h("p", { class: "home-notice", role: "status" },
        `条文データが新しい版になりました（${changed.map((x) => `${x.title} 施行日 ${x.law.enforcementDate}`).join("、")}）。`
        + "改正で穴がなくなった学習履歴は「設定・データ」で確かめられます。") : null,
      added.length ? h("p", { class: "home-notice", role: "status" },
        `${added.map((x) => x.title).join("・")}の条文を追加しました。「出題の設定」の「法域」で選ぶと出題されます。`) : null,
      h("p", { class: "home-law" }, ...lib.laws.flatMap((x, i) => [i ? h("br") : null,
        `${x.title}　施行日 ${x.law.enforcementDate} の版`]).filter(Boolean)),
      db.persistent ? null : h("p", { class: "warn" }, "このブラウザでは学習記録を保存できません（プライベートブラウズなど）。画面を閉じると記録が消えます。"),
      h("div", { class: "home-review" },
        h("p", { class: "home-due" }, "今日の復習 ", h("strong", {}, `${status.due}`), " 件"),
        excluded ? h("p", { class: "muted small home-excluded" }, excluded) : null,
        h("p", { class: "muted small" }, `これまでに解いた穴 ${status.learned} か所`),
        backup.records > 0 ? h("p", { class: "muted small" }, `最終バックアップ：${lastBackupText(backup)}`) : null),
      backupNotice(backup, exportFromHome),
      message,
      h("div", { class: "home-actions" },
        resumable ? h("a", { class: "button primary wide", href: "#/quiz" },
          `続きから（${session.index + 1} / ${session.questions.length}問目）`) : null,
        status.due > 0 ? h("button", { class: resumable ? "wide" : "primary wide", onclick: () => begin(lib, message, { range: "due" }) },
          "今日の復習をする", h("small", {}, `${MODES[settings.mode]}・期限の来た穴を最大${settings.count}問`)) : null,
        h("button", { class: resumable || status.due > 0 ? "wide" : "primary wide", onclick: () => begin(lib, message) },
          `${settings.count}問を始める`, h("small", {}, settingsSummary(lib, settings) + startNote)),
        ...presetButtons,
        h("a", { class: "button wide", href: "#/setup" }, "出題の設定"),
        h("a", { class: "button wide", href: "#/weak" }, `苦手条文（${weakCount}条）`),
        h("a", { class: "button wide", href: "#/weekly" }, "週次レポート"),
        h("a", { class: "button wide", href: "#/data" }, "設定・データ"),
        h("a", { class: "button wide", href: "#/view/1" }, "条文閲覧（判別結果と穴の確認）"))),
  );
}

/**
 * 条文データの版が変わった法令と、新しく足した法令（ホームに 1 回だけ知らせる。設計書 6.1・8.1）。
 * 見た版は設定 seenRevisions（法令名 → 改正ID）に入れる。法令が 1 つだったころの seenRevision（特許法の改正ID）も読む。
 * まだ何も見ていない（初めて開いた）ときは、何も知らせない。
 */
async function checkRevisions(lib) {
  const old = await db.getSetting("seenRevision");
  const seen = (await db.getSetting("seenRevisions")) ?? (old ? { [lib.laws[0].title]: old } : {});
  const first = Object.keys(seen).length === 0;
  const changed = first ? [] : lib.laws.filter((x) => seen[x.title] && seen[x.title] !== x.law.revisionId);
  const added = first ? [] : lib.laws.filter((x) => !seen[x.title]);
  const now = Object.fromEntries(lib.laws.map((x) => [x.title, x.law.revisionId]));
  if (lib.laws.some((x) => seen[x.title] !== now[x.title])) await db.setSetting("seenRevisions", { ...seen, ...now });
  return { changed, added };
}

// ---------------------------------------------------------------- 出題の設定

/** 条文の範囲の入力欄の例（法令ごと）。 */
const RANGE_EXAMPLES = { patent: "例：29〜39、68、48の3（空欄ならすべて）", utility: "例：1〜14、37（空欄ならすべて）" };

export async function renderSetup(root, lib) {
  let settings = await loadSettings();
  applyFontSize(settings);
  const cards = await loadCards();
  const weakStates = await loadArticleStats();
  const today = localDate();
  const holeCount = h("p", { class: "setup-count", role: "status" });
  const rangeErrors = new Map();           // 法令の key → 条文の範囲の読めなかった部分を出す場所
  const lawError = h("p", { class: "warn small" });
  const startBox = h("div", { class: "start-message" });
  const startButton = h("button", { class: "primary wide", onclick: () => begin(lib, startBox) });
  const several = lib.laws.length > 1;
  let presets = await loadPresets();
  const presetBox = h("div", { class: "preset-message" });     // プリセットの上書き・削除の確認と、お知らせを出す場所
  const presetName = h("input", { type: "text", class: "answer-input", maxlength: 30, placeholder: "名前（例：実用新案法の準用）",
    "aria-label": "保存する名前" });

  // 出題できる最大の問題数を、その場で表示する（設計書 5.1）
  const update = () => {
    const { eligible, errors } = candidatesFor(lib, settings, weakStates);
    const groups = new Set(eligible.map((e) => e.hole.group));
    const max = maxQuestions(eligible, cards, settings, today);
    holeCount.replaceChildren(...present([
      h("strong", {}, `この条件で出題できるのは最大 ${max} 問`),
      max > 0 && max < settings.count
        ? h("span", { class: "setup-short" }, `設定の${settings.count}問に届かないため、${max}問で終わります`) : null,
      h("span", {}, `（穴 ${eligible.length.toLocaleString()} か所・語 ${groups.size.toLocaleString()} 種類）`),
    ]));
    startButton.textContent = max > 0 ? `この設定で${Math.min(settings.count, max)}問` : "この設定では出題できません";
    startButton.disabled = max === 0;
    startBox.replaceChildren();
    for (const [key, el] of rangeErrors) {
      const parts = errors.find((x) => x.key === key)?.parts ?? [];
      el.textContent = parts.length ? `条文の範囲で読めなかった部分：${parts.join("、")}` : "";
    }
    lawError.textContent = chosenLaws(lib, settings).length || settings.range === "weakArticles"
      ? "" : "法域を1つ以上選んでください。";
    saveSettings(settings);
    applyFontSize(settings);
  };

  const radio = (name, value, label, current, onchange) => h("label", { class: "opt" },
    h("input", { type: "radio", name, value, checked: current === value, onchange: () => { onchange(value); update(); render(); } }),
    label);
  const check = (obj, key, label, extra = null) => h("label", { class: "opt" },
    h("input", { type: "checkbox", checked: !!obj[key], onchange: (e) => { obj[key] = e.target.checked; update(); } }),
    label, extra);

  // 条文の範囲は法令ごとの欄（法域で選んだ法令だけ表示する。設計書 8.1 の 3）
  const rangeInputs = () => {
    rangeErrors.clear();
    const shown = chosenLaws(lib, settings);
    if (!shown.length) return [h("p", { class: "muted small" }, "法域を選ぶと、ここで法令ごとに条文の範囲を指定できます。")];
    return shown.flatMap((x) => {
      const error = h("p", { class: "warn small" });
      rangeErrors.set(x.key, error);
      const label = several ? `${x.title}の条文の範囲` : "条文の範囲";
      return [
        several ? h("p", { class: "range-label small" }, label) : null,
        h("input", { type: "text", class: "answer-input", value: settings.articleRanges[x.key] ?? "", "aria-label": label,
          placeholder: RANGE_EXAMPLES[x.key] ?? "例：1〜10、15（空欄ならすべて）",
          oninput: (e) => { settings.articleRanges[x.key] = e.target.value; update(); } }),
        error,
      ].filter(Boolean);
    });
  };

  // ---- 保存した出題範囲（プリセット。設計書 9.1 の 3）
  const notice = (text, ok = true) => presetBox.replaceChildren(h("p", { class: `small ${ok ? "preset-ok" : "warn"}`, role: "status" }, text));
  const confirmBox = (text, label, onYes) => presetBox.replaceChildren(h("div", { class: "confirm-box", role: "status" },
    h("p", {}, text),
    h("div", { class: "confirm-actions" },
      h("button", { class: "primary", onclick: onYes }, label),
      h("button", { onclick: () => presetBox.replaceChildren() }, "やめる"))));
  const storePresets = async (next, text) => {
    presets = next;
    await savePresets(presets);
    render();
    notice(text);
  };
  const savePreset = () => {
    const name = presetName.value.trim();
    const result = putPreset(presets, name, settings);
    if (result.error) return notice(result.error, false);
    if (!result.replaced) return storePresets(result.presets, `「${name}」として保存しました。ホームにボタンが出ます。`);
    confirmBox(`「${name}」はもうあります。いまの設定で上書きしますか？`, "上書きする",
      () => storePresets(putPreset(presets, name, settings).presets, `「${name}」を上書きしました。`));
  };
  const presetSection = () => h("fieldset", {}, h("legend", {}, "保存した出題範囲"),
    presets.length
      ? h("ul", { class: "preset-list" }, presets.map((p) => h("li", {},
        h("p", { class: "preset-name" }, h("strong", {}, p.name), " ",
          h("span", { class: "muted small" }, `${presetToSettings(p).count}問・`
            + settingsSummary(lib, presetToSettings(p, settings.fontSize), { showLaw: true }))),
        h("div", { class: "preset-actions" },
          h("button", { onclick: () => {
            settings = presetToSettings(p, settings.fontSize);
            presetName.value = p.name;
            render();
            notice(`「${p.name}」を呼び出しました（いまの出題の設定が、この内容に変わりました）。`);
          } }, "呼び出す"),
          h("button", { class: "danger-outline", onclick: () => confirmBox(`「${p.name}」を削除しますか？`, "削除する",
            () => storePresets(presets.filter((x) => x !== p), `「${p.name}」を削除しました。`)) }, "削除")))))
      : h("p", { class: "muted small" }, "まだありません。下の設定を決めてから、名前を付けて保存できます。"),
    h("div", { class: "preset-save" }, presetName,
      h("button", { onclick: savePreset }, "名前を付けて保存")),
    h("p", { class: "muted small" }, `問題数・法域・条文の範囲を含む、この画面の設定一式を保存します（文字の大きさは除く。最大${MAX_PRESETS}件）。`
      + "保存したものはホームにボタンで並び、1 回押すと始まります。"),
    presetBox);

  const render = () => {
    const isWord = settings.mode === "choice" || settings.mode === "input" || settings.mode === "self";
    const isBlock = settings.mode === "order" || settings.mode === "self";
    root.replaceChildren(
      appBar("出題の設定", "#/"),
      h("main", { class: "setup" },
        presetSection(),
        several ? h("fieldset", {}, h("legend", {}, "法域"),
          h("div", { class: "opt-grid" }, ...lib.laws.map((x) => h("label", { class: "opt" },
            h("input", { type: "checkbox", checked: !!settings.laws[x.key],
              onchange: (e) => { settings.laws[x.key] = e.target.checked; update(); render(); } }),
            x.title))),
          h("p", { class: "muted small" }, "複数選ぶと、選んだ法令の穴をまとめて出題します（穴の多い特許法が多めに出ます）。"
            + "今日の復習も、選んだ法令の分だけ出します。"),
          settings.range === "weakArticles"
            ? h("p", { class: "muted small" }, "苦手条文のときは、法域は使いません（対象は苦手条文の一覧です）。") : null,
          lawError) : null,
        h("fieldset", {}, h("legend", {}, "出題の形"),
          ...Object.entries(MODES).map(([k, label]) => radio("mode", k, label, settings.mode, (v) => { settings.mode = v; }))),
        h("fieldset", {}, h("legend", {}, "1回の問題数"),
          h("select", { class: "count-select", "aria-label": "1回の問題数",
            onchange: (e) => { settings.count = Number(e.target.value); update(); render(); } },
          ...COUNT_CHOICES.map((n) => h("option", { value: n, selected: n === settings.count }, `${n}問`))),
          h("p", { class: "muted small" }, "1セッションで同じ語は1回までなので、出せる問題が足りないときは、出せる数で終わります。")),
        h("fieldset", {}, h("legend", {}, "出題の範囲"),
          ...Object.entries(RANGES).map(([k, label]) => radio("range", k, label, settings.range ?? "normal", (v) => { settings.range = v; })),
          (settings.range ?? "normal") === "normal" ? h("label", { class: "opt new-min" }, "新しい穴を最低",
            h("select", { class: "count-select", "aria-label": "新しい穴を最低何問出すか",
              onchange: (e) => { settings.newMin = Number(e.target.value); update(); } },
            ...NEW_MIN_CHOICES.filter((n) => n <= settings.count || n === settings.newMin).map((n) => h("option",
              { value: n, selected: n === settings.newMin }, n === 0 ? "0問（今までどおり）" : `${n}問`))),
            settings.newMin > settings.count ? h("small", { class: "muted" }, `（問題数の${settings.count}問まで）`) : null) : null,
          h("p", { class: "muted small" }, "「復習＋新しい穴」は、期限の来た復習を先に出し、残りを解いたことのない穴で埋めます。"
            + "「新しい穴を最低○問」を選ぶと、復習がたまっていても、その数だけ新しい穴を出します（出せなかった復習は、期限のまま翌日以降に出ます）。"
            + "苦手な穴（穴単位）は、最後に×か△だった穴と、×が2回以上ある穴で、その穴だけを出します。"
            + "苦手条文（条文単位）は、これまでの誤答が2回以上の条文で、正解済みの穴も含めて条文ごとに出します"
            + "（3回続けて正解すると卒業。一覧はホームの「苦手条文」）。")),
        h("fieldset", {}, h("legend", {}, "1問の穴"),
          radio("multi", "one", "1つ", settings.multi ? "many" : "one", () => { settings.multi = false; }),
          radio("multi", "many", "複数（同じ条文から最大3つ）", settings.multi ? "many" : "one", () => { settings.multi = true; })),
        settings.mode === "order" ? h("fieldset", {}, h("legend", {}, "並べ替えのチップ"),
          radio("gran", "phrase", "句（標準）", settings.granularity, (v) => { settings.granularity = v; }),
          radio("gran", "bunsetsu", "文節（細かい）", settings.granularity, (v) => { settings.granularity = v; })) : null,
        h("fieldset", {}, h("legend", {}, "かっこ書き"),
          check(settings, "skeleton", "骨格読み（かっこ書きを隠し、かっこ書きの中の穴は出さない）"),
          radio("pscope", "all", "かっこ書きの中と外の両方", settings.parenScope, (v) => { settings.parenScope = v; }),
          radio("pscope", "outside", "かっこ書きの外だけ", settings.parenScope, (v) => { settings.parenScope = v; }),
          radio("pscope", "inside", "かっこ書きの中だけ", settings.parenScope, (v) => { settings.parenScope = v; }),
          h("p", { class: "muted small" }, "かっこ書きの分類（中の穴とかっこ書きのブロック穴に使う）"),
          h("div", { class: "opt-grid" }, ...Object.entries(PAREN_KIND_NAMES).map(([k, n]) => check(settings.parenKinds, k, n)))),
        h("fieldset", {}, h("legend", {}, "所在"),
          h("div", { class: "opt-grid" }, ...Object.entries(LOC_NAMES).map(([k, n]) => check(settings.locs, k, n)))),
        isWord ? h("fieldset", {}, h("legend", {}, "語句穴のカテゴリ"),
          h("div", { class: "opt-grid" }, ...WORD_CATS.map((k) => check(settings.cats, k, HOLE_CAT_NAMES[k],
            k === "ref" ? h("small", { class: "muted" }, "（既定では出さない）") : null)))) : null,
        isBlock ? h("fieldset", {}, h("legend", {}, "ブロック穴"),
          h("div", { class: "opt-grid" }, ...BLOCK_KINDS.map((k) => check(settings.blocks, k, BLOCK_KIND_NAMES[k])))) : null,
        h("fieldset", {}, h("legend", {}, "準用規定"),
          check(settings, "jun", "準用規定の条文も出す"),
          h("p", { class: "muted small" }, "準用規定は、本文が「…準用する。」で終わる項・号です（出題画面に「準用」の印が付きます）。"
            + "穴のほとんどは条番号で、条番号は既定では出しません。")),
        h("fieldset", {}, h("legend", {}, "条文の範囲"),
          ...rangeInputs(),
          h("p", { class: "muted small" }, "「29-39」は範囲、「48-3」は48条の3として読みます。"),
          settings.range === "weakArticles"
            ? h("p", { class: "muted small" }, "苦手条文のときは、条文の範囲は使いません（対象は苦手条文の一覧です）。") : null),
        h("fieldset", {}, h("legend", {}, "文字の大きさ"),
          radio("font", "small", "小", settings.fontSize, (v) => { settings.fontSize = v; }),
          radio("font", "medium", "中", settings.fontSize, (v) => { settings.fontSize = v; }),
          radio("font", "large", "大", settings.fontSize, (v) => { settings.fontSize = v; })),
        h("p", { class: "muted small" }, "カテゴリの比重（どのカテゴリをどれくらい出すか）は設計書5章の既定値を使います。"),
        h("button", { class: "link", onclick: () => { settings = defaultSettings(); update(); render(); } }, "既定に戻す")),
      h("footer", { class: "answer-bar" }, startBox, holeCount, startButton),
    );
    update();
  };
  render();
}

// ---------------------------------------------------------------- 結果

export async function renderResult(root, lib) {
  const session = await currentSession();
  if (!session) {
    location.hash = "#/";
    return;
  }
  const { units, holes } = indexData(lib);
  const answers = session.answers;
  const scored = answers.filter((a) => !a.self);
  const correct = scored.filter((a) => a.correct).length;
  const selfCounts = { o: 0, d: 0, x: 0 };
  for (const a of answers) if (a.self) selfCounts[a.self] += 1;
  const summary = session.settings.mode === "self"
    ? `○ ${selfCounts.o}　△ ${selfCounts.d}　× ${selfCounts.x}`
    : `${scored.length}問中 ${correct}問 正解`;

  // 出せる問題が足りなかったとき・「ここまでで終える」で終えたとき（設計書 5.1）
  const done = questionsDone(session);
  const note = session.endedEarly
    ? `${done}問で終えました（残りの${session.questions.length - done}問は出題していません）。`
    : session.size && session.questions.length < session.size
      ? `出題できる問題がなくなったため、${session.questions.length}問で終了しました。` : null;
  // 「同じ設定でもう○問」：このセッションと同じ設定（苦手条文で選んだ条も同じ）。以前のセッションは、いまの設定
  const request = session.request;
  const count = request?.settings?.count ?? (await loadSettings()).count;
  const startBox = h("div", { class: "start-message" });
  const summaryEl = h("p", { class: "result-summary" }, summary);
  root.replaceChildren(
    appBar("結果", "#/"),
    h("main", { class: "result" },
      note ? h("p", { class: "result-note", role: "status" }, note) : null,
      summaryEl,
      h("ol", { class: "result-list" }, answers.map((a) => {
        const hole = holes.get(a.holeId);
        const info = units.get(session.questions[a.q].unitId);
        if (!hole || !info) return h("li", {}, "（この穴は条文データにありません）");
        return h("li", { class: isGood(a) ? "good" : "bad" },
          h("p", { class: "result-head" },
            h("span", { class: "mark" }, a.self ? { o: "○", d: "△", x: "×" }[a.self] : a.correct ? "○" : "×"), " ",
            h("strong", {}, withLaw(info.article, info.unit.ref)), " ",
            h("span", { class: "muted" }, hole.type === "block" ? BLOCK_KIND_NAMES[hole.kind] : HOLE_CAT_NAMES[hole.cat])),
          h("p", { class: "result-text" }, sentenceWithHole(info.unit, hole)),
          !isGood(a) && a.given && !a.self ? h("p", { class: "muted small" }, `あなたの答え：${a.given}`) : null,
          a.nextDue ? h("p", { class: "result-next small" }, `次の復習：${dueLabel(a.nextDue)}（段階 ${a.stage}）`) : null);
      }))),
    h("footer", { class: "answer-bar" },
      startBox,
      h("button", { class: "primary wide", onclick: () => begin(lib, startBox, request?.settings ?? {}, request?.targets ?? null) },
        `同じ設定でもう${count}問`),
      h("a", { class: "button wide", href: "#/" }, "ホームへ")),
  );
}

/** 次の復習日の表示（例：12月9日（3日後））。 */
function dueLabel(due) {
  const [, m, d] = due.split("-").map(Number);
  const days = daysBetween(localDate(), due);
  return `${m}月${d}日（${days <= 0 ? "今日" : days === 1 ? "明日" : `${days}日後`}）`;
}

/** 穴を含む文を、穴の部分に印を付けて表示する。 */
function sentenceWithHole(unit, hole) {
  const s = unit.sentences.find((x) => x.start <= hole.start && hole.start < x.end) ?? { start: 0, end: unit.text.length };
  return [unit.text.slice(s.start, hole.start), h("mark", {}, unit.text.slice(hole.start, hole.end)), unit.text.slice(hole.end, s.end)];
}

// ---------------------------------------------------------------- 設定・データ

export async function renderData(root, lib, flash = null) {
  const settings = await loadSettings();
  applyFontSize(settings);
  const status = await reviewStatus(lib);           // 全法令の分（法域に関係なく）
  const { holes } = indexData(lib);
  const live = status.cards.filter((c) => holes.has(c.holeId));
  const byStage = INTERVALS.map((days, i) => [i + 1, days, live.filter((c) => c.stage === i + 1).length]);
  const lawOrder = (c) => lib.laws.findIndex((x) => x.title === c.law);
  const orphans = [...status.orphans].sort((a, b) => lawOrder(a) - lawOrder(b)
    || (a.articleNum ?? "").localeCompare(b.articleNum ?? "", "ja", { numeric: true }));
  const row = (k, v) => [h("dt", {}, k), h("dd", {}, v)];
  const usage = await usageMB();
  const categories = await loadCategoryStats();
  // 期限の来た復習の法令ごとの内訳（法令が 2 つ以上あるとき）
  const dueDetail = lib.laws.length > 1 ? `（${lib.laws.map((x) => `${x.title} ${status.dueByLaw[x.title]}`).join("・")}）` : "";
  const lawRows = (law) => [
    ...row("法令", `${law.title}（${law.lawNum}）`),
    ...row("施行日", law.enforcementDate),
    ...row("改正ID", law.revisionId),
    ...row("基準日", law.baseDate ?? "指定なし（現行）"),
    ...row("取得日", String(law.fetchedAt).slice(0, 10)),
    ...row("生成日", String(law.builtAt).slice(0, 16).replace("T", " ")),
  ];

  root.replaceChildren(
    appBar("設定・データ", "#/"),
    h("main", { class: "data" },
      flash ? h("p", { class: `data-flash ${flash.ok ? "ok" : "ng"}`, role: "status" }, flash.text) : null,
      await recordsSection(root, lib),
      h("section", {}, h("h2", {}, "条文データの版"),
        ...lib.laws.map((x) => h("dl", { class: "data-list" }, ...lawRows(x.law))),
        h("dl", { class: "data-list" },
          row("出典", h("a", { href: "https://laws.e-gov.go.jp/", target: "_blank", rel: "noopener" }, "e-Gov法令検索（デジタル庁）")))),
      h("section", {}, h("h2", {}, "アプリの版"),
        updateStatus(),
        usage !== null ? h("dl", { class: "data-list" },
          row("使っている量", `約 ${usage} MB（条文データ・アプリのファイル・学習記録）`)) : null,
        appVersion ? null : h("p", { class: "muted small" }, "公開版の作り方と公開のしかたは README「公開（GitHub Pages）」を見てください。")),
      h("section", {}, h("h2", {}, "復習の状態"),
        h("dl", { class: "data-list" },
          row("今日の復習", `${status.due} 件${dueDetail}`),
          row("解いたことのある穴", `${status.learned} か所`),
          ...byStage.flatMap(([stage, days, n]) => row(`段階 ${stage}（${days}日ごと）`, `${n} か所`)))),
      h("section", {}, h("h2", {}, "カテゴリ別の正答率（これまでの合計）"),
        ...categorySection(lib, categories)),
      h("section", {}, h("h2", {}, `対応する穴がなくなった履歴（${orphans.length} 件）`),
        h("p", { class: "muted small" },
          "辞書の語を外したり、条文データを新しい版に取り直したりして、穴がなくなった学習履歴です。"
          + "削除せずに残しています（復習には出しません）。同じ穴がまた現れると、自動で元の履歴につながります。"),
        orphans.length
          ? h("ul", { class: "orphan-list" }, orphans.map((c) => h("li", {},
            h("p", { class: "orphan-head" }, h("strong", {}, `${c.law ?? ""} ${c.ref ?? c.unitId ?? ""}`), " ",
              h("span", { class: "muted" }, c.kind ? BLOCK_KIND_NAMES[c.kind] ?? c.kind : HOLE_CAT_NAMES[c.cat] ?? c.cat ?? "")),
            h("p", {}, c.answer ?? ""),
            h("p", { class: "muted small" },
              `最後に解いた日 ${String(c.lastAnsweredAt ?? "").slice(0, 10)}　段階 ${c.stage}　記録時の改正ID ${c.revisionId ?? "不明"}`))))
          : h("p", {}, "ありません。"))),
  );
}

// ---------------------------------------------------------------- カテゴリ別の正答率（設定・データ・週次レポート。設計書 9.1 の 2）

/** カテゴリ別の表（table：{ カテゴリ → 数 }）。解答がなければ null。 */
export function categoryTable(table) {
  const rows = categoryRows(table);
  if (!rows.length) return null;
  return h("table", { class: "cat-table" },
    h("thead", {}, h("tr", {}, h("th", {}, "カテゴリ"), h("th", {}, "正答率（正解／解答）"), h("th", {}, "自己採点 ○／△／×"))),
    h("tbody", {}, rows.map((r) => h("tr", {},
      h("th", { scope: "row" }, r.name),
      h("td", {}, r.answered ? `${ratePercent(r)}（${r.correct}／${r.answered}）` : "—"),
      h("td", {}, r.o + r.d + r.x ? `${r.o}／${r.d}／${r.x}` : "—")))));
}

/**
 * 全法令の合計の表と、法令ごとの内訳（タップで開く。法令が 2 つ以上あるとき）。
 * byLaw：Map（法令名 → { カテゴリ → 数 }）。
 */
export function categorySection(lib, byLaw) {
  const total = categoryTable(sumTables([...byLaw.values()]));
  if (!total) return [h("p", { class: "muted small" }, "まだ解答がありません。")];
  const titles = [...lib.laws.map((x) => x.title), ...[...byLaw.keys()].filter((t) => !lib.byTitle.has(t))];
  const details = lib.laws.length > 1 ? titles.filter((t) => byLaw.has(t)).map((t) => {
    const table = categoryTable(byLaw.get(t));
    return table ? h("details", { class: "cat-details" }, h("summary", {}, `${t}の内訳`), table) : null;
  }) : [];
  return [total, ...details.filter(Boolean),
    h("p", { class: "muted small" }, "正答率は選択式・入力式・並べ替えの合計です。自己採点は○△×の件数を別に出します。")];
}

// ---------------------------------------------------------------- 学習記録の管理（書き出し・読み込み・すべて消す）

async function recordsSection(root, lib) {
  const stores = Object.fromEntries(await Promise.all(STORE_NAMES.map(async (n) => [n, await db.getAll(n)])));
  const countText = (counts) => `解答の記録 ${counts.attempts} 件・復習の状態 ${counts.cards} か所・`
    + `出題中のセッション ${counts.sessions} 件・設定 ${counts.settings} 件`;
  const counts = Object.fromEntries(STORE_NAMES.map((n) => [n, stores[n].length]));
  const panel = h("div", { class: "records-panel" });          // 読み込み・消すときの確認を出す場所
  const done = (text, ok = true) => renderData(root, lib, { text, ok });
  const backup = await loadBackupState();
  const exportHere = async () => renderData(root, lib, await exportRecords(lib));
  const downloadHere = async () => renderData(root, lib, await exportRecords(lib, { share: false }));
  const shareable = canShareBackup();
  const askAgain = async () => {
    const granted = await requestPersistenceAgain();
    done(granted ? "「消されにくい保存」が許可されました。"
      : "許可されませんでした。ホーム画面に追加したアプリから開いて、もう一度お試しください。", !!granted);
  };

  // ---- 読み込み：ファイルを確かめ、件数を見せてから、いまの記録と置き換える
  const fileInput = h("input", { type: "file", accept: BACKUP_ACCEPT, class: "visually-hidden",
    "aria-label": "読み込むファイル", onchange: async (e) => {
      const file = e.target.files[0];
      e.target.value = "";
      if (!file) return;
      const result = validateBackup(await file.text());
      if (!result.ok) {
        panel.replaceChildren(h("div", { class: "confirm-box ng" }, h("p", {}, "このファイルは読み込めません。"),
          h("ul", {}, result.errors.map((x) => h("li", {}, x)))));
        return;
      }
      const sm = result.summary;
      // 書き出したときの条文データの版が、いまと違う法令があるか（法令の一覧のない古いファイルは特許法だけ）
      const otherVersion = sm.laws.some((x) => lib.byTitle.get(x.title)?.law.revisionId !== x.revisionId);
      panel.replaceChildren(h("div", { class: "confirm-box" },
        h("p", {}, h("strong", {}, file.name)),
        h("p", { class: "small" }, `書き出した日時 ${String(sm.exportedAt).slice(0, 16).replace("T", " ")}　${sm.law}`),
        h("p", {}, `このファイルの記録：${countText(sm.counts)}`),
        h("p", { class: "warn small" }, `いまの記録（${countText(counts)}）は消えて、このファイルの記録に置き換わります。`),
        otherVersion ? h("p", { class: "muted small" },
          "条文データの版が、書き出したときと違います。対応する穴がない記録は「対応する穴がなくなった履歴」として残ります。") : null,
        h("div", { class: "confirm-actions" },
          h("button", { class: "danger", onclick: async () => {
            // 集計（苦手条文）は書き出しファイルに入れていないので、読み込む解答の記録から作り直す
            await db.replaceStores({ ...storesToRestore(result.backup), stats: statsRows(result.backup.stores.attempts) });
            done(`読み込みました（${countText(sm.counts)}）。`);
          } }, "置き換えて読み込む"),
          h("button", { onclick: () => panel.replaceChildren() }, "やめる"))));
    } });

  // ---- すべて消す：件数を見せて確かめてから消す
  const confirmReset = () => {
    const resetSettings = h("input", { type: "checkbox" });
    panel.replaceChildren(h("div", { class: "confirm-box" },
      h("p", {}, h("strong", {}, "学習記録をすべて消します。")),
      h("p", {}, `消すもの：解答の記録 ${counts.attempts} 件・復習の状態 ${counts.cards} か所・出題中のセッション ${counts.sessions} 件`),
      h("label", { class: "opt" }, resetSettings, "出題の設定も既定に戻す"),
      h("p", { class: "warn small" }, "消した記録は元に戻せません。必要なら、先に「書き出す」でバックアップを取ってください。"),
      h("div", { class: "confirm-actions" },
        h("button", { class: "danger", onclick: async () => {
          await db.replaceStores({ attempts: [], cards: [], sessions: [], stats: [], ...(resetSettings.checked ? { settings: [] } : {}) });
          done(resetSettings.checked ? "学習記録と出題の設定を消しました。" : "学習記録を消しました（出題の設定は残しています）。");
        } }, "消す"),
        h("button", { onclick: () => panel.replaceChildren() }, "やめる"))));
  };

  return h("section", {}, h("h2", {}, "学習記録の管理"),
    h("p", { class: "small" }, `いまの記録：${countText(counts)}`),
    h("dl", { class: "data-list" },
      h("dt", {}, "最終バックアップ"), h("dd", {}, lastBackupText(backup)),
      h("dt", {}, "消されにくい保存"), h("dd", {}, PERSIST_TEXT[String(backup.persisted)])),
    backup.persisted === true ? null : h("p", { class: "muted small" },
      "Chrome では、ホーム画面に追加したアプリから開くと許可されやすくなります。"
      + `許可されていない間は、最後のバックアップから ${backup.limit} 日を過ぎるとホームでお知らせします（許可済みなら 7 日）。`),
    backup.persisted === false ? h("button", { class: "wide", onclick: askAgain }, "もう一度申請する") : null,
    backupNotice(backup),
    h("p", { class: "muted small" }, "学習記録はこのブラウザの中だけにあります。「消されにくい保存」でも、ブラウザのデータ削除・アンインストール・機種変更では消えるので、ときどき書き出してください。"),
    shareable ? h("p", { class: "muted small" }, "「書き出す」を押すと共有メニューが開きます。"
      + "Google ドライブなどを選ぶと、スマホをなくしても記録を戻せます（読み込むときは、そのファイルを選びます）。") : null,
    h("div", { class: "records-actions" },
      h("button", { onclick: exportHere }, "書き出す（バックアップ）"),
      shareable ? h("button", { class: "link", onclick: downloadHere }, "共有せずに、この端末に保存する（ダウンロード）") : null,
      h("button", { onclick: () => fileInput.click() }, "読み込む"),
      h("button", { class: "danger-outline", onclick: confirmReset }, "すべて消す")),
    fileInput,
    panel);
}

// ---------------------------------------------------------------- 最終バックアップ（ホーム・設定・データ。設計書 6.5）

const PERSIST_TEXT = {
  true: "許可されています（端末の空きが少なくなっても、ブラウザが自動で消すことはありません）",
  false: "許可されていません（端末の空きが少なくなると、ブラウザが学習記録を自動で消すことがあります）",
  null: "このブラウザでは申請できません（端末の空きが少なくなると、ブラウザが学習記録を自動で消すことがあります）",
};

/** 最終バックアップの状態（backup.js の backupStatus）に、表示に使う値を足したもの。 */
async function loadBackupState() {
  const [lastBackupAt, attempts, cards, first, persisted] = await Promise.all([
    db.getSetting("lastBackupAt"), db.count("attempts"), db.count("cards"), db.first("attempts", "answeredAt"), persistence()]);
  const records = attempts + cards;
  const status = backupStatus({ lastBackupAt, firstAnsweredAt: first?.answeredAt ?? null, records, persisted, today: localDate() });
  return { ...status, lastBackupAt, records, persisted };
}

/** 「3日前（2026-12-03 21:05）」「今日（…）」「まだありません」。 */
function lastBackupText(state) {
  if (state.never) return "まだありません";
  const when = String(state.lastBackupAt).slice(0, 16).replace("T", " ");
  return `${state.days <= 0 ? "今日" : `${state.days}日前`}（${when}）`;
}

/**
 * 書き出しを促す枠。促す時期でなければ null。許可されていないときは赤い枠で、理由も書く。
 * onExport がなければボタンを付けない（設定・データ画面は、すぐ下に「書き出す」があるため）。
 */
function backupNotice(state, onExport = null) {
  if (!state.due) return null;
  const title = state.never ? "まだバックアップを取っていません。" : `最後のバックアップから ${state.days} 日たちました。`;
  const reason = state.strong
    ? "この端末では、学習記録が「消されにくい保存」になっていません。空き容量が少なくなると、ブラウザが記録を自動で消すことがあります。書き出してバックアップを取ってください。"
    : "学習記録は、この端末のブラウザの中にしかありません。書き出してバックアップを取りましょう。";
  return h("div", { class: `backup-notice${state.strong ? " strong" : ""}`, role: "status" },
    h("p", {}, h("strong", {}, title)),
    h("p", { class: "small" }, reason),
    // ふだんの促しでは「10問を始める」を目立たせたままにし、強めに促すときだけボタンも目立たせる
    onExport ? h("button", { class: state.strong ? "primary wide" : "wide", onclick: onExport }, "書き出す（バックアップ）") : null);
}

/** スマホで、共有メニュー（Google ドライブなど）にファイルを渡せるか。 */
const canShareBackup = () => shareableFile("{}", backupFileName(), navigator) !== null;

/**
 * 学習記録を書き出す。設計書 6.3・6.5。戻り値は画面に出すお知らせ { ok, text }。
 *   - スマホで共有できるときは、共有メニュー（Google ドライブなど）にファイルを渡す。
 *     共有先を選んだら最終バックアップを記録する。共有をやめたときは記録しない
 *   - それ以外（PC・共有できないブラウザ・share: false）は、ダウンロードのフォルダに保存する。押した時点で記録する
 *   - 最終バックアップの日時は、ファイルの中の設定にも入れる（読み込んだあとも残る）
 */
async function exportRecords(lib, { share = true } = {}) {
  const at = isoWithOffset();
  const stores = Object.fromEntries(await Promise.all(STORE_NAMES.map(async (n) => [n, await db.getAll(n)])));
  const json = JSON.stringify(buildBackup(withBackupTime(stores, at), lib.laws.map((x) => x.law), at));
  const name = backupFileName();
  const kb = Math.ceil(new Blob([json]).size / 1024);
  const file = share ? shareableFile(json, name, navigator) : null;
  let shareFailed = false;
  if (file) {
    try {
      await navigator.share({ files: [file], title: "条文穴埋めの学習記録" });
      await db.setSetting("lastBackupAt", at);
      return { ok: true, text: `共有しました：${file.name}（${kb} KB）。共有先（Google ドライブなど）に保存されたか確かめてください。` };
    } catch (error) {
      if (error?.name === "AbortError") return { ok: false, text: "共有をやめました（最終バックアップは記録していません）。" };
      shareFailed = true;            // 共有できなかったときは、ダウンロードにする
    }
  }
  await db.setSetting("lastBackupAt", at);
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const a = h("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return { ok: true, text: `${shareFailed ? "共有できなかったので、この端末に保存しました：" : "書き出しました："}${name}（${kb} KB）。`
    + "ダウンロードのフォルダを確かめてください。" };
}
