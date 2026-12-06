// 条文の文字列に「範囲」（[start, end)）の印を重ねて表示するための部品。
//
// 範囲の種類（層）は外側から順に
//   sentence … 文の所在（本文／ただし書／後段）
//   paren    … かっこ書き（入れ子あり）
//   hole     … 穴（③穴の自動抽出で追加。条文閲覧と出題画面の両方で使う）
// 範囲どうしは「離れている」か「片方がもう片方を含む」のが普通なので、入れ子の木にしてから HTML にする。
// 万一、範囲が食い違って交差していたら、外側の範囲の境目で切り分け、cut: true の印を付ける。

export const LAYER_ORDER = { sentence: 0, paren: 1, hole: 2 };

/** ユニット（条文の項・号など）から、表示する範囲を集める。layers で表示する層を選べる。 */
export function unitRanges(unit, layers = { sentence: true, paren: true, hole: true }) {
  const ranges = [];
  if (layers.sentence) {
    unit.sentences.forEach((s, i) => ranges.push({ start: s.start, end: s.end, layer: "sentence", index: i, data: s }));
  }
  if (layers.paren) {
    unit.parens.forEach((p, i) => ranges.push({ start: p.start, end: p.end, layer: "paren", index: i, data: p }));
  }
  if (layers.hole) {
    (unit.holes ?? []).forEach((h, i) => ranges.push({ start: h.start, end: h.end, layer: "hole", index: i, data: h }));
  }
  return ranges;
}

/** 並べる順：始まりが早い順 → 長い順（外側が先）→ 層の順。 */
export function compareRanges(a, b) {
  return a.start - b.start || b.end - a.end || LAYER_ORDER[a.layer] - LAYER_ORDER[b.layer];
}

/**
 * 範囲を入れ子の木にする。戻り値は [{ range, children: [...] }, ...]（始まりの順）。
 * 交差する範囲は外側の境目で2つに切り、どちらにも cut: true を付ける。
 */
export function nestRanges(ranges) {
  let rest = ranges.filter((r) => r.end > r.start).sort(compareRanges);
  const nodes = [];
  while (rest.length > 0) {
    const [top, ...others] = rest;
    const inner = [];
    const outer = [];
    for (const r of others) {
      if (r.start >= top.end) outer.push(r);            // top の後ろにある
      else if (r.end <= top.end) inner.push(r);         // top の中にある
      else {                                            // top の境目をまたいでいる → 切り分ける
        inner.push({ ...r, end: top.end, cut: true });
        outer.push({ ...r, start: top.end, cut: true });
      }
    }
    nodes.push({ range: top, children: nestRanges(inner) });
    rest = outer.sort(compareRanges);
  }
  return nodes;
}

/** 木の中に、切り分けた（交差していた）範囲がいくつあるか。表示の確認に使う。 */
export function countCut(nodes) {
  return nodes.reduce((n, node) => n + (node.range.cut ? 1 : 0) + countCut(node.children), 0);
}

/**
 * 木を HTML 要素にする。makeElement(range) が各範囲の要素（span など）を作り、
 * その中に子の範囲と文字が入る。範囲の外の文字はそのまま文字として入る。
 */
export function renderAnnotated(text, nodes, makeElement, doc = document) {
  const fragment = doc.createDocumentFragment();
  appendNodes(fragment, text, nodes, 0, text.length, makeElement);
  return fragment;
}

function appendNodes(parent, text, nodes, start, end, makeElement) {
  let pos = start;
  for (const node of nodes) {
    if (node.range.start > pos) parent.append(text.slice(pos, node.range.start));
    const el = makeElement(node.range);
    appendNodes(el, text, node.children, node.range.start, node.range.end, makeElement);
    parent.append(el);
    pos = node.range.end;
  }
  if (pos < end) parent.append(text.slice(pos, end));
}
