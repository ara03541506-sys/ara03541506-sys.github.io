const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sdkOptions = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const encoder = new TextEncoder();

class AccountError extends Error {
  constructor(code, status = 400) { super(code); this.code = code; this.status = status; }
}
const fail = (code, status) => { throw new AccountError(code, status); };
const loginId = (value) => {
  if (typeof value !== "string") return null;
  const normalized = value.normalize("NFKC").trim().toLowerCase();
  return /^[a-z0-9_-]{4,32}$/.test(normalized) ? normalized : null;
};
const passwordOK = (value) => typeof value === "string" && /^[\x20-\x7e]{12,64}$/.test(value) && /\S/.test(value);
const clean = (value) => typeof value === "string" ? value.normalize("NFKC").replace(/\s+/g, " ").trim() : "";
const hex = (bytes) => [...new Uint8Array(bytes)].map((value) => value.toString(16).padStart(2, "0")).join("");
const hash = async (value) => hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
const recoveryCode = () => `KDR1-${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;

async function readBody(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get("content-type") || "")) fail("invalid_request", 415);
  const reader = request.body?.getReader();
  if (!reader) fail("invalid_request");
  let size = 0;
  const chunks = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 16384) { await reader.cancel(); fail("request_too_large", 413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let body;
  try { body = JSON.parse(new TextDecoder().decode(bytes)); } catch { fail("invalid_request"); }
  if (!body || Array.isArray(body) || typeof body !== "object") fail("invalid_request");
  return body;
}

function sanitizeRecord(value, contributorId) {
  if (!value || typeof value !== "object" || !UUID.test(value.id || "")) fail("invalid_record");
  const record = {
    id: value.id.toLowerCase(),
    shoeName: clean(value.shoeName), manufacturer: clean(value.manufacturer), modelName: clean(value.modelName),
    pairLabel: clean(value.pairLabel), lifecycle: value.lifecycle, distance: value.distance,
    shareStatus: value.shareStatus, structuredNames: value.structuredNames === true, pendingUpdate: value.pendingUpdate === true,
    contributionClientId: UUID.test(value.contributionClientId || "") ? value.contributionClientId : contributorId,
    createdAt: value.createdAt,
  };
  if (record.shoeName.length < 2 || record.shoeName.length > 80 || record.manufacturer.length > 40 ||
      record.modelName.length < 2 || record.modelName.length > 80 || record.pairLabel.length > 40 ||
      !["active", "retired"].includes(record.lifecycle) || !["private", "failed", "shared"].includes(record.shareStatus) ||
      typeof record.distance !== "number" || !Number.isFinite(record.distance) ||
      record.distance < (record.lifecycle === "retired" ? 10 : 0) || record.distance > 3000 ||
      [record.shoeName, record.manufacturer, record.modelName, record.pairLabel].some((text) => /[<>\u0000-\u001f]/.test(text)) ||
      typeof record.createdAt !== "string" || !Number.isFinite(Date.parse(record.createdAt))) fail("invalid_record");
  record.distance = Math.round(record.distance * 10) / 10;
  record.createdAt = new Date(record.createdAt).toISOString();
  if (record.lifecycle === "active") { record.shareStatus = "private"; record.pendingUpdate = false; }
  return record;
}

function tokenClaims(token) {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, "=")));
  } catch { fail("session_expired", 401); }
}
function publicSession(session) {
  return session ? { accessToken: session.access_token, refreshToken: session.refresh_token,
    expiresAt: session.expires_at ?? Math.floor(Date.now() / 1000) + session.expires_in } : null;
}
const publicAccount = (account) => ({ id: account.user_id, loginId: account.login_id, contributorId: account.contributor_id });

export function createAccountHandler({ createClient, config, logger = console }) {
  const origins = new Set(config.origins.filter((origin) => {
    try {
      const url = new URL(origin);
      return origin === url.origin && origin !== config.blogOrigin &&
        (url.protocol === "https:" || ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname));
    } catch { return false; }
  }));
  let hmacKey;
  const getHmacKey = () => hmacKey ||= crypto.subtle.importKey("raw", encoder.encode(config.rateSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const limiterKey = async (value) => hex(await crypto.subtle.sign("HMAC", await getHmacKey(), encoder.encode(value)));
  const getAccount = async (admin, column, value) => {
    const { data, error } = await admin.from("kutsudoki_accounts").select("*").eq(column, value).maybeSingle();
    if (error) fail("storage_error", 503);
    return data;
  };
  const rateLimit = async (admin, category, identity, limit, seconds) => {
    const { data, error } = await admin.rpc("take_kutsudoki_rate_limit", {
      p_key: `${category}:${await limiterKey(identity)}`, p_limit: limit, p_seconds: seconds,
    });
    if (error) fail("storage_error", 503);
    if (data !== true) fail("too_many_requests", 429);
  };
  const signIn = (auth, account, password) => auth.auth.signInWithPassword({ email: account.auth_alias, password });
  const authenticated = async (admin, request) => {
    const token = request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9._-]{20,8192})$/)?.[1];
    if (!token) fail("session_expired", 401);
    // Signature/expiry validation happens at Auth, before interpreting claims.
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) fail("session_expired", 401);
    const account = await getAccount(admin, "user_id", data.user.id);
    const claims = tokenClaims(token);
    if (!account || claims.sub !== data.user.id || claims.app_metadata?.kutsudoki_version !== account.auth_version) fail("session_expired", 401);
    return { account, token, client: createClient(config.url, config.publishableKey, {
      ...sdkOptions, global: { headers: { Authorization: `Bearer ${token}` } },
    }) };
  };

  return async function accountHandler(request) {
    const origin = request.headers.get("origin");
    const headers = {
      "Access-Control-Allow-Origin": origin && origins.has(origin) ? origin : "",
      "Access-Control-Allow-Headers": "apikey, authorization, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin",
      "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    };
    const respond = (body, status = 200) => new Response(JSON.stringify(body), { status, headers });
    if (!origin || !origins.has(origin)) return respond({ error: "origin_not_allowed" }, 403);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return respond({ error: "method_not_allowed" }, 405);
    if (!config.url || !config.secretKey || !config.publishableKey || config.rateSecret.length < 32) return respond({ error: "server_not_configured" }, 503);
    if (request.headers.get("apikey") !== config.publishableKey) return respond({ error: "invalid_api_key" }, 401);
    try {
      const body = await readBody(request);
      const admin = createClient(config.url, config.secretKey, sdkOptions);
      const auth = createClient(config.url, config.publishableKey, sdkOptions);
      // Forwarded addresses are a supplemental signal, not proof of identity.
      // ID/global budgets below remain effective even if a proxy header is forged.
      const source = request.headers.get("x-forwarded-for")?.split(",").at(-1).trim() || "unknown";
      await rateLimit(admin, "ip", source, 180, 60);
      if (["register", "login", "recover"].includes(body.action)) {
        const id = loginId(body.loginId);
        if (!id || !passwordOK(body.action === "recover" ? body.newPassword : body.password)) fail("invalid_credentials_format");
        await rateLimit(admin, body.action + "-ip", source, body.action === "login" ? 30 : 5, body.action === "login" ? 900 : 3600);
        await rateLimit(admin, body.action + "-id", id, body.action === "login" ? 15 : 5, 900);
        if (body.action !== "login") await rateLimit(admin, body.action + "-global", "all", 50, 3600);
        if (body.action === "register") {
          if (await getAccount(admin, "login_id", id)) fail("id_unavailable", 409);
          const alias = `${crypto.randomUUID()}@accounts.kutsudoki.invalid`;
          const version = crypto.randomUUID();
          const code = recoveryCode();
          const { data, error } = await admin.auth.admin.createUser({ email: alias, password: body.password,
            email_confirm: true, app_metadata: { kutsudoki_version: version } });
          if (error || !data.user) fail(error?.code === "weak_password" ? "password_not_allowed" : "auth_unavailable", error?.code === "weak_password" ? 400 : 503);
          const newAccount = { user_id: data.user.id, login_id: id, auth_alias: alias, auth_version: version,
            contributor_id: crypto.randomUUID(), recovery_hash: await hash(code) };
          const { error: insertError } = await admin.from("kutsudoki_accounts").insert(newAccount);
          if (insertError) {
            await admin.auth.admin.deleteUser(data.user.id);
            fail(insertError.code === "23505" ? "id_unavailable" : "storage_error", insertError.code === "23505" ? 409 : 503);
          }
          const signed = await signIn(auth, newAccount, body.password);
          return respond({ account: publicAccount(newAccount), session: publicSession(signed.data?.session), recoveryCode: code }, 201);
        }
        if (body.action === "login") {
          const account = await getAccount(admin, "login_id", id);
          // Unknown IDs still go through Auth's password verification endpoint.
          const signed = await signIn(auth, account || { auth_alias: "unregistered@accounts.kutsudoki.invalid" }, body.password);
          if (!account || signed.error || signed.data.user?.id !== account.user_id ||
              tokenClaims(signed.data.session?.access_token || "").app_metadata?.kutsudoki_version !== account.auth_version) fail("invalid_login", 401);
          return respond({ account: publicAccount(account), session: publicSession(signed.data.session) });
        }
        const suppliedCode = typeof body.recoveryCode === "string" ? body.recoveryCode.trim() : "";
        if (!/^KDR1-[A-Za-z0-9_-]{43}$/.test(suppliedCode)) fail("invalid_recovery", 401);
        const lease = crypto.randomUUID();
        const { data: rows, error: leaseError } = await admin.rpc("begin_kutsudoki_recovery", { p_login_id: id, p_hash: await hash(suppliedCode), p_lease: lease });
        if (leaseError) fail("storage_error", 503);
        const account = rows?.[0];
        if (!account) fail("invalid_recovery", 401);
        const nextCode = recoveryCode();
        const nextVersion = crypto.randomUUID();
        try {
          const updated = await admin.auth.admin.updateUserById(account.user_id, { password: body.newPassword, app_metadata: { kutsudoki_version: nextVersion } });
          if (updated.error?.code === "same_password") {
            const metadata = await admin.auth.admin.updateUserById(account.user_id, { app_metadata: { kutsudoki_version: nextVersion } });
            if (metadata.error) fail("recovery_incomplete", 503);
          } else if (updated.error) fail("recovery_incomplete", 503);
          const temporary = await signIn(auth, account, body.newPassword);
          if (temporary.error || !temporary.data.session) fail("recovery_incomplete", 503);
          const revoked = await admin.auth.admin.signOut(temporary.data.session.access_token, "global");
          if (revoked.error) fail("recovery_incomplete", 503);
          const { data: finished, error: finishError } = await admin.rpc("finish_kutsudoki_recovery", {
            p_user_id: account.user_id, p_lease: lease, p_hash: await hash(nextCode), p_version: nextVersion,
          });
          if (finishError || finished !== true) fail("recovery_incomplete", 503);
        } catch (error) {
          await admin.rpc("cancel_kutsudoki_recovery", { p_user_id: account.user_id, p_lease: lease });
          throw error;
        }
        const current = await getAccount(admin, "user_id", account.user_id);
        const signed = await signIn(auth, current, body.newPassword);
        return respond({ account: publicAccount(current), session: publicSession(signed.data?.session), recoveryCode: nextCode });
      }
      if (body.action === "refresh") {
        await rateLimit(admin, "refresh-ip", source, 60, 900);
        if (typeof body.refreshToken !== "string" || body.refreshToken.length > 4096 || body.refreshToken.length < 10) fail("session_expired", 401);
        const signed = await auth.auth.refreshSession({ refresh_token: body.refreshToken });
        if (signed.error || !signed.data?.user || !signed.data.session) fail("session_expired", 401);
        const account = await getAccount(admin, "user_id", signed.data.user.id);
        if (!account || tokenClaims(signed.data.session.access_token).app_metadata?.kutsudoki_version !== account.auth_version) fail("session_expired", 401);
        return respond({ account: publicAccount(account), session: publicSession(signed.data.session) });
      }
      if (!["list", "save", "delete", "logout"].includes(body.action)) fail("invalid_request");
      const { account, token, client } = await authenticated(admin, request);
      await rateLimit(admin, "user", account.user_id, 120, 60);
      if (body.action === "logout") {
        const { error } = await admin.auth.admin.signOut(token, "local");
        if (error) fail("auth_unavailable", 503);
        return respond({ ok: true });
      }
      if (body.action === "list") {
        const offset = body.offset ?? 0;
        if (!Number.isInteger(offset) || offset < 0 || offset > 1000) fail("invalid_request");
        const { data, error } = await client.from("kutsudoki_records").select("record,version").eq("user_id", account.user_id)
          .order("created_at", { ascending: false }).order("id").range(offset, offset + 199);
        if (error) fail("storage_error", 503);
        return respond({ records: data.map((row) => ({ ...row.record, cloudVersion: row.version })), nextOffset: data.length === 200 ? offset + 200 : null });
      }
      if (body.action === "save") {
        if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 0) fail("invalid_record");
        const record = sanitizeRecord(body.record, account.contributor_id);
        const { data, error } = await client.rpc("save_kutsudoki_record", { p_record: record, p_expected_version: body.expectedVersion });
        if (error) fail("storage_error", 503);
        if (data?.conflict) fail("record_conflict", 409);
        if (!data?.record) fail("storage_error", 503);
        return respond({ record: data.record });
      }
      if (!UUID.test(body.id || "") || !Number.isInteger(body.expectedVersion) || body.expectedVersion < 1) fail("invalid_record");
      const { data, error } = await client.rpc("delete_kutsudoki_record", { p_id: body.id, p_expected_version: body.expectedVersion });
      if (error) fail("storage_error", 503);
      if (data !== true) fail("record_conflict", 409);
      return respond({ ok: true });
    } catch (error) {
      if (!(error instanceof AccountError)) logger.error("Account request failed", error?.code || error?.name || "unknown");
      return respond({ error: error instanceof AccountError ? error.code : "server_error" }, error instanceof AccountError ? error.status : 500);
    }
  };
}
