// 苦手条文（設計書 5.2）。画面に依存しないので node でテストできる。
//   - 単位は条（法令名＋条番号 num。週次レポートの苦手条文と同じ）。期間は「これまでの合計」
//   - 誤答：選択式・入力式・並べ替えの不正解と、自己採点の ×（△ は誤答に数えない）
//   - 誤答が 2 回になった解答の時点で苦手条文になる。その後、その条の穴に 3 回続けて正解（自己採点は ○）したら卒業
//     続けた正解の回数は、誤答と △ で 0 に戻る
//   - 卒業すると誤答を 0 から数え直す（また 2 回間違えたら苦手条文に戻る）。累計の誤答数（wrongTotal）も持つ
//   - 解答のたびに条の集計を更新し、IndexedDB の stats に保存する（stats.js）。
//     解答の記録（attempts）から作り直しても同じ結果になるよう、どちらも applyArticleAnswer で数える

export const WEAK_ARTICLE_MIN_WRONG = 2;
export const GRADUATE_STREAK = 3;

/** 条の集計のキー（例："特許法|48_3"）。週次レポートの articleIndexOf と同じ形。 */
export const articleKey = (law, num) => `${law}|${num}`;

/** 解答の結果：wrong（誤答）／right（正解・○）／neutral（△）。 */
export function outcomeOf(attempt) {
  if (attempt.mode === "self") return attempt.self === "x" ? "wrong" : attempt.self === "o" ? "right" : "neutral";
  return attempt.correct === true ? "right" : attempt.correct === false ? "wrong" : "neutral";
}

/** まだ解答のない条の集計。 */
export function emptyArticle(law, num) {
  return {
    key: articleKey(law, num), law, num,
    answered: 0,            // 解答の数（自己採点を含む）
    wrong: 0,               // 誤答の数（卒業すると 0 から数え直す）
    wrongTotal: 0,          // 誤答の数（これまでの合計）
    weak: false,            // いま苦手条文か
    streak: 0,              // 苦手条文になってから、続けて正解した回数
    lastWrongAt: null,      // 最後に間違えた日時
    weakSince: null,        // 苦手条文になった日時
    graduations: 0,         // 卒業した回数
    lastGraduatedAt: null,  // 最後に卒業した日時
  };
}

/**
 * 1 回の解答を反映した条の集計と、起きたこと。
 * 戻り値 { state, event }。event は "weak"（苦手条文に入った）／"graduated"（卒業した）／null。
 */
export function applyArticleAnswer(previous, attempt) {
  const s = { ...(previous ?? emptyArticle(attempt.law, attempt.articleNum)) };
  const outcome = outcomeOf(attempt);
  let event = null;
  s.answered += 1;
  if (outcome === "wrong") {
    s.wrong += 1;
    s.wrongTotal += 1;
    s.lastWrongAt = attempt.answeredAt;
    s.streak = 0;
    if (!s.weak && s.wrong >= WEAK_ARTICLE_MIN_WRONG) {
      s.weak = true;
      s.weakSince = attempt.answeredAt;
      event = "weak";
    }
  } else if (s.weak && outcome === "right") {
    s.streak += 1;
    if (s.streak >= GRADUATE_STREAK) {
      s.weak = false;
      s.streak = 0;
      s.wrong = 0;
      s.graduations += 1;
      s.lastGraduatedAt = attempt.answeredAt;
      event = "graduated";
    }
  } else if (s.weak) {
    s.streak = 0;                      // △ は続けた正解を 0 に戻す（誤答には数えない）
  }
  return { state: s, event };
}

/** 解答の記録から、条ごとの集計（キー → 集計）を作る。解答の番号（id）の順＝解答した順に数える。 */
export function buildArticleStats(attempts) {
  const sorted = [...attempts].sort((x, y) => (x.id ?? 0) - (y.id ?? 0)
    || String(x.answeredAt).localeCompare(String(y.answeredAt)));
  const map = new Map();
  for (const a of sorted) {
    if (a.law == null || a.articleNum == null) continue;
    const key = articleKey(a.law, a.articleNum);
    map.set(key, applyArticleAnswer(map.get(key), a).state);
  }
  return map;
}

/** 卒業まで、あと何回続けて正解すればよいか。 */
export const remainingToGraduate = (state) => GRADUATE_STREAK - (state?.streak ?? 0);

/**
 * 苦手条文の一覧。states：条の集計（配列か Map の値）。articles：weekly.js の articleIndexOf（条の並び順に使う）。
 * sort："wrong"（誤答の多い順 → 最後に間違えた日の新しい順 → 条文の順）／"article"（条文の順）
 */
export function weakArticleList(states, articles, sort = "wrong") {
  const order = (s) => articles.get(s.key)?.order ?? Number.MAX_SAFE_INTEGER;
  const byArticle = (x, y) => order(x) - order(y) || x.key.localeCompare(y.key, "ja", { numeric: true });
  const list = [...states].filter((s) => s.weak);
  if (sort === "article") return list.sort(byArticle);
  return list.sort((x, y) => y.wrong - x.wrong || String(y.lastWrongAt ?? "").localeCompare(String(x.lastWrongAt ?? ""))
    || byArticle(x, y));
}
