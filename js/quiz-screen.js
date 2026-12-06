// 画面「出題」：選択式・入力式・自己採点・並べ替え。答えるボタンは画面の下（親指で押しやすい位置）に置く。

import { nestRanges, renderAnnotated, unitRanges } from "./annotate.js";
import { HOLE_CAT_NAMES, BLOCK_KIND_NAMES } from "./data.js";
import { isCorrectInput, numericPeriodUnit } from "./normalize.js";
import { MODES, chipTexts, isCorrectOrder } from "./quiz.js";
import { indexData, isoWithOffset, recordAnswer, saveSession } from "./session.js";
import { appBar, h } from "./ui.js";

const SELF_MARKS = [["o", "○", "覚えていた"], ["d", "△", "あいまい"], ["x", "×", "忘れていた"]];
const UNITS = ["年", "月", "日", "週間", "箇月", "時間"];

export class QuizScreen {
  constructor(root, data, session) {
    this.root = root;
    this.data = data;
    this.session = session;
    this.index = indexData(data);
    this.state = "asking";        // asking（解答中）/ revealed（自己採点で答えを表示）/ answered（結果を表示）
    this.input = "";              // 入力式の入力
    this.placed = [];             // 並べ替えで置いたチップ（チップの番号）
    this.lastResult = null;
  }

  get question() { return this.session.questions[this.session.index]; }
  get holeIds() { return this.question.holeIds; }
  get currentHoleId() { return this.holeIds[this.session.sub]; }
  get unitInfo() { return this.index.units.get(this.question.unitId); }
  get mode() { return this.session.settings.mode; }

  render() {
    const s = this.session;
    if (s.index >= s.questions.length) {
      location.hash = "#/result";
      return;
    }
    const { unit, article } = this.unitInfo;
    const hole = this.index.holes.get(this.currentHoleId);
    this.root.replaceChildren(
      appBar(`${MODES[this.mode]}　${s.index + 1} / ${s.questions.length}`, "#/"),
      h("main", { class: "quiz" },
        h("p", { class: "quiz-meta" },
          h("span", { class: "quiz-ref" }, unit.ref), " ",
          h("span", { class: "muted" }, article.caption ?? ""), " ",
          h("span", { class: "tag" }, hole.type === "block" ? BLOCK_KIND_NAMES[hole.kind] : HOLE_CAT_NAMES[hole.cat]),
          this.question.review ? h("span", { class: "tag review" }, "復習") : null,
          this.holeIds.length > 1 ? h("span", { class: "muted" }, `　穴 ${s.sub + 1} / ${this.holeIds.length}`) : null),
        h("div", { class: `quiz-text${s.settings.skeleton ? " skeleton" : ""}` }, this.renderText(unit, hole)),
        this.state === "answered" ? this.renderFeedback(hole) : null),
      h("footer", { class: "answer-bar" }, this.renderAnswerArea(unit, hole)),
    );
  }

  // ---------------------------------------------------------------- 条文の表示（穴を隠す）

  renderText(unit, current) {
    const questionHoles = new Set(this.holeIds);
    // 出題中の穴だけを範囲に入れる（ほかの穴は普通の文字として表示）
    const shown = { ...unit, holes: unit.holes.filter((x) => questionHoles.has(x.id)) };
    const nodes = nestRanges(unitRanges(shown, { sentence: true, paren: true, hole: true }));
    const answered = new Map(this.session.answers.filter((a) => a.q === this.session.index).map((a) => [a.holeId, a]));
    const blanks = [];
    const fragment = renderAnnotated(unit.text, nodes, (range) => {
      if (range.layer === "sentence") return h("span", { class: `sent loc-${range.data.loc}` });
      if (range.layer === "paren") return h("span", { class: "paren" });
      const hole = range.data;
      const isCurrent = hole.id === current.id;
      const done = answered.get(hole.id);
      const reveal = done || (isCurrent && this.state !== "asking");
      const el = h("span", { class: `blank${isCurrent ? " current" : ""}${reveal ? " revealed" : ""}${done ? (isGood(done) ? " good" : " bad") : ""}` });
      if (!reveal) blanks.push([el, hole, isCurrent]);
      return el;
    });
    // 隠す穴の中身を、空欄（または並べ替えで置いたチップ）に入れ替える
    for (const [el, hole, isCurrent] of blanks) {
      if (isCurrent && this.mode === "order" && this.placed.length) {
        el.replaceChildren(...this.placed.map((i) => h("span", { class: "placed" }, this.chipLabel(unit, hole, i))));
      } else if (isCurrent && this.mode === "input" && this.input) {
        el.replaceChildren(this.input);
      } else {
        el.replaceChildren(isCurrent ? "　？　" : "　　");
      }
    }
    return fragment;
  }

  // ---------------------------------------------------------------- 下の解答欄

  renderAnswerArea(unit, hole) {
    if (this.state === "answered") {
      const last = this.session.sub >= this.holeIds.length - 1 && this.session.index >= this.session.questions.length - 1;
      return h("button", { class: "primary wide", onclick: () => this.next() }, last ? "結果を見る" : "次へ");
    }
    if (this.mode === "choice") {
      const choices = this.question.choices[hole.id];
      return h("div", { class: `choices${choices.length === 3 ? " three" : ""}` },
        choices.map((c) => h("button", { class: "choice", onclick: () => this.answer(hole, { correct: c === hole.answer }, c) }, c)));
    }
    if (this.mode === "input") return this.renderInput(hole);
    if (this.mode === "self") {
      if (this.state === "asking") {
        return h("button", { class: "primary wide", onclick: () => { this.state = "revealed"; this.render(); } }, "答えを見る");
      }
      return h("div", { class: "self-marks" },
        SELF_MARKS.map(([key, mark, label]) => h("button", { class: `self self-${key}`, onclick: () => this.answer(hole, { self: key }, null) },
          h("span", { class: "mark" }, mark), h("span", { class: "label" }, label))));
    }
    return this.renderOrder(unit, hole);
  }

