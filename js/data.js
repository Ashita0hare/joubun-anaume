// 条文データ（data/<法令>.json）の読み込みと、画面で使う名前・小さな関数。

export const LOC_NAMES = { main: "本文", proviso: "ただし書", latter: "後段" };
export const PAREN_KIND_NAMES = { exclude: "除外", include: "包含", limit: "限定", define: "定義", other: "その他" };
/** 語句穴のカテゴリ（cat）の名前。ブロック穴は BLOCK_KIND_NAMES。 */
export const HOLE_CAT_NAMES = {
  person: "人・機関", proc: "手続・権利・書面", object: "対象・行為", origin: "起算点", period: "期間・数字",
  law: "法令", timing: "時期", effect: "効果", ref: "条番号", parenEnd: "かっこ末尾",
};
export const BLOCK_KIND_NAMES = { proviso: "ただし書", latter: "後段", paren: "かっこ書き" };
export const EFFECT_NAMES = { can: "できる", cannot: "できない", must: "しなければならない", mustnot: "してはならない" };

/** 穴の種類の名前（「穴：ただし書」「人・機関」など）。 */
export function holeName(hole) {
  return hole.type === "block" ? `ブロック穴（${BLOCK_KIND_NAMES[hole.kind] ?? hole.kind}）` : HOLE_CAT_NAMES[hole.cat] ?? hole.cat;
}

/** 穴の絞り込みのキー（ブロック穴は block、語句穴はカテゴリ）。 */
export function holeFilterKey(hole) {
  return hole.type === "block" ? "block" : hole.cat;
}

export const UNIT_KIND_NAMES = {
  paragraph: "項", item: "号", subitem1: "号の細分", subitem2: "号の細分", subitem3: "号の細分", tableRow: "表の行",
};

/** 条文データを読み込む。再生成したデータがすぐ反映されるよう、毎回サーバーに確認する。 */
export async function loadLawData(url = "data/patent.json") {
  let response;
  try {
    response = await fetch(url, { cache: "no-cache" });
  } catch (e) {
    throw new Error(`${url} を読み込めません（${e.message}）。python -m http.server で開いていますか？`);
  }
  if (!response.ok) {
    throw new Error(`${url} を読み込めません（HTTP ${response.status}）。先に python tools/build_quiz_data.py を実行してください`);
  }
  return response.json();
}

/** かっこ書きの分類名（法令番号は別扱い）。 */
export function parenKindName(paren) {
  return paren.lawNum ? "法令番号" : PAREN_KIND_NAMES[paren.kind] ?? paren.kind;
}

/** かっこ書きの分類を CSS のクラス名用に返す（法令番号は lawnum）。 */
export function parenKindKey(paren) {
  return paren.lawNum ? "lawnum" : paren.kind;
}

/**
 * 入力された条番号を、データの条番号（Num）の形にする。
 * 例: "68" → "68"、"48の3"・"48-3"・"48条の3"・"４８の３" → "48_3"
 */
export function normalizeArticleInput(input) {
  const half = input.trim()
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/^第/, "")
    .replace(/条/g, "");
  return half.split(/[のノ\-－_ー・.]/).filter(Boolean).join("_");
}

/** 条の中に、どんな所在・かっこ書きがあるか（絞り込み用）。 */
export function articleFeatures(article) {
  const features = new Set();
  for (const unit of article.units) {
    for (const s of unit.sentences) features.add(`loc:${s.loc}`);
    for (const p of unit.parens) features.add(`paren:${parenKindKey(p)}`);
    if (unit.holes?.length) features.add("holes");
  }
  return features;
}

/** 条の中の表示用の番号（「39条2項」→「2項」、項が1つだけの条は空）。 */
export function relativeRef(article, unit) {
  return unit.ref.startsWith(article.label) ? unit.ref.slice(article.label.length) : unit.ref;
}
