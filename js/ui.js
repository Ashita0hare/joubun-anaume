// 画面づくりで共通に使う小さな関数。

/** null・undefined・false を取り除く（replaceChildren に null を渡すと「null」という文字が入るため）。 */
export const present = (items) => items.flat().filter((c) => c !== null && c !== undefined && c !== false);

/** 要素を作る。h("div", { class: "x", onclick: fn }, "文字", 子要素) */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") el.className = value;
    else if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...present(children));
  return el;
}

/** 画面の上部のバー（左に戻るリンク、中央に題名）。 */
export function appBar(title, backHref = "#/") {
  return h("header", { class: "app-bar" },
    backHref ? h("a", { class: "app-bar-back", href: backHref, "aria-label": "戻る" }, "‹") : h("span"),
    h("h1", {}, title),
    h("span"));
}
