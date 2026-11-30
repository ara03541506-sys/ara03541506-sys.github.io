const SESSION_KEY = "kutsudokiAccountSessionV1";
const messages = {
  invalid_credentials_format: "IDは半角英数字・_・-の4〜32文字、パスワードは半角12〜64文字で入力してください。",
  invalid_login: "IDまたはパスワードが正しくありません。",
  id_unavailable: "このIDは使用できません。別のIDを入力してください。",
  password_not_allowed: "このパスワードは使用できません。別のパスワードを入力してください。",
  invalid_recovery: "IDまたは復旧コードが正しくないか、現在使用できません。",
  recovery_incomplete: "変更を完了できませんでした。少し待ってから同じ復旧コードで再試行してください。",
  too_many_requests: "操作が続いています。しばらく待ってから再試行してください。",
  record_conflict: "別の画面で記録が変更されています。ブラウザを再読み込みして最新の記録を確認してから編集してください。",
  invalid_record: "記録の内容を確認してください。",
  session_expired: "ログインの有効期限が切れました。もう一度ログインしてください。",
  unavailable_origin: "ログインは専用のアプリURLで利用できます。",
  server_not_configured: "ログイン機能は現在準備中です。",
  origin_not_allowed: "このURLではログイン機能を利用できません。",
  storage_error: "記録を保存・取得できませんでした。通信を確認して再試行してください。",
  auth_unavailable: "現在ログインを完了できません。時間をおいて再試行してください。",
};
export class ShoeAccountError extends Error {
  constructor(code, status = 0) { super(messages[code] || "処理の完了を確認できませんでした。入力内容を残したまま、接続を確認して再試行してください。"); this.code = code; this.status = status; }
}

