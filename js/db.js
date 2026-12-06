// 学習記録の保存（IndexedDB）。
//   settings … 設定（key → 値）
//   sessions … 出題中のセッション（"current" の1件。中断・再開に使う）
//   attempts … 解答の記録（1回の解答 = 1件。週次レポートや苦手の集計に使う。設計書 7.4 の項目）
//   cards    … 穴ごとの復習の状態（⑤復習機能で使う。穴ID → 段階・次回日 など）
// IndexedDB が使えない環境（プライベートブラウズ等）では、メモリに保存する（画面を閉じると消える）。

const DB_NAME = "joubun-anaume";
const DB_VERSION = 1;
const STORES = {
  settings: { keyPath: "key" },
  sessions: { keyPath: "key" },
  attempts: { keyPath: "id", autoIncrement: true, indexes: [["answeredAt", "answeredAt"], ["holeId", "holeId"]] },
  cards: { keyPath: "holeId" },
};

let dbPromise = null;
export let persistent = true;          // false ならメモリ保存（画面に注意を出す）
const memory = Object.fromEntries(Object.keys(STORES).map((k) => [k, new Map()]));
let memoryId = 0;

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
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { persistent = false; resolve(null); };
    request.onblocked = () => { persistent = false; resolve(null); };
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
    const result = action(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(result?.result ?? result);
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
  await new Promise((resolve, reject) => {
    const tx = db.transaction(names, "readwrite");
    for (const name of names) {
      const store = tx.objectStore(name);
      store.clear();
      for (const value of contents[name]) store.put(value);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("保存を取り消しました"));
  });
}

/** 設定（key → value）。 */
export async function getSetting(key) {
  return (await get("settings", key))?.value;
}

export async function setSetting(key, value) {
  return put("settings", { key, value });
}
