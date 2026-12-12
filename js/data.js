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
    throw new Error(`${url} を読み込めません（${e.message}）。python tools/serve.py で開いていますか？`);
  }
  if (!response.ok) {
    throw new Error(`${url} を読み込めません（HTTP ${response.status}）。先に python tools/build_quiz_data.py を実行してください`);
  }
  return response.json();
}

// ---------------------------------------------------------------- 複数の法令（設計書 8.1）

/**
 * 法令の一覧（data/laws.json）にある全法令の条文データを読み込み、makeLibrary でまとめる。
 * 選んだ法域だけでなく全法令を読む（復習・苦手条文・週次レポートは全法令の記録を使うため。設計書 8.1 の 4）。
 */
export async function loadLibrary(base = "data/") {
  const list = await loadLawData(`${base}laws.json`);
  const laws = await Promise.all(list.laws.map(async (entry) => ({ key: entry.key, data: await loadLawData(`${base}${entry.key}.json`) })));
  return makeLibrary(laws);
}

/**
 * 法令ごとの条文データ [{key, data}]（laws.json の順）を、アプリで使う 1 つの形にまとめる。
 *   - articles：全法令の条を 1 列に並べたもの（条の並び順の番号 articleIndex は全法令で通し）。
 *     各条に lawKey（patent など）と lawTitle（特許法 など）を付ける
 *   - laws：[{key, title, law（法令名・改正ID・施行日など）, data, offset（articles の中の最初の条の番号）}]
 *   - byKey・byTitle：法令の key・法令名 → laws の要素
 * ユニットIDの先頭（pat-・uti-）が法令ごとに違うので、ユニットID・穴IDは全法令で重ならない。
 */
export function makeLibrary(laws) {
  const articles = [];
  const list = laws.map(({ key, data }) => {
    const offset = articles.length;
    for (const article of data.articles) {
      article.lawKey = key;
      article.lawTitle = data.law.title;
      articles.push(article);
    }
    return { key, title: data.law.title, law: data.law, data, offset };
  });
  return {
    laws: list,
    byKey: new Map(list.map((x) => [x.key, x])),
    byTitle: new Map(list.map((x) => [x.title, x])),
    articles,
  };
}

/** 条の表示名に法令名を付ける（「実用新案法 3条1項」）。 */
export const withLaw = (article, text) => (article.lawTitle ? `${article.lawTitle} ${text}` : text);

/** 条文閲覧の URL（#/view/utility/3）。 */
export const viewHash = (lawKey, num) => `#/view/${encodeURIComponent(lawKey)}/${encodeURIComponent(num)}`;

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

/**
 * ユニットの属する項の、全部のユニット（項・号・号の細分・表の行。条文の順）。
 * parent を親の項（parent のないユニット）までたどり、その項と、その項を親にたどれるユニットを集める。
 */
export function paragraphUnits(article, unit) {
  const byId = new Map(article.units.map((u) => [u.id, u]));
  const rootOf = (u) => {
    let x = u;
    for (let i = 0; i < 10 && x.parent && byId.has(x.parent); i++) x = byId.get(x.parent);
    return x;
  };
  const root = rootOf(unit);
  return article.units.filter((u) => rootOf(u) === root);
}
