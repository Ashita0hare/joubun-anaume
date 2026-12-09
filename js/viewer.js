// 画面 7「条文閲覧」：条を選ぶと、本文・ただし書・後段・かっこ書き・穴を色分けして表示する。
// 判別結果を目で確かめるための画面。表示した文字が元の条文と一致するかも、その場で確かめる。
// 配置：PC は 3 列（左：検索と条の一覧／中央：条文／右：表示・凡例・詳細）。
//       スマホ（幅が狭いとき）は 1 列。上に検索欄、条の一覧は「≡」で開く引き出し、
//       表示・凡例と詳細は画面下から出るパネル、前後の条への移動は画面下のボタン。
// 法令ごとに 1 つ作る（main.js）。法令は条の一覧の上の「法令」で切り替える（URL は #/view/<法令の key>/<条番号>）。

import { countCut, nestRanges, renderAnnotated, unitRanges } from "./annotate.js";
import {
  BLOCK_KIND_NAMES, EFFECT_NAMES, HOLE_CAT_NAMES, LOC_NAMES, PAREN_KIND_NAMES, UNIT_KIND_NAMES, articleFeatures,
  holeFilterKey, holeName, normalizeArticleInput, parenKindKey, parenKindName, relativeRef, viewHash,
} from "./data.js";

import { h, present } from "./ui.js";

// 画面の幅がこれ以下なら、スマホ向けの1列の配置（条の一覧は引き出し、表示・凡例・詳細は下から出るパネル）
const NARROW = "(max-width: 900px)";

const FILTERS = [
  ["all", "すべての条"],
  ["loc:proviso", "ただし書のある条"],
  ["loc:latter", "後段のある条"],
  ...Object.entries(PAREN_KIND_NAMES).map(([key, name]) => [`paren:${key}`, `かっこ書き（${name}）のある条`]),
  ["paren:lawnum", "かっこ書き（法令番号）のある条"],
  ["holes", "穴のある条"],
];

const TOGGLES = [
  ["locColor", "文の所在を色分け（本文・ただし書・後段）", true],
  ["parenColor", "かっこ書きを色分け", true],
  ["badges", "ラベル（所在・分類）を表示", true],
  ["hideParens", "かっこ書きを隠す（骨格読み）", false],
  ["holes", "穴を表示", true],
];

export class ViewerScreen {
  /** data：1 つの法令の条文データ。lawKey：その法令の key、laws：切り替えられる法令（data.js の makeLibrary の laws）。 */
  constructor(root, data, { lawKey = "patent", laws = [] } = {}) {
    this.root = root;
    this.data = data;
    this.lawKey = lawKey;
    this.laws = laws;
    this.articles = data.articles;
    this.byNum = new Map(this.articles.map((a) => [a.num, a]));
    this.features = new Map(this.articles.map((a) => [a.num, articleFeatures(a)]));
    this.hasHoles = this.articles.some((a) => this.features.get(a.num).has("holes"));
    this.filter = "all";
    this.holeFilter = "all";
    this.current = null;
    this.build();
  }

  // ---------------------------------------------------------------- 画面の骨組み

