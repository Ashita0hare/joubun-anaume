// オフライン対応の状態と「新しい版があります」のお知らせ（Service Worker の登録）。設計書 6.4。
// 公開版（tools/publish.py が index.html に <meta name="app-version"> を入れた版）だけで動く。開発中の app/ では何もしない。
//
// 新しい版を公開したときの流れ
//   1. アプリを開いたとき・アプリに戻ったときに、ブラウザが sw.js を確かめる
//   2. sw.js が変わっていれば、新しい版のファイル一式を裏で取得して保存する（いまの版はそのまま使える）
//   3. 準備ができたら、ホームと設定・データ画面に「新しい版があります［更新する］」を出す
//   4. 「更新する」で新しい版に切り替えて、画面を読み直す。古い版のファイルは sw.js が消す

import { h, present } from "./ui.js";

const meta = document.querySelector('meta[name="app-version"]');
/** 公開版の版（開発中は null）。 */
export const appVersion = meta ? { version: meta.content, builtOn: meta.dataset.built ?? "" } : null;

// 崩れチェック用：開発中に ?preview-update を付けて開くと、お知らせの見た目だけを出す（公開版では効かない）
const preview = !appVersion && new URLSearchParams(location.search).has("preview-update");

// status … dev（開発中）・unsupported（このブラウザでは使えない）・installing（オフラインの準備中）・ready（オフラインで使える）
//          ・waiting（新しい版がある）・updating（切り替え中）・error（準備に失敗）
const state = { status: preview ? "waiting" : appVersion ? "installing" : "dev", message: "", checking: false };
let registration = null;
let updateRequested = false;

const STATUS_TEXT = {
  dev: "開発版（このPCで開いています）。オフライン対応と更新のお知らせは、公開版だけで動きます。",
  unsupported: "このブラウザでは、オフラインで使う準備ができません。",
  installing: "オフラインで使う準備をしています…（初回は Wi-Fi で開いてください）",
  ready: "オフラインで使えます。",
  waiting: "新しい版があります。",
  updating: "新しい版に切り替えています…",
  error: "オフラインで使う準備ができませんでした。通信できるところで開き直してください。",
};

/** アプリの起動時に 1 回呼ぶ。 */
export async function startUpdates() {
  if (!appVersion) return;
  if (!("serviceWorker" in navigator)) return setStatus("unsupported");
  navigator.storage?.persist?.().catch(() => {});      // ブラウザが学習記録や保存したファイルを消しにくくする
  try {
    registration = await navigator.serviceWorker.register("sw.js", { updateViaCache: "none" });
  } catch (error) {
    return setStatus("error", error.message);
  }
  if (registration.waiting && navigator.serviceWorker.controller) setStatus("waiting");
  else if (registration.active) setStatus("ready");
  watch(registration.installing);
  registration.addEventListener("updatefound", () => watch(registration.installing));
  // 「更新する」で新しい版が動き始めたら、画面を読み直す（初回の準備のときは読み直さない）
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (updateRequested) location.reload();
  });
  // アプリに戻ってきたときにも、新しい版がないか確かめる
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") registration.update().catch(() => {});
  });
}

const watched = new WeakSet();

/** 準備中の版（Service Worker）の進み具合を見る。 */
function watch(worker) {
  if (!worker || watched.has(worker)) return;
  watched.add(worker);
  const isUpdate = !!navigator.serviceWorker.controller;      // いまの版があり、新しい版を準備している
  let installed = false;
  if (isUpdate) setStatus(state.status, "新しい版を準備しています…");
  worker.addEventListener("statechange", () => {
    if (worker.state === "installed") {
      installed = true;
      setStatus(isUpdate ? "waiting" : "ready");
    } else if (worker.state === "redundant" && !installed) {
      // ファイルを取得できなかった・中身が合わなかった。いまの版はそのまま使える（次に開いたときにやり直す）
      if (isUpdate) setStatus(state.status, "新しい版の準備ができませんでした。次に開いたときにやり直します。");
      else setStatus("error");
    }
  });
}

function setStatus(status, message = "") {
  state.status = status;
  state.message = message;
  refresh();
}

function refresh() {
  for (const slot of document.querySelectorAll("[data-update-slot]")) fill(slot);
}

/** 新しい版に切り替える（画面の「更新する」）。 */
function applyUpdate() {
  if (preview) return setStatus("ready", "（確認用の表示です）");
  if (!registration?.waiting) return;
  updateRequested = true;
  setStatus("updating");
  registration.waiting.postMessage({ type: "skipWaiting" });
}

/** 新しい版があるか、いますぐ確かめる（設定・データ画面）。 */
async function checkNow() {
  if (!registration) return;
  state.checking = true;
  refresh();
  try {
    await registration.update();
    if (!registration.installing && !registration.waiting) state.message = "いまの版が最新です。";
  } catch {
    state.message = "確かめられませんでした（通信できないときは、つながってから確かめてください）。";
  }
  state.checking = false;
  refresh();
}

/** ホームなどに置く「新しい版があります［更新する］」。新しい版がないときは空。 */
export function updateNotice() {
  const slot = h("div", { "data-update-slot": "notice" });
  fill(slot);
  return slot;
}

/** 設定・データ画面の「アプリの版」の中身。 */
export function updateStatus() {
  const slot = h("div", { "data-update-slot": "status" });
  fill(slot);
  return slot;
}

function fill(slot) {
  const waiting = state.status === "waiting" || state.status === "updating";
  if (slot.dataset.updateSlot === "notice") {
    slot.replaceChildren(...present([waiting ? noticeBox() : null]));
    return;
  }
  slot.replaceChildren(...present([
    h("p", { class: "small" }, appVersion ? `版 ${appVersion.version}（${appVersion.builtOn} 作成）` : "開発版"),
    waiting ? noticeBox() : h("p", { class: "small" }, STATUS_TEXT[state.status]),
    state.message ? h("p", { class: "muted small" }, state.message) : null,
    registration && !waiting
      ? h("button", { onclick: checkNow, disabled: state.checking }, state.checking ? "確かめています…" : "新しい版を確かめる")
      : null,
  ]));
}

function noticeBox() {
  const updating = state.status === "updating";
  return h("div", { class: "update-notice", role: "status" },
    h("p", {}, h("strong", {}, STATUS_TEXT[state.status])),
    updating ? null : h("p", { class: "small" }, "更新すると画面を読み直します。出題の途中でも、続きから再開できます。"),
    updating ? null : h("button", { class: "primary wide", onclick: applyUpdate }, "更新する"));
}

/** 保存領域の状態（消されにくい設定か・使っている量）。設定・データ画面に出す。 */
export async function storageInfo() {
  const persisted = await navigator.storage?.persisted?.().catch(() => null);
  const estimate = await navigator.storage?.estimate?.().catch(() => null);
  return {
    persisted: persisted ?? null,
    usageMB: estimate?.usage != null ? Math.round((estimate.usage / 1024 / 1024) * 10) / 10 : null,
  };
}
