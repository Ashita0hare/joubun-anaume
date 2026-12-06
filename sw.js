// オフライン対応と「新しい版があります」のしくみ（Service Worker）。設計書 6.4。
//
// - 公開版だけで動く（開発中の app/ では登録しない。index.html に app-version がある版だけ登録する）。
// - 下の VERSION・REVISION・FILES は tools/publish.py が公開するときに書き換える。
// - 版ごとに 1 つの保存領域（joubun-anaume-<改正ID>-<版>）に、その版のファイル一式を入れる。
//   一式そろって中身（SHA-256）が合ったときだけ新しい版として準備し、合わなければ準備をやめる（次に開いたときにやり直す）。
// - 新しい版の準備ができても、すぐには切り替えない。画面の「更新する」を押したときに切り替え、古い版の保存領域を消す。

const VERSION = "b0f2e729f6";
const REVISION = "334AC0000000121_20260624_508AC0000000046";
const FILES = [
  ["css/base.css", "02cca12c836360d5e93e6e2cf0a2e694407c12ed5da581cad9b27dc3156e9b03"],
  ["css/screen-common.css", "20e6dfc15881d89aa4d045952ae5dd38cd38bcc2601ee220de546abaff979add"],
  ["css/screen-data.css", "35a6175d538518b91406635ea35e812e9299f8882593549f9b330160cc0078ce"],
  ["css/screen-home.css", "a986339e01de364dedbf83480e637f626b9361be3cc3278b96e3affba6da3dbe"],
  ["css/screen-quiz.css", "bfc26f6c43977b40675583d934ca7e1fa49415a983f0fbf96e97df9a790883fa"],
  ["css/screen-result.css", "e7bc6b0a914350304e5ab8e1ed66613db63c48cc0ec8b4a28037b97bf693f3b8"],
  ["css/screen-setup.css", "0bd78230b651a79d8edb034688f69c4567c59cd3dc7bb35eeb9abdf7119aa2dd"],
  ["css/screen-weekly.css", "6b46044a95cdd8cd45760ac2daf957663941fb238a56bbff0dbfc6b2c6991677"],
  ["css/viewer.css", "bb79b1e0507ec62a763aa1b09e87dbcc05b7eb8fbfb6a8c1baedc35971e04e90"],
  ["data/patent.json", "2167a4f3ddf63e67b06bda51f1a70d4d98a55c39a71896419b29a6945f27c92c"],
  ["icons/icon-192.png", "a02b7ccb00dc1c555959363ba7c01d323005f977fa1f2af0906ef0a8586aaf2a"],
  ["icons/icon-512.png", "aaccfad42924cb52fb2224ef747ce524273cf560d5d116623668688677a9809f"],
  ["icons/icon-maskable-512.png", "d28c4241d19a8573ddfd788077817086ae33f1b8930b5331346bac1792856807"],
  ["index.html", "2b4a75042e60ee182d4989105c3b5f4febea7d8c07db68eb6811100f623019a1"],
  ["js/annotate.js", "4c73827272bdef1c6c49d7f0ba02bc4e40de776c8439321d790bad2f6d5db825"],
  ["js/backup.js", "d52ae5d5828a6c189ab14022814c2abf0c221b2df02d148802ae658c253160b2"],
  ["js/data.js", "44ec230050a9814482a08e29a7df092db139c7cfc5e7eebc627620b13c75771b"],
  ["js/db.js", "113229f59f27b44d4e60d382200b1bd27049f8db1e0957131436dc20430993e6"],
  ["js/main.js", "20be501cf054d67f889458eabbf03b7389a53153700e1383b2c0f0814fa531c0"],
  ["js/normalize.js", "c31b974426a3deecf46328e43c7266912766b2b66101348fa66213e88b861b49"],
  ["js/quiz-screen.js", "ee4b45804721b5f6e1fafe58001b80d3df9b30184b667cac8fc428a935d843af"],
  ["js/quiz.js", "86cdf0f30ffdf1d589525f0991d9084ee22fccbf8b7eb16e5a04ef482f462a55"],
  ["js/screens.js", "4e8856422d0c8b92c6c5b4d30874f586869504108ec564387c34d01e934d4c4b"],
  ["js/session.js", "eb8d895f6acd0e73ca3a65920dc6c77a104d3a88fc170fb52a5ed29af81e1d1a"],
  ["js/srs.js", "6bef0cc91ee795e19137727a17d5b5d618fcfcd287d2ff45967eb7aba632c3fe"],
  ["js/storage.js", "a8ad4b2d43d658be447657886100faea06eb8e2e1606e721cbdc6c4f4556027d"],
  ["js/ui.js", "87f94b183665520dfc41330c4133adbaffed40440916bc1d5281b1ee7673f7af"],
  ["js/update.js", "2b5117c43bac465d814d339b2dbbd68c13768b6c5674976b7c379b29eed94af2"],
  ["js/viewer.js", "6d03e305bdf09cb0c9f68c798b76f3c0299732efc0384de27f73dcbd0d3789fd"],
  ["js/weekly-screen.js", "66c87d5c5c70b7d7a3c43c07abca8604d1ba26a4507649d06c9489e28fc358ab"],
  ["js/weekly.js", "60f173b1a00e2ce45af7a0e26be9f108318b79262265ca2bbfea1d33d1cb0479"],
  ["manifest.webmanifest", "d93c1e2b421b0766354cb76de86d456fd695c20e938c31fcf642a187d72757f5"],
];

