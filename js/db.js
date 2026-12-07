// 学習記録の保存（IndexedDB）。
//   settings … 設定（key → 値）
//   sessions … 出題中のセッション（"current" の1件。中断・再開に使う）
//   attempts … 解答の記録（1回の解答 = 1件。週次レポートや苦手の集計に使う。設計書 7.4 の項目）
//   cards    … 穴ごとの復習の状態（⑤復習機能で使う。穴ID → 段階・次回日 など）
//   stats    … 集計（苦手条文の条ごとの集計など。stats.js）。解答の記録から作り直せるので、書き出しファイルには入れない
// IndexedDB が使えない環境（プライベートブラウズ等）では、メモリに保存する（画面を閉じると消える）。
//
// 版（DB_VERSION）の履歴：1 = settings・sessions・attempts・cards、2 = stats を追加（既存の 4 つはそのまま）

const DB_NAME = "joubun-anaume";
const DB_VERSION = 2;
const STORES = {
  settings: { keyPath: "key" },
  sessions: { keyPath: "key" },
  attempts: { keyPath: "id", autoIncrement: true, indexes: [["answeredAt", "answeredAt"], ["holeId", "holeId"]] },
  cards: { keyPath: "holeId" },
  stats: { keyPath: "key" },
};

let dbPromise = null;
export let persistent = true;          // false ならメモリ保存（画面に注意を出す）
const memory = Object.fromEntries(Object.keys(STORES).map((k) => [k, new Map()]));
let memoryId = 0;
const handlers = { blocked: null, versionchange: null };

/**
 * 版を上げるときに、古い版のアプリがほかの画面（タブ・ウィンドウ）で開いたままだと、版の更新が待たされる。
 * そのときに呼ぶ関数（画面に「ほかの画面を閉じてください」と出す）。閉じられると、そのまま続きから動く。
 */
export function onBlocked(fn) { handlers.blocked = fn; }

/** ほかの画面で、このアプリの新しい版が DB の版を上げようとしたときに呼ぶ関数（この画面は DB を閉じる）。 */
export function onVersionChange(fn) { handlers.versionchange = fn; }

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      persistent = false;
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const [name, def] of Object.entries(STORES)) {
        if (db.objectStoreNames.contains(name)) continue;
        const store = db.createObjectStore(name, { keyPath: def.keyPath, autoIncrement: !!def.autoIncrement });
        for (const [indexName, keyPath] of def.indexes ?? []) store.createIndex(indexName, keyPath);
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      // 新しい版が版を上げられるよう、この画面の接続を閉じる（閉じないと、新しい版の画面が待たされる）
      db.onversionchange = () => {
        db.close();
        handlers.versionchange?.();
      };
      resolve(db);
    };
    request.onerror = () => { persistent = false; resolve(null); };
    // 待たされているだけなので、メモリ保存には切り替えない（切り替えると、記録が保存されなくなる）
    request.onblocked = () => handlers.blocked?.();
  });
  return dbPromise;
}

function run(storeName, mode, action) {
  return open().then((db) => new Promise((resolve, reject) => {
    if (!db) {
      resolve(action(null));
      return;
    }
    const tx = db.transaction(storeName, mode);
    const request = action(tx.objectStore(storeName));
    // 結果は request.result（ないキーを get したときは undefined）。
    // 以前は「undefined なら request そのもの」を返していて、ないキーの get が空でない値になっていた
    tx.oncomplete = () => resolve(request instanceof IDBRequest ? request.result : request);
    tx.onerror = () => reject(tx.error);
  }));
}

export async function get(storeName, key) {
  const db = await open();
  if (!db) return memory[storeName].get(key);
  return run(storeName, "readonly", (store) => store.get(key));
}

export async function put(storeName, value) {
  const db = await open();
  if (!db) {
    const def = STORES[storeName];
    const v = { ...value };
    if (def.autoIncrement && v[def.keyPath] === undefined) v[def.keyPath] = ++memoryId;
    memory[storeName].set(v[def.keyPath], v);
    return v[def.keyPath];
  }
  return run(storeName, "readwrite", (store) => store.put(value));
}

export async function remove(storeName, key) {
  const db = await open();
  if (!db) {
    memory[storeName].delete(key);
    return;
  }
  return run(storeName, "readwrite", (store) => store.delete(key));
}

export async function getAll(storeName) {
  const db = await open();
  if (!db) return [...memory[storeName].values()];
  return run(storeName, "readonly", (store) => store.getAll());
}

export async function count(storeName) {
  const db = await open();
  if (!db) return memory[storeName].size;
  return run(storeName, "readonly", (store) => store.count());
}