export function createShoeAccount({ url = "", publishableKey = "", origin = "", blogOrigin = "", appOrigin = "", enabled = false,
  fetcher = globalThis.fetch, persistentStorage = globalThis.localStorage, temporaryStorage = globalThis.sessionStorage, now = () => Date.now() } = {}) {
  let allowed = false;
  try {
    const parsed = new URL(appOrigin);
    allowed = enabled && Boolean(url && publishableKey) && parsed.origin === appOrigin && origin === appOrigin && origin !== blogOrigin &&
      (parsed.protocol === "https:" || ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname));
  } catch { /* An unconfigured or shared blog origin must never persist tokens. */ }
  let account = null;
  let session = null;
  let remembered = false;
  let refreshPending = null;
  let generation = 0;
  let expiredCallback = () => {};
  const removeStoredSession = () => {
    for (const storage of [persistentStorage, temporaryStorage]) {
      try { storage?.removeItem(SESSION_KEY); } catch { /* Private-mode storage may be unavailable. */ }
    }
  };
  const clear = () => { generation += 1; account = null; session = null; refreshPending = null; removeStoredSession(); };
  const expire = () => { clear(); expiredCallback(); };
  const storedSession = () => {
    if (!allowed) return null;
    for (const [storage, remember] of [[persistentStorage, true], [temporaryStorage, false]]) {
      try {
        const value = JSON.parse(storage?.getItem(SESSION_KEY) || "null");
        if (value && typeof value.refreshToken === "string" && value.refreshToken.length >= 10 && value.refreshToken.length <= 4096) return { ...value, remember };
      } catch { /* Invalid local state is never treated as authentication. */ }
    }
    return null;
  };
  const adopt = (result, remember) => {
    if (!result?.session) return false;
    if (!result.account || typeof result.account.id !== "string" || typeof result.account.loginId !== "string" ||
        typeof result.session.accessToken !== "string" || typeof result.session.refreshToken !== "string" || !Number.isFinite(result.session.expiresAt)) throw new ShoeAccountError("invalid_response");
    account = result.account;
    session = result.session;
    remembered = remember;
    removeStoredSession();
    // Passwords, recovery codes and private records are never cached here.
    try { (remember ? persistentStorage : temporaryStorage)?.setItem(SESSION_KEY, JSON.stringify({ refreshToken: session.refreshToken })); } catch { /* This session can still be used in memory. */ }
    return true;
  };
  async function send(body, token) {
    if (!allowed) throw new ShoeAccountError("unavailable_origin");
    let response;
    try {
      response = await fetcher(`${url}/functions/v1/kutsudoki-account`, { method: "POST", cache: "no-store", credentials: "omit",
        signal: globalThis.AbortSignal?.timeout?.(20000),
        headers: { apikey: publishableKey, "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    } catch { throw new ShoeAccountError("network_error"); }
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new ShoeAccountError(data?.error || "server_error", response.status);
    if (!data || typeof data !== "object") throw new ShoeAccountError("invalid_response");
    return data;
  }
  async function refresh() {
    if (refreshPending) return refreshPending;
    // A remembered session may have been rotated by another tab.
    const saved = session ? (remembered && storedSession()) || { refreshToken: session.refreshToken, remember: remembered } : storedSession();
    if (!saved) return false;
    const currentGeneration = generation;
    refreshPending = (async () => {
      try {
        const result = await send({ action: "refresh", refreshToken: saved.refreshToken });
        if (generation !== currentGeneration) throw new ShoeAccountError("session_expired", 401);
        if (account && result.account?.id !== account.id) {
          expire();
          throw new ShoeAccountError("session_expired", 401);
        }
        if (!adopt(result, saved.remember)) throw new ShoeAccountError("invalid_response");
        return true;
      } catch (error) {
        if (generation === currentGeneration && error.status === 401) expire();
        throw error;
      } finally { if (generation === currentGeneration) refreshPending = null; }
    })();
    return refreshPending;
  }
  async function privateRequest(body) {
    const currentGeneration = generation;
    const checkedSend = async () => {
      const result = await send(body, session.accessToken);
      if (generation !== currentGeneration) throw new ShoeAccountError("session_expired", 401);
      return result;
    };
    if (!session || session.expiresAt * 1000 <= now() + 60000) await refresh();
    if (!session || generation !== currentGeneration) throw new ShoeAccountError("session_expired", 401);
    try { return await checkedSend(); }
    catch (error) {
      if (generation !== currentGeneration) throw error;
      if (error.status !== 401) throw error;
      await refresh();
      if (!session) throw new ShoeAccountError("session_expired", 401);
      try { return await checkedSend(); }
      catch (retryError) { if (generation === currentGeneration && retryError.status === 401) expire(); throw retryError; }
    }
  }
  return {
    get available() { return allowed; },
    get account() { return account; },
    get signedIn() { return Boolean(account && session); },
    get hasSavedSession() { return Boolean(storedSession()); },
    onExpired(callback) { expiredCallback = callback; },
    async authenticate(action, values, remember = false) {
      if (!["register", "login", "recover"].includes(action)) throw new ShoeAccountError("invalid_request");
      const currentGeneration = ++generation;
      refreshPending = null;
      const result = await send({ ...values, action });
      if (generation !== currentGeneration) throw new ShoeAccountError("session_expired", 401);
      if (!adopt(result, remember)) clear();
      return result;
    },
    restore: refresh,
    async listRecords() {
      let offset = 0;
      const records = [];
      for (;;) {
        const page = await privateRequest({ action: "list", offset });
        if (!Array.isArray(page.records) || records.length + page.records.length > 1000) throw new ShoeAccountError("invalid_response");
        records.push(...page.records);
        if (page.nextOffset === null) break;
        if (!Number.isInteger(page.nextOffset) || page.nextOffset <= offset || page.nextOffset > 1000) throw new ShoeAccountError("invalid_response");
        offset = page.nextOffset;
      }
      return records;
    },
    async saveRecord(record) {
      const result = await privateRequest({ action: "save", record, expectedVersion: record.cloudVersion || 0 });
      if (!result.record || result.record.id !== record.id || !Number.isInteger(result.record.cloudVersion) || result.record.cloudVersion < 1) throw new ShoeAccountError("invalid_response");
      return result.record;
    },
    async deleteRecord(record) { return privateRequest({ action: "delete", id: record.id, expectedVersion: record.cloudVersion }); },
    async logout() {
      let error;
      try { if (session) await privateRequest({ action: "logout" }); } catch (caught) { error = caught; }
      finally { clear(); }
      return error;
    },
  };
}