const PREFIX = "joubun-anaume-";            // 同じサイト（github.io）のほかのアプリの保存領域には触らない
const CACHE = `${PREFIX}${REVISION}-${VERSION}`;

function hex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function matches(response, hash) {
  if (!response?.ok) return null;
  const body = await response.arrayBuffer();
  if (hex(await crypto.subtle.digest("SHA-256", body)) !== hash) return null;
  return new Response(body, { headers: { "Content-Type": response.headers.get("Content-Type") ?? "" } });
}

/**
 * 新しい版の 1 つのファイルを用意し、中身が版と合うか確かめる。通信量を減らすため、次の順に試す。
 *   1. 前の版の保存領域に、中身が同じファイルがあれば使う（通信しない）
 *   2. サーバーに「変わっていないか」を確かめて取得する（ブラウザに残っていて変わっていなければ、中身は送られない）
 *   3. ?v= を付けて取り直す（ブラウザや配信元に古いファイルが残っていた場合）
 */
async function fetchChecked(path, hash) {
  for (const key of await caches.keys()) {
    if (!key.startsWith(PREFIX)) continue;
    const reused = await matches(await (await caches.open(key)).match(path), hash);
    if (reused) return reused;
  }
  const fresh = await matches(await fetch(path, { cache: "no-cache" }).catch(() => null), hash)
    ?? await matches(await fetch(`${path}?v=${hash.slice(0, 12)}`, { cache: "reload" }).catch(() => null), hash);
  if (!fresh) throw new Error(`${path} を、版 ${VERSION} の中身で取得できません`);
  return fresh;
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const responses = await Promise.all(FILES.map(([path, hash]) => fetchChecked(path, hash)));
    const cache = await caches.open(CACHE);
    await Promise.all(FILES.map(([path], i) => cache.put(path, responses[i])));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

// 画面の「更新する」から呼ばれる
self.addEventListener("message", (event) => {
  if (event.data?.type === "skipWaiting") self.skipWaiting();
});

// ファイルは保存領域から返す（通信しない）。保存領域にないものだけ通信する
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;
  event.respondWith((async () => {
    const key = request.mode === "navigate" && /\/(index\.html)?$/.test(new URL(request.url).pathname) ? "index.html" : request;
    return (await caches.match(key, { cacheName: CACHE, ignoreSearch: true })) ?? fetch(request);
  })());
});
