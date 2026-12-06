// 学習記録を「消されにくい保存」にする申請（navigator.storage.persist()）と、その状態。設計書 6.5。
//
// ブラウザは、端末の空き容量が少なくなると、サイトの保存データ（学習記録を含む）を自動で消すことがある。
// 「消されにくい保存」が許可されると、自動では消されなくなる（ブラウザのデータ削除・アンインストールでは消える）。
// Chrome は申請しても画面に何も出さず、使い方（ホーム画面に追加したか など）から判断して許可する。
// 許可されないこともあるので、許可されていないときはバックアップを強めに促す（backup.js の backupStatus）。

let request = null;

/** アプリの起動時に呼ぶ。まだ許可されていなければ申請する。戻り値は申請の結果（true／false／null＝申請できない）。 */
export function requestPersistence() {
  request ??= (async () => {
    const storage = navigator.storage;
    if (!storage?.persist || !storage.persisted) return null;
    if (await storage.persisted()) return true;
    return storage.persist();
  })().catch(() => null);
  return request;
}

/** もう一度申請する（設定・データ画面のボタン）。 */
export function requestPersistenceAgain() {
  request = null;
  return requestPersistence();
}

/** 消されにくい保存の状態：true（許可済み）／false（許可されていない）／null（このブラウザでは申請できない）。 */
export async function persistence() {
  const storage = navigator.storage;
  if (!storage?.persist || !storage.persisted) return null;
  // 起動時の申請の結果を少しだけ待つ（申請の確認を画面に出すブラウザもあるので、待ちすぎない）
  if (request) await Promise.race([request, new Promise((resolve) => setTimeout(resolve, 500))]);
  return storage.persisted().catch(() => null);
}

/** このサイトが使っている保存領域の量（MB。分からなければ null）。 */
export async function usageMB() {
  const estimate = await navigator.storage?.estimate?.().catch(() => null);
  return estimate?.usage != null ? Math.round((estimate.usage / 1024 / 1024) * 10) / 10 : null;
}
