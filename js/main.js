// アプリの入口。条文データを読み込み、URL の # の部分に応じて画面を表示する。
//   #/          ホーム
//   #/setup     出題の設定
//   #/quiz      出題（中断したセッションの続きも）
//   #/result    結果
//   #/data      設定・データ（学習記録の管理・条文データの版・復習の状態・対応する穴がなくなった履歴）
//   #/weekly    週次レポート（#/weekly/2026-12-07 でその週。学習管理アプリ用のコピー）
//   #/view/68   条文閲覧（判別結果と穴の確認。PC 向け）

import { loadLawData } from "./data.js";
import { QuizScreen } from "./quiz-screen.js";
import { renderData, renderHome, renderResult, renderSetup } from "./screens.js";
import { currentSession } from "./session.js";
import { requestPersistence } from "./storage.js";
import { startUpdates } from "./update.js";
import { ViewerScreen } from "./viewer.js";
import { renderWeekly } from "./weekly-screen.js";

const app = document.getElementById("app");
window.appStarted = true;      // index.html の「起動できなかったときの案内」を出さない印
startUpdates();                // 公開版だけ：オフライン対応と「新しい版があります」（update.js）
requestPersistence();          // 学習記録を「消されにくい保存」にするよう、ブラウザに申請する（storage.js）

function showError(error) {
  const box = document.createElement("div");
  box.className = "load-error";
  box.setAttribute("role", "alert");
  box.textContent = error.message;
  app.replaceChildren(box);
  console.error(error);
}

try {
  const data = await loadLawData();
  let viewer = null;
  const viewerRoot = document.createElement("div");     // 条文閲覧は一度作ったら使い回す（作るのに時間がかかるため）
  const screenRoot = document.createElement("div");
  screenRoot.className = "screen";

  const route = async () => {
    const hash = location.hash || "#/";
    try {
      const view = hash.match(/^#\/view\/(.+)$/);
      if (view) {
        if (!viewer) viewer = new ViewerScreen(viewerRoot, data);
        if (app.firstChild !== viewerRoot) app.replaceChildren(viewerRoot);
        viewer.show(decodeURIComponent(view[1]));
        return;
      }
      app.replaceChildren(screenRoot);
      window.scrollTo(0, 0);
      // 画面ごとの CSS は .screen[data-screen="…"] の内側だけに効く（css/screen-*.css）
      const name = hash.startsWith("#/setup") ? "setup" : hash.startsWith("#/quiz") ? "quiz"
        : hash.startsWith("#/result") ? "result" : hash.startsWith("#/data") ? "data"
          : hash.startsWith("#/weekly") ? "weekly" : "home";
      screenRoot.dataset.screen = name;
      if (name === "setup") await renderSetup(screenRoot, data);
      else if (name === "weekly") await renderWeekly(screenRoot, data, hash.match(/^#\/weekly\/(\d{4}-\d{2}-\d{2})/)?.[1]);
      else if (name === "quiz") {
        const session = await currentSession();
        if (!session || session.revisionId !== data.law.revisionId) location.hash = "#/";
        else new QuizScreen(screenRoot, data, session).render();
      } else if (name === "result") await renderResult(screenRoot, data);
      else if (name === "data") await renderData(screenRoot, data);
      else await renderHome(screenRoot, data);
    } catch (error) {
      showError(error);
    }
  };
  window.addEventListener("hashchange", route);
  await route();
} catch (error) {
  showError(error);
}