  renderInput(hole) {
    const unitName = numericPeriodUnit(hole.answer);
    const submit = () => this.answer(hole, { correct: isCorrectInput(this.input, hole.answer) }, this.input);
    if (unitName) {
      // 期間・数字はテンキーと単位ボタン
      const press = (k) => {
        if (k === "←") this.input = this.input.replace(/(週間|箇月|時間|.)$/, "");
        else this.input += k;
        this.render();
      };
      return h("div", { class: "keypad-area" },
        h("div", { class: "keypad" }, ["1", "2", "3", "4", "5", "6", "7", "8", "9", "←", "0"].map((k) =>
          h("button", { class: "key", onclick: () => press(k) }, k))),
        h("div", { class: "unit-keys" }, UNITS.map((u) => h("button", { class: "key unit", onclick: () => press(u) }, u))),
        h("button", { class: "primary wide", disabled: !this.input, onclick: submit }, "答える"));
    }
    const field = h("input", { type: "text", class: "answer-input", value: this.input, autocomplete: "off",
      placeholder: "答えを入力", "aria-label": "答え",
      oninput: (e) => { this.input = e.target.value; },
      onkeydown: (e) => { if (e.key === "Enter" && !e.isComposing && this.input.trim()) submit(); } });
    queueMicrotask(() => field.focus());
    return h("form", { class: "input-row", onsubmit: (e) => { e.preventDefault(); if (this.input.trim()) submit(); } },
      field, h("button", { class: "primary", type: "submit" }, "答える"));
  }

  renderOrder(unit, hole) {
    const order = this.question.chipOrder;
    const pool = order.filter((i) => !this.placed.includes(i));
    const done = pool.length === 0;
    return h("div", { class: "order-area" },
      h("div", { class: "chips" }, pool.map((i) => h("button", { class: "chip", onclick: () => { this.placed.push(i); this.render(); } },
        this.chipLabel(unit, hole, i)))),
      h("div", { class: "order-actions" },
        h("button", { disabled: !this.placed.length, onclick: () => { this.placed.pop(); this.render(); } }, "1つ戻す"),
        h("button", { disabled: !this.placed.length, onclick: () => { this.placed = []; this.render(); } }, "やり直す"),
        h("button", { class: "primary", disabled: !done, onclick: () => this.answerOrder(unit, hole) }, "答える")));
  }

  /** チップの表示。中のかっこ書きは「（…）」に畳む（骨格読みでは消す）。 */
  chipLabel(unit, hole, i) {
    const starts = hole.chips[this.session.settings.granularity];
    const s = starts[i];
    const e = starts[i + 1] ?? hole.end;
    let text = "";
    let pos = s;
    for (const p of unit.parens) {
      if (p.start >= s && p.end <= e && p.start >= pos) {
        text += unit.text.slice(pos, p.start) + (this.session.settings.skeleton ? "" : "（…）");
        pos = p.end;
      }
    }
    return text + unit.text.slice(pos, e);
  }

  answerOrder(unit, hole) {
    const texts = chipTexts(unit.text, hole.chips[this.session.settings.granularity], hole.end);
    const placedTexts = this.placed.map((i) => texts[i]);
    this.answer(hole, { correct: isCorrectOrder(placedTexts, texts) }, placedTexts.join("｜"));
  }

  // ---------------------------------------------------------------- 採点と記録

  async answer(hole, result, given) {
    this.lastResult = await recordAnswer(this.session, this.data, this.unitInfo, hole, result, given);
    this.state = "answered";
    this.render();
  }

  renderFeedback(hole) {
    const r = this.lastResult;
    const good = isGood(r);
    const label = r.self ? SELF_MARKS.find(([k]) => k === r.self)[1] : good ? "正解" : "不正解";
    const unit = this.unitInfo.unit;
    return h("section", { class: `feedback ${good ? "good" : "bad"}` },
      h("p", { class: "feedback-title" }, label),
      !good && r.given && this.mode !== "order" ? h("p", {}, "あなたの答え：", h("span", { class: "given" }, r.given)) : null,
      this.mode === "order"
        ? h("p", {}, "正しい順：", chipTexts(unit.text, hole.chips[this.session.settings.granularity], hole.end)
          .map((_, i) => this.chipLabel(unit, hole, i)).join("｜"))
        : h("p", {}, "正解：", h("strong", {}, hole.answer)));
  }

  async next() {
    const s = this.session;
    this.state = "asking";
    this.input = "";
    this.placed = [];
    if (s.sub < this.holeIds.length - 1) {
      s.sub += 1;
    } else {
      s.index += 1;
      s.sub = 0;
    }
    if (s.index >= s.questions.length) s.finishedAt = isoWithOffset();
    await saveSession(s);
    this.render();
  }
}

export const isGood = (a) => (a.self ? a.self === "o" : a.correct === true);
