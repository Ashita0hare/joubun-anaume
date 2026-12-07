// オフライン対応と「新しい版があります」のしくみ（Service Worker）。設計書 6.4。
//
// - 公開版だけで動く（開発中の app/ では登録しない。index.html に app-version がある版だけ登録する）。
// - 下の VERSION・REVISION・FILES は tools/publish.py が公開するときに書き換える。
// - 版ごとに 1 つの保存領域（joubun-anaume-<改正ID>-<版>）に、その版のファイル一式を入れる。
//   一式そろって中身（SHA-256）が合ったときだけ新しい版として準備し、合わなければ準備をやめる（次に開いたときにやり直す）。
// - 新しい版の準備ができても、すぐには切り替えない。画面の「更新する」を押したときに切り替え、古い版の保存領域を消す。

const VERSION = "9ef38bc1e0";
const REVISION = "334AC0000000121_20260624_508AC0000000046";
const FILES = [
  ["css/base.css", "02cca12c836360d5e93e6e2cf0a2e694407c12ed5da581cad9b27dc3156e9b03"],
  ["css/screen-common.css", "fe10808c4b9a07520285c07fd937a0aaaacf3fd505d51074eb34f7e9c3a5683d"],
  ["css/screen-data.css", "60ffcfd8b96ba3b5086a46f1a303500b58d4e50a36ff64a034d50a58b7986d3c"],
  ["css/screen-home.css", "a986339e01de364dedbf83480e637f626b9361be3cc3278b96e3affba6da3dbe"],
  ["css/screen-quiz.css", "e1bf7c7c3d5ca887a99b61131d26771dbf9446492d15f4cfdf34eb34c5bfbfe8"],
  ["css/screen-result.css", "4541c6ef890c0dfd818338e40202e474acf11e0cf81638d95cc3734a0b7e94e0"],
  ["css/screen-setup.css", "cea4acc730540e347442e58680e5def7e89ac58359b5af6a39209f463e8ddaa9"],
  ["css/screen-weak.css", "7fe66b1d09d634707dcb2476acfe719da071f8c03a3a2f856624315f9a97ca6d"],
  ["css/screen-weekly.css", "6b46044a95cdd8cd45760ac2daf957663941fb238a56bbff0dbfc6b2c6991677"],
  ["css/viewer.css", "bb79b1e0507ec62a763aa1b09e87dbcc05b7eb8fbfb6a8c1baedc35971e04e90"],
  ["data/patent.json", "2167a4f3ddf63e67b06bda51f1a70d4d98a55c39a71896419b29a6945f27c92c"],
  ["icons/icon-192.png", "a02b7ccb00dc1c555959363ba7c01d323005f977fa1f2af0906ef0a8586aaf2a"],
  ["icons/icon-512.png", "aaccfad42924cb52fb2224ef747ce524273cf560d5d116623668688677a9809f"],
  ["icons/icon-maskable-512.png", "d28c4241d19a8573ddfd788077817086ae33f1b8930b5331346bac1792856807"],
  ["index.html", "07d4229e6d88d2ab63096784be1f019862c6908d0f377f21444804d27c6851f8"],
  ["js/annotate.js", "4c73827272bdef1c6c49d7f0ba02bc4e40de776c8439321d790bad2f6d5db825"],
  ["js/backup.js", "13369e8c136c0dd78b4ce4c38eac35f78482e9bec4a2afe684038e5ca555bcf2"],
  ["js/data.js", "44ec230050a9814482a08e29a7df092db139c7cfc5e7eebc627620b13c75771b"],
  ["js/db.js", "33f4984d54fa82dd1fd3af2737e24567a54f72793a4a881fa76a1c3d431f7737"],
  ["js/main.js", "037e306fd4ff16a98d56dd0e29338bcec8612b89fb247f35b46fdb054cd4f7b7"],
  ["js/normalize.js", "c31b974426a3deecf46328e43c7266912766b2b66101348fa66213e88b861b49"],
  ["js/quiz-screen.js", "0a036194ae23415d58199af8b9e7919221de887c49f3a163d5f998da8009f1a1"],
  ["js/quiz.js", "048a3aed762392266a507941ed6fd0eba8617fdd15c692e2c76398eb14b5ff87"],
  ["js/screens.js", "2cfe0aa3565970b4454858a127aaff25c03657825382617d121108ce61d532aa"],
  ["js/session.js", "5b905c8a188aeff067c776b19b5ee7ac83da6d29bd0d5ce6ed58570ba06a0e72"],
  ["js/srs.js", "26ade0cbcb4891716137bae7a241fb4fda022d45f62b70fab5d268f0ab2a2f81"],
  ["js/stats.js", "1032ee940d249b159f7250500ec665f3763a746936b37b13bca620c487e7d306"],
  ["js/storage.js", "a8ad4b2d43d658be447657886100faea06eb8e2e1606e721cbdc6c4f4556027d"],
  ["js/ui.js", "87f94b183665520dfc41330c4133adbaffed40440916bc1d5281b1ee7673f7af"],
  ["js/update.js", "2b5117c43bac465d814d339b2dbbd68c13768b6c5674976b7c379b29eed94af2"],
  ["js/viewer.js", "6d03e305bdf09cb0c9f68c798b76f3c0299732efc0384de27f73dcbd0d3789fd"],
  ["js/weak-screen.js", "82553bcd07c2df727aa2775917e1137c3e406bef1e6bba3bfe040ccdd12721da"],
  ["js/weak.js", "dcff73b83cc130abf8825c699100a12ce93b7abd2244996355457ff462a70030"],
  ["js/weekly-screen.js", "66c87d5c5c70b7d7a3c43c07abca8604d1ba26a4507649d06c9489e28fc358ab"],
  ["js/weekly.js", "cbabc28060ce6e803d3a3897553d7e84af59c0cd39b4f8016272fa5e6547fe6d"],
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
