export function mountShoeAccountUI({ api, document, onSignIn, onSignOut, onImport, guestCount, isBusy }) {
  const noop = { setBusy() {}, update() {}, async start() {} };
  if (!api.available) return noop;
  const el = (id) => document.getElementById(id);
  const dialog = el("account-dialog");
  const form = el("account-form");
  const status = el("account-status");
  const accountStatus = el("account-panel-status");
  const open = el("open-account");
  const close = el("close-account");
  const submit = el("account-submit");
  const controls = [open, submit, el("account-logout"), el("account-import"),
    el("account-mode-login"), el("account-mode-register"), el("account-mode-recover")];
  let mode = "login";
  let working = false;
  let appBusy = false;
  let revealedCode = "";
  function message(target, text, error = false) {
    target.textContent = text;
    target.className = `shoe-tool__account-status${error ? " is-error" : ""}`;
  }
  function update() {
    el("account-panel").hidden = false;
    open.hidden = api.signedIn;
    el("account-user").textContent = api.signedIn ? `ID：${api.account.loginId}` : "ゲストで利用中";
    el("account-guest-help").hidden = api.signedIn;
    el("account-logout").hidden = !api.signedIn;
    el("account-import").hidden = !api.signedIn || guestCount() === 0;
    el("account-import").textContent = `このブラウザの記録（${guestCount()}件）を取り込む`;
    controls.forEach((control) => { control.disabled = working || appBusy; });
    close.disabled = working || Boolean(revealedCode);
    el("account-code-saved").disabled = working;
  }
  function setMode(next) {
    mode = next;
    form.hidden = false;
    el("account-recovery-result").hidden = true;
    el("account-heading").textContent = mode === "register" ? "IDを登録" : mode === "recover" ? "パスワードを再設定" : "ログイン";
    submit.textContent = mode === "register" ? "IDを登録する" : mode === "recover" ? "パスワードを変更する" : "ログイン";
    el("account-password-label").textContent = mode === "recover" ? "新しいパスワード" : "パスワード";
    el("account-password").setAttribute("autocomplete", mode === "login" ? "current-password" : "new-password");
    el("account-password").value = "";
    el("account-password-confirm").value = "";
    el("account-recovery-code").value = "";
    el("account-confirm-wrap").hidden = mode === "login";
    el("account-password-confirm").required = mode !== "login";
    el("account-recovery-wrap").hidden = mode !== "recover";
    el("account-recovery-code").required = mode === "recover";
    for (const name of ["login", "register", "recover"]) el(`account-mode-${name}`).setAttribute("aria-pressed", String(name === mode));
    message(status, "");
  }
  function clearCode() {
    revealedCode = "";
    el("account-recovery-output").textContent = "";
  }
  open.hidden = false;
  open.addEventListener("click", () => {
    if (working || isBusy()) return;
    setMode("login");
    dialog.showModal();
    el("account-id").focus();
  });
  close.addEventListener("click", () => { if (!working) dialog.close(); });
  dialog.addEventListener("cancel", (event) => { if (working || revealedCode) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    clearCode();
    el("account-password").value = el("account-password-confirm").value = el("account-recovery-code").value = "";
    (open.hidden ? el("open-registration") : open).focus({ preventScroll: true });
  });
  ["login", "register", "recover"].forEach((name) => el(`account-mode-${name}`).addEventListener("click", () => { if (!working) setMode(name); }));
  el("account-copy-code").addEventListener("click", async () => {
    try {
      await globalThis.navigator.clipboard.writeText(revealedCode);
      message(status, "復旧コードをコピーしました。パスワード管理アプリなどに保存してください。");
    } catch { message(status, "コピーできませんでした。復旧コードを選択して保存してください。", true); }
  });
  el("account-code-saved").addEventListener("click", () => {
    if (working) return;
    clearCode();
    dialog.close();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (working || isBusy()) return;
    const id = el("account-id").value.normalize("NFKC").trim().toLowerCase();
    const password = el("account-password").value;
    if (!/^[a-z0-9_-]{4,32}$/.test(id) || !/^[\x20-\x7e]{12,64}$/.test(password) || !/\S/.test(password)) {
      message(status, "IDは半角英数字・_・-の4〜32文字、パスワードは半角12〜64文字で入力してください。", true);
      return;
    }
    if (mode !== "login" && password !== el("account-password-confirm").value) {
      message(status, "確認用のパスワードが一致しません。", true); return;
    }
    working = true; update(); message(status, "処理しています…");
    try {
      const result = await api.authenticate(mode, { loginId: id, ...(mode === "recover"
        ? { newPassword: password, recoveryCode: el("account-recovery-code").value.trim() }
        : { password }) }, el("account-remember").checked);
      el("account-password").value = el("account-password-confirm").value = el("account-recovery-code").value = "";
      if (result.recoveryCode) {
        revealedCode = result.recoveryCode;
        el("account-recovery-output").textContent = revealedCode;
        form.hidden = true;
        el("account-recovery-result").hidden = false;
        // Keep the one-time recovery code visible until the user saves it.
        close.disabled = true;
      }
      if (api.signedIn) {
        try {
          await onSignIn();
          message(accountStatus, "");
          message(status, result.recoveryCode ? "復旧コードを保存してください。再表示はできません。" : "ログインしました。");
        } catch (error) { message(accountStatus, error.message, true); message(status, error.message, true); }
      } else message(status, "IDの登録・変更は完了しています。復旧コードを保存してからログインしてください。");
      if (!result.recoveryCode && api.signedIn) dialog.close();
    } catch (error) { message(status, error.message, true); }
    finally { working = false; update(); if (revealedCode) close.disabled = true; }
  });
  el("account-logout").addEventListener("click", async () => {
    if (working || isBusy()) return;
    working = true; update();
    try {
      const error = await api.logout();
      onSignOut();
      message(accountStatus, error ? "このブラウザからログアウトしました。サーバー側の終了確認はできませんでした。" : "ログアウトしました。", Boolean(error));
    } finally { working = false; update(); }
  });
  el("account-import").addEventListener("click", async () => {
    if (working || isBusy()) return;
    working = true; update();
    try { const text = await onImport(); message(accountStatus, text || "記録を取り込みました。"); }
    catch (error) { message(accountStatus, error.message, true); }
    finally { working = false; update(); }
  });
  api.onExpired(() => {
    onSignOut(); update(); message(accountStatus, "ログインの有効期限が切れました。もう一度ログインしてください。", true);
  });
  update();
  return {
    setBusy(value) { appBusy = value; update(); }, update,
    async start() {
      if (!api.hasSavedSession) return;
      working = true; update(); message(accountStatus, "ログイン状態を確認しています…");
      try {
        if (await api.restore()) { await onSignIn(); message(accountStatus, ""); }
      } catch (error) { message(accountStatus, error.message, true); }
      finally { working = false; update(); }
    },
  };
}
