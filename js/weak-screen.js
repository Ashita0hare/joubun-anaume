// 画面 10「苦手条文」（設計書 5.2）：これまでの誤答が 2 回以上の条文の一覧と、そこからの出題。
//   - 一覧の項目：条文・誤答数（卒業したことがあれば累計も）・最後に間違えた日・卒業までの残り回数・出せる問題の数
//   - 並び：誤答の多い順（既定）／条文の順
//   - 出題：選んだ条文から／苦手条文のすべてから。出題の形・問題数・絞り込みは「出題の設定」のもの（法域と条文の範囲は使わない）
//   - 全法令の苦手条文を出す（条の前に法令名。設計書 8.1 の 3）

import { viewHash } from "./data.js";
import { MODES, eligibleHoles } from "./quiz.js";
import { applyFontSize, begin } from "./screens.js";
import { loadSettings } from "./session.js";
import { daysBetween, localDate } from "./srs.js";
import { loadArticleStats } from "./stats.js";
import { appBar, h } from "./ui.js";
import { GRADUATE_STREAK, WEAK_ARTICLE_MIN_WRONG, articleKey, remainingToGraduate, weakArticleList } from "./weak.js";
import { articleIndexOf, articleLabelOf } from "./weekly.js";

const SORTS = [["wrong", "誤答の多い順"], ["article", "条文の順"]];

/** 「12月5日（2日前）」「12月6日（今日）」。 */
function pastLabel(at) {
  if (!at) return "—";
  const date = String(at).slice(0, 10);
  const [, m, d] = date.split("-").map(Number);
  const days = daysBetween(date, localDate());
  return `${m}月${d}日（${days <= 0 ? "今日" : days === 1 ? "昨日" : `${days}日前`}）`;
}

export async function renderWeak(root, lib) {
  const settings = await loadSettings();
  applyFontSize(settings);
  const states = await loadArticleStats();
  const articles = articleIndexOf(lib);
  // 出せる問題：いまの出題の形・絞り込みで、条ごとの語の数（同じ語は 1 セッションで 1 回までのため）
  const groupsByKey = new Map();
  for (const e of eligibleHoles(lib, settings, null)) {
    const key = articleKey(e.article.lawTitle, e.article.num);
    if (!groupsByKey.has(key)) groupsByKey.set(key, new Set());
    groupsByKey.get(key).add(e.hole.group);
  }
  const askable = (key) => groupsByKey.get(key)?.size ?? 0;
  const graduated = [...states.values()].filter((s) => !s.weak && s.graduations > 0).length;
  const selected = new Set();
  const startBox = h("div", { class: "start-message" });
  let sort = "wrong";

  const row = (s) => {
    const info = articles.get(s.key);
    const remaining = remainingToGraduate(s);
    const n = askable(s.key);
    return h("li", {},
      h("label", { class: "weak-row" },
        h("input", { type: "checkbox", checked: selected.has(s.key), disabled: n === 0, "aria-label": "この条文を選ぶ",
          onchange: (e) => { if (e.target.checked) selected.add(s.key); else selected.delete(s.key); render(); } }),
        h("span", { class: "weak-body" },
          h("span", { class: "weak-name" }, `${s.law} ${info?.label ?? articleLabelOf(s.num)}${info?.caption ?? ""}`),
          // 項目の途中で折り返さないよう、項目ごとに分ける（折り返すのは項目の間だけ）
          h("span", { class: "weak-detail" },
            h("span", { class: "fact" }, `誤答 ${s.wrong}${s.wrongTotal > s.wrong ? `（累計 ${s.wrongTotal}）` : ""}`), " ",
            h("span", { class: "fact" }, `最後に間違えた日 ${pastLabel(s.lastWrongAt)}`)),
          h("span", { class: "weak-detail" },
            h("span", { class: "fact" }, `卒業まで あと${remaining}回 `,
              h("span", { class: "weak-dots", "aria-hidden": "true" }, "●".repeat(s.streak) + "○".repeat(remaining))), " ",
            h("span", { class: "fact" }, n ? `出せる問題 ${n}` : "いまの出題の形では出せる問題がありません")))),
      info ? h("a", { class: "weak-view", href: viewHash(info.lawKey, s.num) }, "条文を読む") : null);
  };

  const render = () => {
    const list = weakArticleList(states.values(), articles, sort);
    const chosen = list.filter((s) => selected.has(s.key)).map((s) => s.key);
    const anyAskable = list.some((s) => askable(s.key) > 0);
    root.replaceChildren(
      appBar("苦手条文", "#/"),
      h("main", { class: "weak" },
        h("p", { class: "small" }, `これまでの誤答が${WEAK_ARTICLE_MIN_WRONG}回以上の条文です（自己採点の×を含み、△は含めません）。`
          + `その条文の穴に${GRADUATE_STREAK}回続けて正解すると卒業して、一覧から外れます。`),
        h("p", { class: "muted small" },
          `いまの出題の形：${MODES[settings.mode]}・${settings.multi ? "複数穴" : "1問1穴"}・${settings.count}問　`,
          h("a", { href: "#/setup" }, "出題の設定を変える")),
        list.length ? h("div", { class: "weak-sort" }, "並び：", ...SORTS.map(([key, label]) => h("label", { class: "opt" },
          h("input", { type: "radio", name: "weak-sort", checked: sort === key, onchange: () => { sort = key; render(); } }), label)))
          : null,
        list.length ? h("ul", { class: "weak-list" }, list.map(row))
          : h("p", {}, "苦手条文はありません。間違えた条文は、ここに出ます。"),
        h("p", { class: "muted small" }, `これまでに卒業した条文：${graduated}条`)),
      h("footer", { class: "answer-bar" },
        startBox,
        h("button", { class: "primary wide", disabled: !chosen.length,
          onclick: () => begin(lib, startBox, { range: "weakArticles" }, chosen) }, `選んだ条文から出題（${chosen.length}条）`),
        h("button", { class: "wide", disabled: !anyAskable,
          onclick: () => begin(lib, startBox, { range: "weakArticles" }) }, `苦手条文から出題（すべて・${list.length}条）`)),
    );
  };
  render();
}
