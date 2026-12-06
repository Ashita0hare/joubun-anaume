// 入力式の答えの正規化（設計書 5 章）。画面に依存しないので node でもテストできる。
//   - 全角と半角、空白を同一視する
//   - 古い表記の大きい「つ」と小さい「っ」を同一視する（両方「つ」にそろえる）
//   - 漢数字と算用数字を同一視する（三十日 = 30日）
//   - 表記ゆれ（及び／および 等）を同一視する

const KANJI_DIGITS = { 〇: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const KANJI_UNITS = { 十: 10, 百: 100, 千: 1000 };
const KANJI_NUM_RE = /[〇一二三四五六七八九十百千]+/g;

// ひらがなで書かれることのある語 → 法令の表記
const VARIANTS = [
  ["および", "及び"], ["または", "又は"], ["もしくは", "若しくは"], ["ならびに", "並びに"],
  ["すみやかに", "速やかに"], ["ただちに", "直ちに"], ["ちたいなく", "遅滞なく"],
];

/** 漢数字（三十・百二十一 など）を数にする。 */
export function kanjiToNumber(kanji) {
  let total = 0;
  let current = 0;
  for (const c of kanji) {
    if (c in KANJI_DIGITS) current = current * 10 + KANJI_DIGITS[c];
    else {
      total += (current || 1) * KANJI_UNITS[c];
      current = 0;
    }
  }
  return total + current;
}

/** 比べるための形にそろえる。 */
export function normalizeAnswer(text) {
  let s = String(text).normalize("NFKC").replace(/\s+/g, "");
  s = s.replace(/っ/g, "つ");
  for (const [from, to] of VARIANTS) s = s.split(from).join(to);
  s = s.replace(/但し/g, "ただし").replace(/且つ/g, "かつ");      // 但し・且つ は法令の表記（ただし・かつ）にそろえる
  s = s.replace(KANJI_NUM_RE, (m) => String(kanjiToNumber(m)));
  s = s.replace(/ヶ月|ケ月|カ月|か月|箇月/g, "箇月");
  return s;
}

/** 入力が正解か。 */
export function isCorrectInput(input, answer) {
  return normalizeAnswer(input) !== "" && normalizeAnswer(input) === normalizeAnswer(answer);
}

/** 「数＋単位」の期間（テンキーと単位ボタンで答える穴）か。単位を返す。違えば null。 */
export function numericPeriodUnit(answer) {
  const m = /^[〇一二三四五六七八九十百千]+(年|月|日|週間|箇月|時間)$/.exec(answer);
  return m ? m[1] : null;
}