  build() {
    const law = this.data.law;
    this.searchInput = h("input", { type: "search", placeholder: "条番号（例：68、48の3）", "aria-label": "条番号" });
    this.searchMessage = h("p", { class: "search-message", role: "status" });
    this.filterSelect = h("select", { "aria-label": "絞り込み", onchange: () => this.changeFilter() },
      FILTERS.filter(([key]) => key !== "holes" || this.hasHoles)
        .map(([key, label]) => h("option", { value: key }, label)));
    this.filterCount = h("span", { class: "filter-count" });
    // 法令の切り替え（2 つ以上の法令があるとき）。切り替えた法令の最初の条を表示する
    this.lawSelect = this.laws.length > 1 ? h("select", { "aria-label": "法令", onchange: (e) => { location.hash = viewHash(e.target.value, ""); } },
      this.laws.map((x) => h("option", { value: x.key, selected: x.key === this.lawKey }, x.title))) : null;
    const lawSelect = this.lawSelect ? h("label", { class: "law-select" }, "法令", this.lawSelect) : null;
    this.list = h("nav", { class: "article-list", "aria-label": "条の一覧" });
    this.main = h("main", { class: "article-view", onclick: (e) => this.onTextClick(e) });
    this.detail = h("div", { class: "detail-body" }, h("p", { class: "muted" }, "条文の色の付いた部分をクリック（タップ）すると、ここに詳細を表示します。"));

    // 表示の切り替えは、#app に付ける opt-○○ クラスの有無で行う（CSS だけで切り替わり、描き直さない）
    this.root.classList.add("viewer");
    const toggles = TOGGLES.map(([key, label, checked]) => {
      const disabled = key === "holes" && !this.hasHoles;
      const on = checked && !disabled;
      this.root.classList.toggle(`opt-${key}`, on);
      const input = h("input", { type: "checkbox", checked: on, disabled,
        onchange: (e) => this.root.classList.toggle(`opt-${key}`, e.target.checked) });
      return h("label", { class: disabled ? "toggle disabled" : "toggle" }, input,
        disabled ? `${label}（③穴の自動抽出のあとで使えます）` : label);
    });

    const lawText = [`${law.title}（${law.lawNum}）　施行日 ${law.enforcementDate} の版　`,
      `基準日 ${law.baseDate ?? "指定なし（現行）"}　取得 ${String(law.fetchedAt).slice(0, 10)}　`,
      `データ生成 ${String(law.builtAt).slice(0, 16).replace("T", " ")}`];
    const closeButton = () => h("button", { type: "button", class: "close-button", "aria-label": "閉じる",
      onclick: () => this.closeOverlays() }, "×");
    this.sheetTitle = h("span", { class: "sheet-title" });
    this.prevButton = h("button", { type: "button", onclick: () => this.step(-1) }, "‹ 前の条");
    this.nextButton = h("button", { type: "button", onclick: () => this.step(1) }, "次の条 ›");

    this.root.replaceChildren(
      h("header", { class: "topbar" },
        h("button", { type: "button", class: "menu-button", "aria-label": "条の一覧を開く", onclick: () => this.openDrawer() }, "≡"),
        h("a", { class: "home-link", href: "#/" }, "‹ ホーム"),
        h("h1", {}, "条文閲覧"),
        h("p", { class: "law-info", title: `改正ID ${law.revisionId}` }, ...lawText)),
      h("form", { class: "search-bar", role: "search", onsubmit: (e) => { e.preventDefault(); this.search(); } },
        this.searchInput, h("button", { type: "submit" }, "表示"), this.searchMessage),
      h("aside", { class: "sidebar", "aria-label": "条の一覧" },
        h("div", { class: "drawer-head" }, h("span", {}, "条の一覧"), closeButton()),
        lawSelect,
        h("div", { class: "filter" }, this.filterSelect, this.filterCount),
        this.list),
      this.main,
      h("aside", { class: "panel" },
        h("div", { class: "sheet-head" }, this.sheetTitle, closeButton()),
        h("section", { class: "panel-settings" }, h("h2", {}, "表示"), ...toggles, this.hasHoles ? this.holeFilterSelect() : null),
        h("section", { class: "panel-settings" }, h("h2", {}, "凡例"), this.legend(),
          h("p", { class: "muted small law-info-sheet" }, ...lawText)),
        h("section", { class: "panel-detail detail" }, h("h2", {}, "詳細"), this.detail)),
      h("nav", { class: "bottom-bar", "aria-label": "条の移動と表示" },
        this.prevButton,
        h("button", { type: "button", class: "primary", onclick: () => this.openSheet("settings") }, "表示・凡例"),
        this.nextButton),
      h("div", { class: "backdrop", onclick: () => this.closeOverlays() }),
    );
    this.renderList();
    document.addEventListener("keydown", (e) => this.onKey(e));
  }

  // ---------------------------------------------------------------- スマホ向け：引き出しと下から出るパネル

  isNarrow() {
    return window.matchMedia(NARROW).matches;
  }

  openDrawer() {
    this.closeOverlays();
    this.root.classList.add("drawer-open");
    this.scrollListToCurrent();
  }

  /** パネルを開く。kind は settings（表示・凡例）か detail（詳細）。 */
  openSheet(kind) {
    this.closeOverlays();
    this.sheetTitle.textContent = kind === "detail" ? "詳細" : "表示・凡例";
    this.root.classList.add(`sheet-${kind}`);
  }

  closeOverlays() {
    this.root.classList.remove("drawer-open", "sheet-settings", "sheet-detail");
  }

  /** 条の一覧を、表示中の条が見える位置までスクロールする（ページ全体は動かさない）。 */
  scrollListToCurrent() {
    const a = this.list.querySelector("a.current");
    if (a) this.list.scrollTop = Math.max(0, a.offsetTop - this.list.clientHeight / 2);
  }

