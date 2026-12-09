// アプリの入口。全法令の条文データ（data/laws.json の一覧）を読み込み、URL の # の部分に応じて画面を表示する。
//   #/          ホーム
//   #/setup     出題の設定
//   #/quiz      出題（中断したセッションの続きも）
//   #/result    結果
//   #/data      設定・データ（学習記録の管理・条文データの版・復習の状態・対応する穴がなくなった履歴）
//   #/weekly    週次レポート（#/weekly/2026-12-07 でその週。学習管理アプリ用のコピー）
//   #/weak      苦手条文（一覧と、そこからの出題）
//   #/view/utility/3  条文閲覧（法令の key と条番号。#/view/68 のように key がなければ最初の法令〔特許法〕）

import * as db from "./db.js";
import { loadLibrary } from "./data.js";
import { QuizScreen } from "./quiz-screen.js";
import { renderData, renderHome, renderResult, renderSetup } from "./screens.js";
import { currentSession, sameRevisions } from "./session.js";
import { ensureStats, loadArticleStats } from "./stats.js";
import { requestPersistence } from "./storage.js";
import { startUpdates } from "./update.js";
import { ViewerScreen } from "./viewer.js";
import { renderWeak } from "./weak-screen.js";
import { renderWeekly } from "./weekly-screen.js";

const app = document.getElementById("app");
window.appStarted = true;      // index.html の「起動できなかったときの案内」を出さない印
startUpdates();                // 公開版だけ：オフライン対応と「新しい版があります」（update.js）
requestPersistence();          // 学習記録を「消されにくい保存」にするよう、ブラウザに申請する（storage.js）

function showMessage(text, role = "alert") {
  const box = document.createElement("div");
  box.className = "load-error";
  box.setAttribute("role", role);
  box.textContent = text;
  app.replaceChildren(box);
}

function showError(error) {
  showMessage(error.message);
  console.error(error);
}

// 学習記録の保存場所（IndexedDB）の版を上げるとき（db.js）
db.onBlocked(() => showMessage("ほかの画面（タブ・ウィンドウ）で、このアプリの古い版が開いています。"
  + "その画面を閉じると、学習記録の保存場所を新しい版にして続きから始まります。"));
db.onVersionChange(() => showMessage("ほかの画面で、このアプリが新しい版になりました。"
  + "この画面を読み込み直してください（記録は保存されています）。"));

try {
  const lib = await loadLibrary();
  // 集計（苦手条文）が解答の記録と合っているか確かめ、合っていなければ作り直す（stats.js）
  await ensureStats(() => showMessage("学習記録を集計しています（初回だけ時間がかかることがあります）…", "status"));
  const viewers = new Map();                            // 条文閲覧は法令ごとに一度作ったら使い回す（作るのに時間がかかるため）
  const screenRoot = document.createElement("div");
  screenRoot.className = "screen";

  const route = async () => {
    const hash = location.hash || "#/";
    try {
      const view = hash.match(/^#\/view\/(?:([a-z]+)\/)?(.*)$/);
      if (view) {
        const law = lib.byKey.get(view[1]) ?? lib.laws[0];
        if (!viewers.has(law.key)) {
          const root = document.createElement("div");
          viewers.set(law.key, new ViewerScreen(root, law.data, { lawKey: law.key, laws: lib.laws }));
        }
        const viewer = viewers.get(law.key);
        if (app.firstChild !== viewer.root) app.replaceChildren(viewer.root);
        viewer.show(decodeURIComponent(view[2]));
        return;
      }
      app.replaceChildren(screenRoot);
      window.scrollTo(0, 0);
      // 画面ごとの CSS は .screen[data-screen="…"] の内側だけに効く（css/screen-*.css）
      const name = hash.startsWith("#/setup") ? "setup" : hash.startsWith("#/quiz") ? "quiz"
        : hash.startsWith("#/result") ? "result" : hash.startsWith("#/data") ? "data"
          : hash.startsWith("#/weekly") ? "weekly" : hash.startsWith("#/weak") ? "weak" : "home";
      screenRoot.dataset.screen = name;
      if (name === "setup") await renderSetup(screenRoot, lib);
      else if (name === "weekly") await renderWeekly(screenRoot, lib, hash.match(/^#\/weekly\/(\d{4}-\d{2}-\d{2})/)?.[1]);
      else if (name === "weak") await renderWeak(screenRoot, lib);
      else if (name === "quiz") {
        const session = await currentSession();
        if (!session || !sameRevisions(session, lib)) location.hash = "#/";   // 条文データの版が変わったセッションは再開しない
        else if (session.finishedAt) location.hash = "#/result";          // 「ここまでで終える」で終えたセッション
        else new QuizScreen(screenRoot, lib, session, await loadArticleStats()).render();
      } else if (name === "result") await renderResult(screenRoot, lib);
      else if (name === "data") await renderData(screenRoot, lib);
      else await renderHome(screenRoot, lib);
    } catch (error) {
      showError(error);
    }
  };
  window.addEventListener("hashchange", route);
  await route();
} catch (error) {
  showError(error);
}