/** 索引（indexName）の順で最初の 1 件。なければ undefined（例：いちばん古い解答）。 */
export async function first(storeName, indexName) {
  const db = await open();
  if (!db) {
    return [...memory[storeName].values()].sort((a, b) => String(a[indexName]).localeCompare(String(b[indexName])))[0];
  }
  return (await run(storeName, "readonly", (store) => store.index(indexName).getAll(null, 1)))[0];
}

/** 索引（indexName）の値が lower 以上・upper 未満のもの（例：ある週の解答）。 */
export async function getRange(storeName, indexName, lower, upper) {
  const db = await open();
  if (!db) return [...memory[storeName].values()].filter((v) => v[indexName] >= lower && v[indexName] < upper);
  return run(storeName, "readonly", (store) => store.index(indexName).getAll(IDBKeyRange.bound(lower, upper, false, true)));
}

/** 保存場所の最後のキー（解答の記録なら、いちばん新しい解答の番号）。空なら null。 */
export async function lastKey(storeName) {
  const db = await open();
  if (!db) {
    const keys = [...memory[storeName].keys()];
    return keys.length ? keys.reduce((a, b) => (a > b ? a : b)) : null;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    let key = null;
    tx.objectStore(storeName).openKeyCursor(null, "prev").onsuccess = (e) => { key = e.target.result?.key ?? null; };
    tx.oncomplete = () => resolve(key);
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * 解答を 1 件足し、関係するほかの保存場所（復習の状態・集計・セッション）も、同じトランザクションで書く。
 * 途中で失敗したら、どれも書かれない（記録が食い違わないように）。
 *   puts：[[保存場所, 値], …]
 *   afterId(id)：解答の番号が決まってから書く [[保存場所, 値], …]（集計の「最後に反映した解答の番号」）
 * 戻り値は解答の番号。
 */
export async function addAttempt(attempt, puts, afterId = () => []) {
  const db = await open();
  if (!db) {
    const id = ++memoryId;
    memory.attempts.set(id, { ...attempt, id });
    for (const [name, value] of [...puts, ...afterId(id)]) memory[name].set(value[STORES[name].keyPath], { ...value });
    return id;
  }
  return inTransaction(db, Object.keys(STORES), (tx, done) => {
    const request = tx.objectStore("attempts").add(attempt);
    request.onsuccess = () => {
      for (const [name, value] of afterId(request.result)) tx.objectStore(name).put(value);
      done(request.result);
    };
    for (const [name, value] of puts) tx.objectStore(name).put(value);
  });
}

/**
 * 1 つのトランザクションで書く。write(tx, done) の途中で例外が起きたら、トランザクションを取り消す
 * （IndexedDB は、こちらの処理で起きた例外では自動で取り消さず、それまでに書いた分を保存してしまうため）。
 * done(値) で渡した値を、書き終えたときに返す。
 */
function inTransaction(db, names, write) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, "readwrite");
    let value;
    let failure = null;
    const fail = (error) => {
      failure ??= error;
      try { tx.abort(); } catch { /* もう終わっている */ }
    };
    tx.oncomplete = () => resolve(value);
    tx.onerror = () => reject(failure ?? tx.error);
    tx.onabort = () => reject(failure ?? tx.error ?? new Error("保存を取り消しました"));
    try {
      write(tx, (v) => { value = v; }, fail);
    } catch (error) {
      fail(error);
    }
  });
}

/**
 * いくつかの保存場所の中身を、まとめて入れ替える（読み込み・リセットに使う）。
 * contents は { 保存場所の名前: [新しい中身の配列] }。1 つのトランザクションで行うので、途中で失敗したら何も変わらない。
 */
export async function replaceStores(contents) {
  const names = Object.keys(contents);
  const db = await open();
  if (!db) {
    for (const name of names) {
      memory[name].clear();
      for (const value of contents[name]) {
        const key = value[STORES[name].keyPath] ?? ++memoryId;
        if (typeof key === "number") memoryId = Math.max(memoryId, key);   // 読み込んだ番号と重ならないように
        memory[name].set(key, value);
      }
    }
    return;
  }
  await inTransaction(db, names, (tx) => {
    for (const name of names) {
      const store = tx.objectStore(name);
      store.clear();
      for (const value of contents[name]) store.put(value);
    }
  });
}

/** 設定（key → value）。 */
export async function getSetting(key) {
  return (await get("settings", key))?.value;
}

export async function setSetting(key, value) {
  return put("settings", { key, value });
}