  holeFilterSelect() {
    const counts = {};
    for (const a of this.articles) for (const u of a.units) for (const x of u.holes) {
      const key = holeFilterKey(x);
      counts[key] = (counts[key] ?? 0) + 1;
    }
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const options = [["all", `すべての穴（${total}）`], ["block", `ブロック穴（${counts.block ?? 0}）`],
      ...Object.entries(HOLE_CAT_NAMES).map(([key, name]) => [key, `${name}（${counts[key] ?? 0}）`])];
    return h("label", { class: "hole-filter" }, "表示する穴 ",
      h("select", { onchange: (e) => { this.holeFilter = e.target.value; this.applyHoleFilter(); } },
        options.map(([key, label]) => h("option", { value: key }, label))));
  }

  /** 絞り込みに合わない穴を薄くする（描き直さない）。 */
  applyHoleFilter() {
    for (const el of this.main.querySelectorAll(".ann.hole")) {
      el.classList.toggle("dim", this.holeFilter !== "all" && holeFilterKey(el.annRange.data) !== this.holeFilter);
    }
  }

  legend() {
    const sentence = (loc, label) => h("span", { class: `ann sent loc-${loc}`, "data-badge": label }, "条文の文");
    const paren = (key, name) => h("span", { class: `ann paren k-${key} d1` , "data-badge": name }, "（…）");
    return h("div", { class: "legend" },
      h("p", {}, "文の所在"),
      h("div", { class: "legend-row" }, sentence("main", "本文"), sentence("proviso", "ただし書"), sentence("latter", "後段")),
      h("p", { class: "muted small" }, "ラベルは前段・本文前段なども同じ色です。文が1つだけの項にはラベルを付けません。"),
      h("p", {}, "かっこ書きの分類"),
      h("div", { class: "legend-row" },
        ...Object.entries(PAREN_KIND_NAMES).map(([key, name]) => paren(key, name)), paren("lawnum", "法令番号")),
      h("p", { class: "muted small" },
        "下線の段で入れ子の深さが分かります（外側ほど下）。",
        h("br"), "◆ 付きのラベル＝ブロック穴の候補（一番外側・10字以上・法令番号以外）。"),
      this.hasHoles ? h("p", {}, "穴（点線＝語句穴、実線＝ブロック穴）") : null,
      this.hasHoles ? h("div", { class: "legend-row" },
        ...Object.entries(HOLE_CAT_NAMES).map(([key, name]) => h("span", { class: `ann hole cat-${key}` }, name)),
        h("span", { class: "ann hole block-hole" }, "ブロック穴")) : null,
    );
  }

  // ---------------------------------------------------------------- 条の一覧・検索・絞り込み

  filtered() {
    return this.filter === "all" ? this.articles : this.articles.filter((a) => this.features.get(a.num).has(this.filter));
  }

  renderList() {
    const items = [];
    let chapter = null;
    let section = null;
    for (const article of this.filtered()) {
      const [ch = "", sec = ""] = article.path;
      if (ch !== chapter) { items.push(h("h3", {}, ch)); chapter = ch; section = null; }
      if (sec && sec !== section) { items.push(h("h4", {}, sec)); section = sec; }
      const caption = (article.caption ?? "").replace(/^（|）$/g, "");
      items.push(h("a", { href: viewHash(this.lawKey, article.num), "data-num": article.num,
        class: article.num === this.current?.num ? "current" : null },
        article.label, caption ? h("small", {}, caption) : null));
    }
    this.list.replaceChildren(...items);
    this.filterCount.textContent = `${this.filtered().length}条`;
  }

  changeFilter() {
    this.filter = this.filterSelect.value;
    this.renderList();
    // 表示中の条が絞り込みから外れたら、絞り込み後の最初の条を表示する
    const list = this.filtered();
    if (list.length && !list.includes(this.current)) location.hash = viewHash(this.lawKey, list[0].num);
  }

  search() {
    const num = normalizeArticleInput(this.searchInput.value);
    if (this.byNum.has(num)) {
      this.searchMessage.textContent = "";
      location.hash = viewHash(this.lawKey, num);
    } else {
      this.searchMessage.textContent = `「${this.searchInput.value}」の条は見つかりません（削除された条は表示しません）`;
    }
  }

