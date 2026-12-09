// オフライン対応と「新しい版があります」のしくみ（Service Worker）。設計書 6.4。
//
// - 公開版だけで動く（開発中の app/ では登録しない。index.html に app-version がある版だけ登録する）。
// - 下の VERSION・REVISION・FILES は tools/publish.py が公開するときに書き換える。
// - 版ごとに 1 つの保存領域（joubun-anaume-<改正ID>-<版>）に、その版のファイル一式を入れる。
//   一式そろって中身（SHA-256）が合ったときだけ新しい版として準備し、合わなければ準備をやめる（次に開いたときにやり直す）。
// - 新しい版の準備ができても、すぐには切り替えない。画面の「更新する」を押したときに切り替え、古い版の保存領域を消す。

const VERSION = "6fbf0d6f11";
const REVISION = "334AC0000000121_20260624_508AC0000000046+334AC0000000123_20260521_504AC0000000048";
const FILES = [
  ["css/base.css", "02cca12c836360d5e93e6e2cf0a2e694407c12ed5da581cad9b27dc3156e9b03"],
  ["css/screen-common.css", "fe10808c4b9a07520285c07fd937a0aaaacf3fd505d51074eb34f7e9c3a5683d"],
  ["css/screen-data.css", "60ffcfd8b96ba3b5086a46f1a303500b58d4e50a36ff64a034d50a58b7986d3c"],
  ["css/screen-home.css", "a986339e01de364dedbf83480e637f626b9361be3cc3278b96e3affba6da3dbe"],
  ["css/screen-quiz.css", "6d398c236f573eee048db51fe9317c40bdf5bd414e67c108970ef5ed119bbb79"],
  ["css/screen-result.css", "4541c6ef890c0dfd818338e40202e474acf11e0cf81638d95cc3734a0b7e94e0"],
  ["css/screen-setup.css", "657e8530d33727e18fbe7af72314dc1bcd9eaf33feb1e6e483f58af8a2fdd2e1"],
  ["css/screen-weak.css", "7fe66b1d09d634707dcb2476acfe719da071f8c03a3a2f856624315f9a97ca6d"],
  ["css/screen-weekly.css", "6b46044a95cdd8cd45760ac2daf957663941fb238a56bbff0dbfc6b2c6991677"],
  ["css/viewer.css", "cf9d94f0503fdce7ddc069320e1ca1a258d2bb1a85b04a20eb2e9d103622db21"],
  ["data/laws.json", "734ed78218f8c287d98b521006520aaa86b4a1579f73db04991a1dce4f897ead"],
  ["data/patent.json", "65b2d8b2a341ea98685de4afe23e101fa7a2125817677a2b0649d98b08427c35"],
  ["data/utility.json", "93c26e514c66a07dff96678d6cfa74e4c6df84c62382610892d959cd9a23c285"],
  ["icons/icon-192.png", "a02b7ccb00dc1c555959363ba7c01d323005f977fa1f2af0906ef0a8586aaf2a"],
  ["icons/icon-512.png", "aaccfad42924cb52fb2224ef747ce524273cf560d5d116623668688677a9809f"],
  ["icons/icon-maskable-512.png", "d28c4241d19a8573ddfd788077817086ae33f1b8930b5331346bac1792856807"],
  ["index.html", "5698dfc1e25da2e94f9fd8be579a31b3306d1a5184ce65a97ec81fa6f92422a3"],
  ["js/annotate.js", "4c73827272bdef1c6c49d7f0ba02bc4e40de776c8439321d790bad2f6d5db825"],
  ["js/backup.js", "164b0c4a2a8b7b0bac7d2a3ab092df718898b7f30664bb75f5cbaaee3be4df14"],
  ["js/data.js", "388aea6b521ea9a48ffb56f11ce5e95d40510f025050e597a1d935b768aa6d67"],
  ["js/db.js", "33f4984d54fa82dd1fd3af2737e24567a54f72793a4a881fa76a1c3d431f7737"],
  ["js/main.js", "1b46278dab18c231073d3d8ed561c2c5b73ac7d5c733e4800ae6818460c2b75b"],
  ["js/normalize.js", "c31b974426a3deecf46328e43c7266912766b2b66101348fa66213e88b861b49"],
  ["js/quiz-screen.js", "a9895f41cb43ea4c974b6a33bd6023d363303e1a2988a75ea7095427860778e0"],
  ["js/quiz.js", "d86ae7f6ddfa9dcf14e5008433b425a2bc901b1853379538607bb94f861a8c87"],
  ["js/screens.js", "060cc3ae8e6f975d9a0d800a1c987382218f058e65c24cfd086fa3f9ffbbd4a8"],
  ["js/session.js", "6e081c810a7beb3c5214b4ab5201bb53a4eca4eb6d529252ca317e61806b3315"],
  ["js/srs.js", "26ade0cbcb4891716137bae7a241fb4fda022d45f62b70fab5d268f0ab2a2f81"],
  ["js/stats.js", "1032ee940d249b159f7250500ec665f3763a746936b37b13bca620c487e7d306"],
  ["js/storage.js", "a8ad4b2d43d658be447657886100faea06eb8e2e1606e721cbdc6c4f4556027d"],
  ["js/ui.js", "87f94b183665520dfc41330c4133adbaffed40440916bc1d5281b1ee7673f7af"],
  ["js/update.js", "2b5117c43bac465d814d339b2dbbd68c13768b6c5674976b7c379b29eed94af2"],
  ["js/viewer.js", "04a1b15f59ccda8705fe3ca602f23906e5b3cd97741c652e66c88253496fed4f"],
  ["js/weak-screen.js", "b296a38027bc0ce701c014d37eb8b00522cdd88962b3f93f6bcf483e057585ca"],
  ["js/weak.js", "dcff73b83cc130abf8825c699100a12ce93b7abd2244996355457ff462a70030"],
  ["js/weekly-screen.js", "b444ec6093d771f49a1f99225f5406e8ec715d9045b728663813b3070a4fc723"],
  ["js/weekly.js", "fddfb8030bf38fdc68e9171465973f6ea2a38c061ad21b235a0eb525b985da1e"],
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
