// 画面 9 週次レポート（設計書 6.2・7 章）。
//   - 上部：「学習管理アプリを開く」リンク・「学習管理アプリ用にコピー」ボタン・前の週／次の週
//   - テキストの週次レポート（1 週間の解答数・正答率・カテゴリ別の正答率・苦手条文トップ 10）と「レポートをコピー」
//   - 法令が 2 つ以上あるときは、その週のカテゴリ別の表（合計と法令ごとの内訳）も出す
//   - 週は #/weekly/2026-12-07 のように URL に入れる（ブラウザの「戻る」で前に見た週に戻れる）

import * as db from "./db.js";
import { loadSettings, isoWithOffset } from "./session.js";
import { addDays, localDate } from "./srs.js";
import { buildCategoryStats, sumTables } from "./category.js";
import { applyFontSize, categorySection } from "./screens.js";
import { appBar, h } from "./ui.js";
import {
  SCHEDULE_APP_URL, articleIndexOf, buildWeekly, dayLabel, defaultWeekStart, inWeek, mondayOf, weekEnd, weekday, weeklyText,
} from "./weekly.js";

/** requested は URL の日付（なければ、今日から決まる週）。今週より先の週は出さない。 */
export async function renderWeekly(root, lib, requested = null) {
  applyFontSize(await loadSettings());
  const today = localDate();
  const thisWeek = mondayOf(today);
  let start = requested ? mondayOf(requested) : defaultWeekStart(today);
  if (start > thisWeek) start = thisWeek;
  // その週の解答だけを読む（answeredAt は "YYYY-MM-DDThh:mm:ss+09:00" なので、日付の文字列で範囲を決められる）
  const attempts = await db.getRange("attempts", "answeredAt", start, addDays(start, 7));
  const articles = articleIndexOf(lib);
  const report = buildWeekly(attempts, start, articles, isoWithOffset());
  // カテゴリ別の正答率（その週の分。設計書 9.1 の 2）：テキストには全法令の合計、画面には法令ごとの内訳も
  const categories = buildCategoryStats(attempts.filter((a) => inWeek(a, start, weekEnd(start))));
  const text = weeklyText(report, articles, lib.laws.map((x) => x.law), sumTables([...categories.values()]));

  const status = h("p", { class: "weekly-status", role: "status" });
  const fallback = h("div");
  // クリップボードにコピーする。できないときは、文字欄に出して手でコピーしてもらう
  const copy = async (content, what) => {
    try {
      await navigator.clipboard.writeText(content);
      status.textContent = `${what}をコピーしました。`;
      fallback.replaceChildren();
    } catch {
      status.textContent = "自動でコピーできませんでした。下の欄を長押しして「すべて選択」→「コピー」をしてください。";
      const area = h("textarea", { class: "weekly-fallback", readonly: true, rows: 8, "aria-label": what }, content);
      fallback.replaceChildren(area);
      area.focus();
      area.select();
    }
  };
  // 学習管理アプリ用の JSON は、コピーした日時を generated_at に入れる
  const copyJson = () => copy(JSON.stringify(buildWeekly(attempts, start, articles, isoWithOffset()), null, 2),
    "学習管理アプリ用のデータ");
  const current = start === thisWeek;

  root.replaceChildren(
    appBar("週次レポート", "#/"),
    h("main", { class: "weekly" },
      h("div", { class: "weekly-actions" },
        h("a", { class: "button wide", href: SCHEDULE_APP_URL, target: "_blank", rel: "noopener" }, "学習管理アプリを開く"),
        h("button", { class: "primary wide", onclick: copyJson }, "学習管理アプリ用にコピー")),
      h("nav", { class: "weekly-nav", "aria-label": "週の切り替え" },
        h("a", { class: "button", href: `#/weekly/${addDays(start, -7)}` }, "‹ 前の週"),
        h("p", { class: "weekly-range" }, `${dayLabel(start)}`, h("br"), `〜 ${dayLabel(weekEnd(start))}`,
          current ? h("small", {}, weekday(today) === 0 ? "今週" : "今週（途中）") : null),
        current ? h("button", { disabled: true }, "次の週 ›")
          : h("a", { class: "button", href: `#/weekly/${addDays(start, 7)}` }, "次の週 ›")),
      status,
      fallback,
      h("pre", { class: "weekly-text" }, text),
      h("button", { class: "wide", onclick: () => copy(text, "週次レポート") }, "レポートをコピー"),
      lib.laws.length > 1 && categories.size ? h("section", { class: "weekly-cats" },
        h("h2", {}, "この週のカテゴリ別の正答率"),
        ...categorySection(lib, categories)) : null,
      h("p", { class: "muted small" }, "「学習管理アプリ用にコピー」は、この週の結果をデータ（JSON）でコピーします。"
        + "学習管理アプリを開いて貼り付けると取り込まれます。")),
  );
}