  onKey(e) {
    if (!this.root.isConnected) return;                                                        // ほかの画面を表示中
    if (e.key === "Escape") this.closeOverlays();
    if (e.target instanceof Element && e.target.closest("input, select, textarea")) return;   // 入力中は移動しない
    if (e.key === "ArrowLeft") this.step(-1);
    if (e.key === "ArrowRight") this.step(1);
  }

  step(delta) {
    const list = this.filtered();
    const i = list.indexOf(this.current);
    const next = list[i + delta];
    if (next) location.hash = viewHash(this.lawKey, next.num);
  }

  // ---------------------------------------------------------------- 条の表示

  /** 条番号 num の条を表示する（見つからなければ最初の条）。 */
  show(num) {
    const article = this.byNum.get(num) ?? this.filtered()[0] ?? this.articles[0];
    this.current = article;
    if (this.lawSelect) this.lawSelect.value = this.lawKey;     // ほかの法令に切り替えてから戻ってきたとき
    this.closeOverlays();
    for (const a of this.list.querySelectorAll("a")) a.classList.toggle("current", a.dataset.num === article.num);
    this.scrollListToCurrent();
    this.renderArticle(article);
    document.title = `${this.data.law.title} ${article.label} | 条文閲覧`;
  }

  renderArticle(article) {
    const list = this.filtered();
    const i = list.indexOf(article);
    this.prevButton.disabled = i <= 0;
    this.nextButton.disabled = i < 0 || i >= list.length - 1;
    this.main.scrollTop = 0;
    const problems = [];
    const units = article.units.map((unit) => this.renderUnit(article, unit, problems));

    const counts = { main: 0, proviso: 0, latter: 0 };
    const parenCounts = {};
    for (const unit of article.units) {
      for (const s of unit.sentences) counts[s.loc] += 1;
      for (const p of unit.parens) parenCounts[parenKindName(p)] = (parenCounts[parenKindName(p)] ?? 0) + 1;
    }
    const parenSummary = Object.entries(parenCounts).map(([k, v]) => `${k} ${v}`).join(" / ") || "なし";
    const holeCounts = {};
    for (const unit of article.units) for (const x of unit.holes) holeCounts[holeName(x)] = (holeCounts[holeName(x)] ?? 0) + 1;
    const holeSummary = Object.entries(holeCounts).map(([k, v]) => `${k} ${v}`).join(" / ") || "なし";

    this.main.replaceChildren(...present([
      h("nav", { class: "pager" },
        h("button", { type: "button", disabled: i <= 0, onclick: () => this.step(-1) }, "← 前の条"),
        h("span", { class: "muted" }, i >= 0 ? `${i + 1} / ${list.length}（← → キーでも移動）` : "絞り込みの対象外"),
        h("button", { type: "button", disabled: i < 0 || i >= list.length - 1, onclick: () => this.step(1) }, "次の条 →")),
      h("h2", { class: "article-title" }, article.title, " ", h("span", { class: "caption" }, article.caption ?? "")),
      h("p", { class: "path muted" }, article.path.join(" ＞ ")),
      problems.length
        ? h("div", { class: "problems", role: "alert" }, h("strong", {}, "表示の確認で問題が見つかりました"),
          h("ul", {}, problems.map((p) => h("li", {}, p))))
        : null,
      h("div", { class: "units" }, units),
      h("p", { class: "summary muted" },
        `文：本文 ${counts.main} / ただし書 ${counts.proviso} / 後段 ${counts.latter}　かっこ書き：${parenSummary}`),
      this.hasHoles ? h("p", { class: "summary muted" }, `穴：${holeSummary}`) : null,
    ]));
    this.applyHoleFilter();
  }

  renderUnit(article, unit, problems) {
    const nodes = nestRanges(unitRanges(unit));
    const textEl = h("div", { class: "unit-text" });
    textEl.append(renderAnnotated(unit.text, nodes, (range) => this.makeElement(range, unit)));

    // 表示した文字が元の条文と同じか（ラベルは CSS で付けるので文字には入らない）
    if (textEl.textContent !== unit.text) problems.push(`${unit.ref}：表示した文字が元の条文と一致しません`);
    const cut = countCut(nodes);
    if (cut) problems.push(`${unit.ref}：範囲が食い違って交差している箇所が ${cut} か所あります（赤い破線）`);

    const ref = relativeRef(article, unit) || "—";
    return h("div", { class: `unit kind-${unit.kind}`, "data-id": unit.id },
      h("div", { class: "unit-ref", title: `${unit.id}（${UNIT_KIND_NAMES[unit.kind] ?? unit.kind}・${unit.text.length}字）` }, ref),
      textEl);
  }

  /** 範囲1つ分の span を作る。クラス名で色を、data-badge でラベルを付ける。 */
  makeElement(range, unit) {
    const d = range.data;
    let cls;
    let badge = null;
    if (range.layer === "sentence") {
      cls = `ann sent loc-${d.loc}`;
      badge = d.label || null;               // 文が1つだけの項（ラベルが空）には付けない
    } else if (range.layer === "paren") {
      cls = `ann paren k-${parenKindKey(d)} d${Math.min(d.depth, 3)}${d.block ? " block" : ""}`;
      badge = parenKindName(d) + (d.defines ? `「${d.defines}」` : "");
    } else if (d.type === "block") {
      cls = `ann hole block-hole kind-${d.kind}`;
      badge = `穴:${BLOCK_KIND_NAMES[d.kind] ?? d.kind}`;   // ブロック穴だけラベルを付ける（語句穴は数が多いので色だけ）
    } else {
      cls = `ann hole cat-${d.cat}`;
    }
    const el = h("span", { class: range.cut ? `${cls} cut` : cls, "data-badge": badge });
    el.annRange = range;
    el.annUnit = unit;
    return el;
  }

  // ---------------------------------------------------------------- クリックした箇所の詳細

  onTextClick(e) {
    const el = e.target.closest(".ann");
    if (!el?.annRange) return;
    this.main.querySelectorAll(".ann.selected").forEach((x) => x.classList.remove("selected"));
    el.classList.add("selected");
    this.showDetail(el.annRange, el.annUnit);
    if (this.isNarrow()) this.openSheet("detail");          // スマホでは詳細を画面下から出す
  }

  showDetail(range, unit) {
    const d = range.data;
    const rows = [["ユニット", `${unit.ref}（${unit.id}）`]];
    if (range.layer === "sentence") {
      rows.push(["種類", "文"], ["所在", `${LOC_NAMES[d.loc]}（${d.loc}）`], ["ラベル", d.label || "（なし：文が1つだけ）"]);
    } else if (range.layer === "paren") {
      rows.push(["種類", "かっこ書き"], ["分類", `${parenKindName(d)}（${d.kind}）`], ["深さ", `${d.depth}（1が一番外側）`]);
      if (d.defines) rows.push(["定義語", d.defines]);
      rows.push(["ブロック穴の候補", d.block ? "はい" : "いいえ"]);
    } else {
      rows.push(["種類", d.type === "block" ? "ブロック穴" : "語句穴"], ["カテゴリ", `${holeName(d)}（${d.cat}）`],
        ["作り方", d.src === "dict" ? "辞書" : "規則"], ["穴ID", d.id]);
      if (d.effect) rows.push(["効果", EFFECT_NAMES[d.effect]]);
      if (d.forms) rows.push(["選択肢（効果）", Object.values(d.forms).join(" ／ ")]);
      if (d.parenKind) rows.push(["かっこ書きの分類", PAREN_KIND_NAMES[d.parenKind] ?? d.parenKind]);
      if (d.head) rows.push(["表示する冒頭", d.head]);
      if (d.chips) {
        // 並べ替えのチップ（開始位置のリスト）を「｜」でつないで表示する
        const pieces = (starts) => starts.map((s, i) => unit.text.slice(s, starts[i + 1] ?? d.end));
        rows.push(["チップ（句）", `${d.chips.phrase.length}枚：${pieces(d.chips.phrase).join("｜")}`]);
        rows.push(["チップ（文節）", `${d.chips.bunsetsu.length}枚：${pieces(d.chips.bunsetsu).join("｜")}`]);
      }
      rows.push(["かっこ書きの中", d.paren ? `はい（${PAREN_KIND_NAMES[d.paren.kind] ?? d.paren.kind}・深さ${d.paren.depth}）` : "いいえ"]);
    }
    rows.push(["位置", `[${range.start}, ${range.end})　${range.end - range.start}字`]);
    if (range.cut) rows.push(["注意", "ほかの範囲と交差していたため切り分けて表示しています"]);
    this.detail.replaceChildren(
      h("dl", {}, rows.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])),
      h("p", { class: "detail-text" }, unit.text.slice(range.start, range.end)),
    );
  }
}
