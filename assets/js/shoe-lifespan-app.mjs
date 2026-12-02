import * as shoeNames from "./shoe-names.mjs";
import { createShoeAccount } from "./shoe-account.mjs";
import { mountShoeAccountUI } from "./shoe-account-ui.mjs";

(() => {
  const { cleanName, nameKey } = shoeNames;
  const STORAGE_KEY = "shoeLifespanRecordsV2";
  const LEGACY_STORAGE_KEY = "shoeLifespanRecordsV1";
  const CLIENT_ID_KEY = "shoeLifespanClientIdV1";
  const appConfig = document.querySelector(".shoe-tool");
  const SUPABASE_URL = appConfig.dataset.supabaseUrl || "";
  const SUPABASE_PUBLISHABLE_KEY = appConfig.dataset.supabasePublishableKey || "";
  const COMMUNITY_ENABLED = Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY);
  const account = createShoeAccount({ url: SUPABASE_URL, publishableKey: SUPABASE_PUBLISHABLE_KEY,
    enabled: appConfig.dataset.accountEnabled === "true", appOrigin: appConfig.dataset.accountOrigin || "",
    blogOrigin: appConfig.dataset.blogOrigin || "", origin: window.location?.origin || "",
    fetcher: fetch, persistentStorage: localStorage,
    temporaryStorage: typeof sessionStorage === "undefined" ? undefined : sessionStorage });
  // Compatibility aliases for older records; dropdown choices come from
  // Supabase and this browser's records, not from a bundled model catalog.
  const LEGACY_MANUFACTURERS = shoeNames.MANUFACTURERS;
  const CUSTOM_OPTION = "__custom__";

  const form = document.getElementById("record-form");
  const registrationDialog = document.getElementById("registration-dialog");
  const openRegistration = document.getElementById("open-registration");
  const closeRegistration = document.getElementById("close-registration");
  function openRegistrationDialog() {
    if (!registrationDialog.open) registrationDialog.showModal();
    openRegistration.setAttribute("aria-expanded", "true");
  }
  openRegistration.addEventListener("click", openRegistrationDialog);
  closeRegistration.addEventListener("click", () => registrationDialog.close());
  registrationDialog.addEventListener("close", () => {
    openRegistration.setAttribute("aria-expanded", "false");
    openRegistration.focus({ preventScroll: true });
  });
  const submitButton = document.getElementById("submit-record");
  const recordHelp = document.getElementById("record-help");
  const lifecycleSelect = document.getElementById("lifecycle");
  const recordActiveTab = document.getElementById("record-tab-active");
  const recordRetiredTab = document.getElementById("record-tab-retired");
  const recordListPanel = document.getElementById("record-list-panel");
  const formStatus = document.getElementById("form-status");
  const recordsBody = document.getElementById("records-body");
  const personalRecordsCount = document.getElementById("personal-records-count");
  const featuredShoe = document.getElementById("featured-shoe");
  const featuredName = document.getElementById("featured-shoe-name");
  const featuredPair = document.getElementById("featured-shoe-pair");
  const featuredDistanceLabel = document.getElementById("featured-shoe-distance-label");
  const featuredRemaining = document.getElementById("featured-shoe-remaining");
  const featuredStatus = document.getElementById("featured-shoe-status");
  const featuredMeter = document.getElementById("featured-shoe-meter");
  const featuredProgress = document.getElementById("featured-shoe-progress");
  const featuredPercentage = document.getElementById("featured-shoe-percentage");
  const featuredReference = document.getElementById("featured-shoe-reference");
  const communityStatsBody = document.getElementById("community-stats-body");
  const communityStatus = document.getElementById("community-status");
  const communityRankingScale = document.getElementById("community-ranking-scale");
  const communityRankingMaximum = document.getElementById("community-ranking-maximum");
  const communityTopTab = document.getElementById("community-tab-top");
  const communitySearchTab = document.getElementById("community-tab-search");
  const communityStatsPanel = document.getElementById("community-stats-panel");
  const communitySearchControls = document.getElementById("community-search-controls");
  const communitySearchLock = document.getElementById("community-search-lock");
  const communityUnlockRegistration = document.getElementById("community-unlock-registration");
  const communitySearch = document.getElementById("community-search");
  const communityManufacturers = document.getElementById("community-manufacturers");
  const manufacturerSelect = document.getElementById("manufacturer");
  const modelSelect = document.getElementById("shoe-name");
  const customManufacturer = document.getElementById("custom-manufacturer");
  const customModel = document.getElementById("custom-shoe-name");
  const customManufacturerWrap = document.getElementById("custom-manufacturer-wrap");
  const customModelWrap = document.getElementById("custom-shoe-name-wrap");
  const manufacturerOptions = document.getElementById("manufacturer-name-options");
  const modelSuggestions = document.getElementById("model-name-suggestions");

  let communityModels = [];
  let communityStatistics = [];
  let communityView = "top";
  let communityLoadState = "loading";
  let sharedCatalog = [];
  let records = loadRecords();
  let editingRecordId = null;
  let recordEditDraft = null;
  let revealRecordId = null;
  const recordEditors = new Map();
  const recordActionButtons = new Map();
  const recordFeedback = new Map();
  const recordLabelInputs = new Map();
  const labelDrafts = new Map();
  let newRecordIdentity = null;
  let cloudReady = false;
  let isSaving = false;
  let recordView = "active";
  let communityManufacturer;
  let communityManufacturerSignature = "";
  let communityManufacturerButtons = [];
  let communitySearchWasUnlocked = false;
  const openShoeEntries = { records: new Set(), community: new Set() };
  const accountUI = mountShoeAccountUI({ api: account, document, onSignIn: loadAccountRecords,
    onSignOut: showGuestRecords, onImport: importGuestRecords,
    guestCount: () => loadRecords().length, isBusy: () => isSaving });

  function clearPrivateView() {
    editingRecordId = null; recordEditDraft = null; revealRecordId = null;
    recordFeedback.clear(); labelDrafts.clear(); openShoeEntries.records.clear();
    resetRecordForm();
  }
  async function loadAccountRecords() {
    if (!account.signedIn) return;
    cloudReady = false; records = []; clearPrivateView(); setSaving(true); renderAllLocal();
    try {
      const downloaded = await account.listRecords();
      const loaded = downloaded.map(normalizeLocalRecord).filter(Boolean);
      if (loaded.length !== downloaded.length || loaded.some((record) => !record.cloudVersion)) throw new Error("記録を読み込めませんでした。時間をおいて再試行してください。");
      records = loaded; cloudReady = true; renderAllLocal();
    } finally { setSaving(false); }
  }
  function showGuestRecords() {
    records = loadRecords(); cloudReady = false; clearPrivateView(); renderAllLocal();
  }
  async function importGuestRecords() {
    if (!account.signedIn || !cloudReady) throw new Error("ブラウザを再読み込みして、データを取得してください。");
    setSaving(true);
    let imported = 0;
    let skipped = 0;
    try {
      const originalClientId = getBrowserClientId();
      for (const guest of loadRecords()) {
        let id = guest.id;
        if (!isRecordUuid(id)) {
          const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${originalClientId}|${id}`)));
          digest[6] = (digest[6] & 15) | 64; digest[8] = (digest[8] & 63) | 128;
          const hex = [...digest.slice(0, 16)].map((value) => value.toString(16).padStart(2, "0")).join("");
          id = `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
        }
        if (records.some((record) => record.id === id)) { skipped += 1; continue; }
        const saved = await account.saveRecord({ ...guest, id, cloudVersion: 0,
          contributionClientId: guest.contributionClientId || originalClientId });
        records.unshift(normalizeLocalRecord(saved)); imported += 1;
      }
      renderAllLocal();
      return `${imported}件を取り込みました。${skipped ? `同じ記録${skipped}件は上書きせずスキップしました。` : ""}このブラウザの元の記録も残しています。`;
    } catch (error) {
      renderAllLocal();
      throw new Error(`${imported}件は取り込み済みです。元の記録は残っています。${error.message}`);
    } finally { setSaving(false); accountUI.update(); }
  }
  function isRecordUuid(id) { return typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id); }
  const persistRecord = (record) => account.signedIn ? account.saveRecord(record) : Promise.resolve(record);

  function normalizeManufacturer(value) {
    return shoeNames.normalizeManufacturer(value, sharedCatalog);
  }

  // Preserve legacy names when no manufacturer can be identified reliably.
  function shoeParts(item) {
    if (item.manufacturer && item.modelName) {
      return { manufacturer: normalizeManufacturer(item.manufacturer), modelName: cleanName(item.modelName) };
    }
    const fullName = cleanName(item.shoeName);
    for (const brand of LEGACY_MANUFACTURERS) {
      for (const alias of [brand.name, ...brand.aliases]) {
        if (fullName.toLowerCase().startsWith(`${alias.toLowerCase()} `)) {
          return { manufacturer: brand.name, modelName: fullName.slice(alias.length).trim() };
        }
      }
    }
    const catalogMatch = sharedCatalog.find((shoe) =>
      nameKey(`${shoe.manufacturer} ${shoe.modelName}`) === nameKey(fullName));
    return catalogMatch
      ? { manufacturer: catalogMatch.manufacturer, modelName: catalogMatch.modelName }
      : { manufacturer: "", modelName: fullName };
  }

  function addOption(select, value, label = value) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    select.appendChild(option);
  }

  function knownShoes() {
    return [...sharedCatalog, ...records, ...communityModels].map(shoeParts);
  }

  function selectedManufacturer() {
    return normalizeManufacturer(manufacturerSelect.value === CUSTOM_OPTION
      ? customManufacturer.value : manufacturerSelect.value);
  }

  function refreshManufacturers() {
    const selected = manufacturerSelect.value;
    manufacturerSelect.innerHTML = "";
    manufacturerOptions.innerHTML = "";
    addOption(manufacturerSelect, "", "メーカーを選択");
    const names = new Map();
    knownShoes().forEach((shoe) => {
      if (shoe.manufacturer && !names.has(nameKey(shoe.manufacturer))) {
        names.set(nameKey(shoe.manufacturer), shoe.manufacturer);
      }
    });
    names.forEach((name) => {
      addOption(manufacturerSelect, name);
      const option = document.createElement("option");
      option.value = name;
      const brand = LEGACY_MANUFACTURERS.find((entry) => entry.name === name);
      option.label = brand ? `${name} / ${brand.aliases.join(" / ")}` : name;
      manufacturerOptions.appendChild(option);
    });
    addOption(manufacturerSelect, CUSTOM_OPTION, "その他（手入力）");
    if ([...manufacturerSelect.options].some((option) => option.value === selected)) {
      manufacturerSelect.value = selected;
    }
  }

  function updateCustomModel() {
    const manual = !modelSelect.disabled && modelSelect.value === CUSTOM_OPTION;
    customModelWrap.hidden = !manual;
    customModel.disabled = !manual;
    customModel.required = manual;
    if (!manual) customModel.value = "";
    renderModelSuggestions();
  }

  function renderModelSuggestions() {
    modelSuggestions.innerHTML = "";
    const matches = customModel.disabled ? [] : shoeNames.suggestShoes(selectedManufacturer(), customModel.value, knownShoes());
    modelSuggestions.hidden = matches.length === 0;
    matches.forEach((shoe) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = shoe.modelName;
      button.addEventListener("pointerdown", (event) => event.preventDefault());
      button.addEventListener("click", () => {
        customModel.value = shoe.modelName;
        if (manufacturerSelect.value === CUSTOM_OPTION) customManufacturer.value = shoe.manufacturer;
        modelSuggestions.hidden = true;
      });
      modelSuggestions.appendChild(button);
    });
  }

  function normalizeCustomModel() {
    if (customModel.disabled || !customModel.value) return;
    const shoe = shoeNames.resolveShoe(selectedManufacturer(), customModel.value, knownShoes());
    customModel.value = shoe.modelName;
    if (manufacturerSelect.value === CUSTOM_OPTION) customManufacturer.value = shoe.manufacturer;
    renderModelSuggestions();
  }

  function refreshModels(preserveSelection = false) {
    const previous = modelSelect.value;
    const manufacturer = selectedManufacturer();
    modelSelect.innerHTML = "";
    modelSelect.disabled = !manufacturer;
    addOption(modelSelect, "", "シューズを選択");
    if (manufacturer) {
      const models = new Map();
      knownShoes().forEach((shoe) => {
        if (nameKey(shoe.manufacturer) === nameKey(manufacturer) && shoe.modelName && !models.has(nameKey(shoe.modelName))) {
          models.set(nameKey(shoe.modelName), shoe.modelName);
        }
      });
      models.forEach((model) => addOption(modelSelect, model));
      addOption(modelSelect, CUSTOM_OPTION, "その他（手入力）");
    }
    if (preserveSelection && [...modelSelect.options].some((option) => option.value === previous)) {
      modelSelect.value = previous;
    }
    updateCustomModel();
  }

  function updateManufacturer() {
    const manual = manufacturerSelect.value === CUSTOM_OPTION;
    customManufacturerWrap.hidden = !manual;
    customManufacturer.disabled = !manual;
    customManufacturer.required = manual;
    if (!manual) customManufacturer.value = "";
    customModel.value = "";
    refreshModels();
  }

  function updateLifecycleFields() {
    const retired = lifecycleSelect.value === "retired";
    document.getElementById("distance").min = retired ? "10" : "0";
    recordHelp.textContent = retired
      ? "使用終了時の走行距離を記録します。新しい終了記録は寿命統計にも提供されます。"
      : "現在の走行距離を登録してください。使用中の距離は自分用に保存されます。";
  }

  function resetRecordForm() {
    newRecordIdentity = null;
    submitButton.textContent = "記録を追加";
    form.reset();
    updateLifecycleFields();
    refreshManufacturers();
    updateManufacturer();
  }

  manufacturerSelect.addEventListener("change", updateManufacturer);
  lifecycleSelect.addEventListener("change", updateLifecycleFields);
  customManufacturer.addEventListener("input", () => refreshModels());
  customManufacturer.addEventListener("blur", () => {
    customManufacturer.value = normalizeManufacturer(customManufacturer.value);
    refreshModels(true);
  });
  modelSelect.addEventListener("change", updateCustomModel);
  customModel.addEventListener("input", renderModelSuggestions);
  customModel.addEventListener("blur", normalizeCustomModel);

  function createUuid() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (char) =>
      (Number(char) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(char) / 4)))).toString(16)
    );
  }

  function getClientId(record) {
    if (isRecordUuid(record?.contributionClientId)) return record.contributionClientId;
    if (account.signedIn) return account.account.contributorId;
    return getBrowserClientId();
  }

  function getBrowserClientId() {
    let clientId = localStorage.getItem(CLIENT_ID_KEY);
    if (!clientId) {
      clientId = createUuid();
      localStorage.setItem(CLIENT_ID_KEY, clientId);
    }
    return clientId;
  }

  function loadRecords() {
    try {
      const current = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (Array.isArray(current)) return current.map(normalizeLocalRecord).filter(Boolean);

      const legacy = JSON.parse(localStorage.getItem(LEGACY_STORAGE_KEY) || "null");
      if (!Array.isArray(legacy)) return [];
      const migrated = legacy.map(normalizeLocalRecord).filter(Boolean);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
      return migrated;
    } catch (error) {
      return [];
    }
  }

  function normalizeLocalRecord(item) {
    if (!item || typeof item.shoeName !== "string" || !Number.isFinite(Number(item.distance))) return null;
    return {
      id: typeof item.id === "string" ? item.id : createUuid(),
      shoeName: item.shoeName.trim(),
      ...shoeParts(item),
      lifecycle: item.lifecycle === "active" ? "active" : "retired",
      pairLabel: typeof item.pairLabel === "string" ? cleanName(item.pairLabel).slice(0, 40) : "",
      pendingUpdate: item.lifecycle !== "active" && item.pendingUpdate === true,
      structuredNames: item.structuredNames === true,
      distance: Number(item.distance),
      shareStatus: item.lifecycle !== "active" && ["shared", "failed", "private"].includes(item.shareStatus) ? item.shareStatus : "private",
      createdAt: item.createdAt || new Date().toISOString(),
      ...(Number.isInteger(item.cloudVersion) && item.cloudVersion > 0 ? { cloudVersion: item.cloudVersion } : {}),
      ...(isRecordUuid(item.contributionClientId) ? { contributionClientId: item.contributionClientId } : {})
    };
  }

  function saveRecords() {
    if (account.signedIn) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  }

  function toKm(value) {
    return `${Number(value).toFixed(1)} km`;
  }

  function average(values) {
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  }

  function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0
      ? (sorted[middle - 1] + sorted[middle]) / 2
      : sorted[middle];
  }

  function setFormStatus(message, type = "info") {
    formStatus.textContent = message;
    formStatus.className = `sm:col-span-3 text-sm ${type === "error" ? "text-red-700" : type === "success" ? "text-green-700" : "text-gray-600"}`;
  }

  function personalText(tag, className, value) {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = value;
    return element;
  }

  function createRecordLabel(record) {
    const shoe = shoeParts(record);
    const input = document.createElement("input");
    input.type = "text";
    input.className = "shoe-tool__pair-label";
    input.maxLength = 40;
    input.placeholder = "例：青・2足目";
    input.value = labelDrafts.get(record.id) ?? record.pairLabel ?? "";
    input.disabled = isSaving || record.id === editingRecordId;
    input.setAttribute("aria-label", `${shoe.modelName}（${toKm(record.distance)}）の識別名`);
    input.addEventListener("input", () => {
      if (account.signedIn) { labelDrafts.set(record.id, input.value); return; }
      record.pairLabel = cleanName(input.value).slice(0, 40);
      saveRecords();
    });
    input.addEventListener("change", async () => {
      if (!account.signedIn) { input.value = record.pairLabel || ""; return; }
      const value = cleanName(input.value).slice(0, 40);
      if (value === record.pairLabel) { labelDrafts.delete(record.id); return; }
      if (isSaving || !cloudReady) return;
      setSaving(true);
      try {
        Object.assign(record, await persistRecord({ ...record, pairLabel: value }));
        labelDrafts.delete(record.id); renderAllLocal();
        setRecordFeedback(record.id, "識別名を保存しました。", "success");
      } catch (error) { setRecordFeedback(record.id, `${error.message} 識別名は「編集」から再試行できます。`, "error"); }
      finally { setSaving(false); }
    });
    recordLabelInputs.set(record.id, input);
    return input;
  }

  function createRecordStatus(record) {
    const status = document.createElement("span");
    status.className = `shoe-tool__share-status is-${record.shareStatus}`;
    if (record.lifecycle === "active") {
      status.className = "shoe-tool__share-status is-active";
      status.textContent = "使用中";
    } else if (record.shareStatus === "shared") {
      status.textContent = "提供済み";
    } else if (record.shareStatus === "failed") {
      status.textContent = "送信失敗 ";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "underline font-semibold";
      retry.textContent = "再試行";
      retry.disabled = isSaving;
      retry.addEventListener("click", () => retryShare(record));
      status.appendChild(retry);
    } else {
      status.textContent = "提供なし";
    }
    return status;
  }

  function createRecordActions(record) {
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "shoe-tool__edit-record";
    edit.textContent = "編集";
    edit.disabled = isSaving;
    edit.addEventListener("click", () => startEditing(record));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "shoe-tool__remove-record";
    remove.textContent = "削除";
    remove.disabled = isSaving;
    remove.addEventListener("click", async () => {
      if (isSaving) return;
      if (account.signedIn) {
        setSaving(true);
        try { await account.deleteRecord(record); }
        catch (error) { setSaving(false); setRecordFeedback(record.id, error.message, "error"); return; }
      }
      if (editingRecordId === record.id) { editingRecordId = null; recordEditDraft = null; }
      recordFeedback.delete(record.id);
      labelDrafts.delete(record.id);
      records = records.filter((item) => item.id !== record.id);
      saveRecords();
      renderAllLocal();
      if (account.signedIn) setSaving(false);
    });
    recordActionButtons.set(record.id, { edit, remove });
    return { edit, remove };
  }

  function setRecordFeedback(id, message, type = "info") {
    if (editingRecordId === id && recordEditDraft) {
      recordEditDraft.feedback = { message, type };
      const status = recordEditors.get(id)?.status;
      if (status) { status.textContent = message; status.className = `shoe-tool__record-feedback is-${type}`; }
    } else {
      recordFeedback.set(id, { message, type });
      renderRecords();
    }
  }

  function createRecordEditor(record) {
    const draft = recordEditDraft;
    const editor = document.createElement("form");
    editor.className = "shoe-tool__record-editor";
    editor.setAttribute("aria-label", `${shoeParts(record).modelName}の記録を編集`);
    const controls = { form: editor };
    const field = (name, title, type = "text") => {
      const label = document.createElement("label");
      label.appendChild(personalText("span", "", title));
      const input = document.createElement(type === "select" ? "select" : "input");
      if (type !== "select") input.type = type;
      input.name = name;
      input.disabled = isSaving;
      input.value = draft[name];
      label.appendChild(input);
      editor.appendChild(label);
      controls[name] = input;
      for (const event of ["input", "change"]) input.addEventListener(event, () => { draft[name] = input.value; });
      return input;
    };
    const manufacturer = field("manufacturer", "メーカー名");
    manufacturer.maxLength = 40;
    manufacturer.setAttribute("list", "manufacturer-name-options");
    const model = field("modelName", "シューズ名");
    model.required = true;
    model.maxLength = 80;
    const models = document.createElement("datalist");
    models.id = `record-models-${record.id}`;
    model.setAttribute("list", models.id);
    editor.appendChild(models);
    const refresh = () => {
      models.innerHTML = "";
      const names = new Set();
      knownShoes().forEach((shoe) => {
        if (nameKey(shoe.manufacturer) === nameKey(manufacturer.value) && !names.has(shoe.modelName)) {
          names.add(shoe.modelName);
          addOption(models, shoe.modelName);
        }
      });
    };
    manufacturer.addEventListener("change", () => {
      const next = normalizeManufacturer(manufacturer.value);
      if (nameKey(next) !== nameKey(draft.normalizedManufacturer)) {
        model.value = draft.modelName = "";
      }
      manufacturer.value = draft.manufacturer = next;
      draft.normalizedManufacturer = next;
      refresh();
    });
    model.addEventListener("blur", () => {
      const resolved = shoeNames.resolveShoe(manufacturer.value, model.value, knownShoes());
      model.value = draft.modelName = resolved.modelName;
    });
    refresh();
    const lifecycle = field("lifecycle", "使用状態", "select");
    addOption(lifecycle, "active", "使用中");
    addOption(lifecycle, "retired", "使い終えた");
    lifecycle.value = draft.lifecycle;
    lifecycle.disabled = isSaving || record.lifecycle === "retired";
    const distance = field("distance", "走行距離（km）", "number");
    distance.required = true;
    distance.min = draft.lifecycle === "retired" ? "10" : "0";
    distance.max = "3000";
    distance.step = "0.1";
    distance.setAttribute("inputmode", "decimal");
    lifecycle.addEventListener("change", () => { distance.min = lifecycle.value === "retired" ? "10" : "0"; });
    const pairLabel = field("pairLabel", "識別名（任意）");
    pairLabel.maxLength = 40;
    pairLabel.placeholder = "例：青・2足目";
    const status = personalText("p", `shoe-tool__record-feedback is-${draft.feedback?.type || "info"}`, draft.feedback?.message || "内容を変更して保存してください。");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    controls.status = status;
    editor.appendChild(status);
    const actions = document.createElement("div");
    actions.className = "shoe-tool__record-editor-actions";
    const save = personalText("button", "shoe-tool__save-record", "変更を保存");
    save.type = "submit";
    save.disabled = isSaving;
    const cancel = personalText("button", "shoe-tool__cancel-record", "キャンセル");
    cancel.type = "button";
    cancel.disabled = isSaving;
    cancel.addEventListener("click", () => {
      if (isSaving) return;
      editingRecordId = null;
      recordEditDraft = null;
      renderRecords();
      recordActionButtons.get(record.id)?.edit.focus({ preventScroll: true });
    });
    actions.appendChild(save);
    actions.appendChild(cancel);
    editor.appendChild(actions);
    Object.assign(controls, { save, cancel });
    recordEditors.set(record.id, controls);
    editor.addEventListener("submit", async (event) => {
      event.preventDefault();
      const values = Object.fromEntries(["manufacturer", "modelName", "lifecycle", "distance", "pairLabel"].map((name) => [name, controls[name].value]));
      Object.assign(draft, values);
      await saveRecordChanges(values, record, (message, type) => setRecordFeedback(record.id, message, type));
    });
    return editor;
  }

  function shoeGroupKey(shoe) {
    return JSON.stringify([shoe.manufacturer.toLowerCase(), shoe.modelName.toLowerCase()]);
  }

  function rememberOpenShoes(container, kind) {
    for (const entry of container.children) {
      if (entry.tagName !== "DETAILS") continue;
      const key = entry.getAttribute("data-shoe-key");
      if (entry.open) openShoeEntries[kind].add(key);
      else openShoeEntries[kind].delete(key);
    }
  }

  function createShoeEntry(shoe, key, kind) {
    const entry = document.createElement("details");
    entry.className = "shoe-tool__shoe-entry";
    entry.setAttribute("data-shoe-key", key);
    entry.open = openShoeEntries[kind].has(key);
    const summary = document.createElement("summary");
    summary.className = "shoe-tool__shoe-toggle";
    summary.appendChild(personalText("span", "shoe-tool__shoe-maker", shoe.manufacturer));
    summary.appendChild(personalText("span", "shoe-tool__shoe-name", shoe.modelName));
    entry.appendChild(summary);
    const cards = document.createElement("div");
    cards.className = "shoe-tool__entry-cards";
    entry.appendChild(cards);
    entry.addEventListener("toggle", () => {
      if (entry.open) openShoeEntries[kind].add(key);
      else openShoeEntries[kind].delete(key);
    });
    return { entry, cards };
  }

  function lifespanStatistic(record) {
    const comparableKey = (item) => {
      const name = shoeParts(item);
      return JSON.stringify([nameKey(name.manufacturer), shoeNames.modelKey(name.modelName, name.manufacturer)]);
    };
    const key = comparableKey(record);
    return communityStatistics.find((stat) => comparableKey({ shoeName: stat.shoe_name }) === key
      && Number(stat.average_km) > 0 && Number.isFinite(Number(stat.average_km)) && Number(stat.sample_count) >= 1);
  }

  function renderFeaturedShoe() {
    const candidates = records.filter((record) => record.lifecycle === "active" && Number.isFinite(record.distance) && record.distance >= 0)
      .map((record) => {
        const statistic = lifespanStatistic(record);
        if (!statistic) return null;
        const target = Number(statistic.average_km);
        const percent = record.distance / target * 100;
        return Number.isFinite(percent) ? { record, statistic, target, percent,
          difference: Math.round((target - record.distance) * 10) / 10 } : null;
      }).filter(Boolean).sort((a, b) => b.percent - a.percent
        || a.record.id.localeCompare(b.record.id));
    const selected = candidates[0];
    featuredShoe.hidden = !selected;
    featuredShoe.setAttribute("data-record-id", selected?.record.id || "");
    if (!selected) {
      for (const element of [featuredName, featuredPair, featuredDistanceLabel, featuredRemaining, featuredStatus, featuredPercentage, featuredReference]) element.textContent = "";
      featuredPair.hidden = true;
      featuredProgress.setAttribute("stroke-dasharray", "0 100");
      featuredMeter.setAttribute("aria-valuenow", "0");
      featuredMeter.setAttribute("aria-valuetext", "");
      return;
    }
    const { record, statistic, target, percent, difference } = selected;
    const shoe = shoeParts(record);
    const displayedPercent = Math.floor(percent * 10 + 1e-9) / 10;
    const remaining = Math.abs(difference).toFixed(1).replace(/\.0$/, "");
    featuredShoe.className = `shoe-tool__featured${percent >= 100 ? " is-over" : percent >= 80 ? " is-near" : ""}${remaining.length >= 4 ? " is-long-distance" : ""}`;
    featuredName.textContent = `${shoe.manufacturer} ${shoe.modelName}`.trim();
    featuredPair.textContent = record.pairLabel || "";
    featuredPair.hidden = !record.pairLabel;
    featuredDistanceLabel.textContent = difference < 0 ? "平均寿命を超過" : difference === 0 ? "平均寿命に到達" : "あと";
    featuredRemaining.textContent = remaining;
    featuredStatus.textContent = percent >= 100 ? "交換の目安" : percent >= 80 ? "交換が近い" : "余裕あり";
    featuredPercentage.textContent = String(displayedPercent);
    featuredMeter.className = `shoe-tool__featured-meter${String(displayedPercent).length > 4 ? " is-long-percent" : ""}`;
    featuredProgress.setAttribute("stroke-dasharray", `${Math.min(percent, 100)} 100`);
    featuredMeter.setAttribute("aria-valuenow", String(Math.min(percent, 100)));
    featuredMeter.setAttribute("aria-valuetext", `平均寿命${toKm(target)}に対して${toKm(record.distance)}、${displayedPercent}%`);
    featuredReference.textContent = `使用距離 ${toKm(record.distance)} / 平均寿命 ${toKm(target)}（${statistic.sample_count}件）`;
  }

  function createLifespanMeter(record) {
    const shoe = shoeParts(record);
    const statistic = lifespanStatistic(record);
    const meter = document.createElement("div");
    meter.className = "shoe-tool__lifespan";
    const track = document.createElement("div");
    track.className = "shoe-tool__lifespan-track";
    const fill = document.createElement("span");
    fill.className = "shoe-tool__lifespan-fill";
    track.appendChild(fill);
    meter.appendChild(track);
    if (!statistic) {
      fill.style.width = "0%";
      track.setAttribute("aria-hidden", "true");
      const message = communityLoadState === "loading" ? "平均寿命を読み込んでいます…"
        : communityLoadState === "error" ? "平均寿命を取得できませんでした。再読み込みしてください。"
        : "平均寿命のデータがまだありません。";
      meter.appendChild(personalText("p", "shoe-tool__lifespan-caption", message));
      return meter;
    }
    const target = Number(statistic.average_km);
    const percent = Math.max(0, record.distance / target * 100);
    // Keep a just-below-boundary value from displaying as 80% or 100%.
    const displayedPercent = Math.floor(percent * 10 + 1e-9) / 10;
    fill.style.width = `${Math.min(percent, 100)}%`;
    track.setAttribute("role", "meter");
    track.setAttribute("aria-label", `${shoe.modelName}の平均寿命に対する走行距離`);
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    track.setAttribute("aria-valuenow", String(Math.min(percent, 100)));
    track.setAttribute("aria-valuetext", `平均寿命${toKm(target)}に対して${toKm(record.distance)}、${displayedPercent}%`);
    if (percent >= 100) meter.className += " is-over";
    else if (percent >= 80) meter.className += " is-near";
    const caption = document.createElement("div");
    caption.className = "shoe-tool__lifespan-caption";
    caption.appendChild(personalText("strong", "", `平均の${displayedPercent}%`));
    caption.appendChild(personalText("span", "", `平均寿命 ${toKm(target)}（${statistic.sample_count}件）`));
    meter.appendChild(caption);
    const difference = Math.round((target - record.distance) * 10) / 10;
    meter.appendChild(personalText("p", "shoe-tool__lifespan-remaining", difference > 0
      ? `平均まであと${toKm(difference)}` : difference < 0
        ? `平均を${toKm(-difference)}上回っています` : "平均と同じ距離です。"));
    meter.appendChild(personalText("p", "shoe-tool__lifespan-note", ""));
    return meter;
  }

  function createRecordCard(record) {
    const shoe = shoeParts(record);
    const card = document.createElement("article");
    card.className = "shoe-tool__record-card";
    card.appendChild(personalText("h3", "shoe-tool__card-title",
      [shoe.manufacturer, shoe.modelName].filter(Boolean).join(" ")));
    const distance = document.createElement("p");
    distance.className = "shoe-tool__card-distance";
    distance.appendChild(personalText("strong", "", Number(record.distance).toFixed(1)));
    distance.appendChild(personalText("span", "", "km"));
    card.appendChild(distance);
    card.appendChild(createLifespanMeter(record));
    const label = document.createElement("label");
    label.className = "shoe-tool__card-pair";
    label.hidden = editingRecordId === record.id;
    label.appendChild(personalText("span", "", "識別名"));
    label.appendChild(createRecordLabel(record));
    card.appendChild(label);
    const footer = document.createElement("div");
    footer.className = "shoe-tool__card-footer";
    footer.hidden = editingRecordId === record.id;
    footer.appendChild(createRecordStatus(record));
    const actions = document.createElement("div");
    actions.className = "shoe-tool__card-actions";
    const buttons = createRecordActions(record);
    actions.appendChild(buttons.edit);
    actions.appendChild(buttons.remove);
    footer.appendChild(actions);
    card.appendChild(footer);
    if (editingRecordId === record.id) card.appendChild(createRecordEditor(record));
    const feedback = recordFeedback.get(record.id);
    if (feedback) {
      const message = personalText("p", `shoe-tool__record-feedback is-${feedback.type}`, feedback.message);
      message.setAttribute("role", "status");
      card.appendChild(message);
    }
    return card;
  }

  function createStatCard(shoe, values) {
    const card = document.createElement("article");
    card.className = "shoe-tool__stat-card";
    card.appendChild(personalText("h3", "shoe-tool__card-title", shoe.modelName));
    const list = document.createElement("dl");
    list.className = "shoe-tool__card-stats";
    for (const [label, value, isDistance] of values) {
      const item = document.createElement("div");
      item.appendChild(personalText("dt", "", label));
      item.appendChild(personalText("dd", isDistance ? "is-distance" : "", value));
      list.appendChild(item);
    }
    card.appendChild(list);
    return card;
  }

  function renderRecords() {
    renderFeaturedShoe();
    renderCommunityView();
    const focusedLabelId = [...recordLabelInputs].find(([, input]) => input === document.activeElement)?.[0];
    const labelSelection = focusedLabelId ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
    recordLabelInputs.clear();
    const previousEditor = recordEditors.get(editingRecordId);
    if (previousEditor && recordEditDraft) {
      for (const name of ["manufacturer", "modelName", "lifecycle", "distance", "pairLabel"]) recordEditDraft[name] = previousEditor[name].value;
    }
    const focusedField = previousEditor && Object.keys(previousEditor).find((key) => previousEditor[key] === document.activeElement);
    const selection = focusedField ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
    recordEditors.clear();
    recordActionButtons.clear();
    rememberOpenShoes(recordsBody, "records");
    recordsBody.innerHTML = "";
    const active = recordView === "active";
    recordActiveTab.setAttribute("aria-selected", String(active));
    recordRetiredTab.setAttribute("aria-selected", String(!active));
    recordActiveTab.tabIndex = active ? 0 : -1;
    recordRetiredTab.tabIndex = active ? -1 : 0;
    recordListPanel.setAttribute("aria-labelledby", active ? recordActiveTab.id : recordRetiredTab.id);
    const visibleRecords = records.filter((record) => record.lifecycle === recordView);
    personalRecordsCount.textContent = `${visibleRecords.length}件`;
    if (visibleRecords.length === 0) {
      const message = active ? "使用中のシューズはまだありません。" : "使い終えた記録はまだありません。";
      recordsBody.appendChild(personalText("p", "shoe-tool__cards-empty", message));
      return;
    }
    const groups = new Map();
    const completedByShoe = new Map();
    records.filter((record) => record.lifecycle === "retired").forEach((record) => {
      const key = shoeGroupKey(shoeParts(record));
      const values = completedByShoe.get(key) || [];
      values.push(record.distance);
      completedByShoe.set(key, values);
    });
    visibleRecords.forEach((record) => {
      const shoe = shoeParts(record);
      const key = shoeGroupKey(shoe);
      const group = groups.get(key) || { shoe, records: [] };
      group.records.push(record);
      groups.set(key, group);
    });
    groups.forEach(({ shoe, records: pairs }, key) => {
      const { entry, cards } = createShoeEntry(shoe, key, "records");
      if (pairs.some((record) => record.id === editingRecordId || record.id === revealRecordId)) {
        entry.open = true;
        openShoeEntries.records.add(key);
      }
      pairs.forEach((record) => cards.appendChild(createRecordCard(record)));
      const completedDistances = completedByShoe.get(key) || [];
      if (completedDistances.length >= 2) {
        const summary = createStatCard({ modelName: `使い終えた${completedDistances.length}足の集計` }, [
          ["平均", toKm(average(completedDistances)), true],
          ["中央値", toKm(median(completedDistances)), true]
        ]);
        summary.className += " shoe-tool__personal-summary";
        entry.appendChild(summary);
      }
      recordsBody.appendChild(entry);
    });
    revealRecordId = null;
    if (focusedField && recordEditors.get(editingRecordId)?.[focusedField]) {
      const field = recordEditors.get(editingRecordId)[focusedField];
      field.focus({ preventScroll: true });
      if (typeof selection[0] === "number" && typeof field.setSelectionRange === "function") field.setSelectionRange(...selection);
    } else if (focusedLabelId && recordLabelInputs.has(focusedLabelId)) {
      const input = recordLabelInputs.get(focusedLabelId);
      input.focus({ preventScroll: true });
      if (typeof labelSelection[0] === "number" && typeof input.setSelectionRange === "function") input.setSelectionRange(...labelSelection);
    }
  }

  function renderAllLocal() {
    renderRecords();
    refreshManufacturers();
    refreshModels(true);
  }

  function renderCommunityStats(stats) {
    communityStatistics = stats.filter((stat) => typeof stat?.shoe_name === "string"
      && Number.isFinite(Number(stat.average_km)) && Number(stat.average_km) > 0 && Number(stat.sample_count) >= 1)
      .sort((a, b) => Number(b.average_km) - Number(a.average_km)
        || b.sample_count - a.sample_count || a.shoe_name.localeCompare(b.shoe_name, "ja"));
    communityModels = communityStatistics.map((stat) => ({ shoeName: stat.shoe_name }));
    refreshManufacturers();
    refreshModels(true);
    renderRecords();
  }

  function matchesCommunitySearch(stat, keywords) {
    const shoe = shoeParts({ shoeName: stat.shoe_name });
    const brand = LEGACY_MANUFACTURERS.find((entry) => entry.name === shoe.manufacturer);
    const names = nameKey([stat.shoe_name, shoe.manufacturer, shoe.modelName, ...(brand?.aliases || [])].join(" "));
    const model = shoeNames.modelKey(shoe.modelName, shoe.manufacturer);
    return keywords.every((keyword) => {
      const modelKeyword = shoeNames.modelKey(keyword, shoe.manufacturer);
      return names.includes(keyword) || (modelKeyword && model.includes(modelKeyword));
    });
  }

  function renderCommunityManufacturers() {
    const names = new Map();
    communityStatistics.forEach((stat) => {
      const name = shoeParts({ shoeName: stat.shoe_name }).manufacturer;
      const key = nameKey(name);
      if (!names.has(key)) names.set(key, name || "メーカー未設定");
    });
    if (communityManufacturer != null && !names.has(communityManufacturer)) communityManufacturer = undefined;
    const choices = [[null, "すべて"], ...[...names].sort((a, b) => a[1].localeCompare(b[1], "ja"))];
    const signature = JSON.stringify(choices);
    if (signature !== communityManufacturerSignature) {
      communityManufacturerSignature = signature;
      communityManufacturers.innerHTML = "";
      communityManufacturerButtons = choices.map(([key, label]) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.setAttribute("aria-controls", "community-stats-body");
        button.addEventListener("click", () => {
          if (!canSearchCommunity()) return;
          if (communityManufacturer !== key) communitySearch.value = "";
          communityManufacturer = key;
          renderCommunityView();
        });
        communityManufacturers.appendChild(button);
        return { key, button };
      });
    }
    communityManufacturerButtons.forEach(({ key, button }) => {
      button.setAttribute("aria-pressed", String(communityManufacturer === key));
      button.disabled = !canSearchCommunity() || communityLoadState !== "ready" || communityStatistics.length === 0;
    });
  }

  function canSearchCommunity() {
    return records.some((record) => record.lifecycle === "retired");
  }

  function renderCommunityView() {
    const unlocked = canSearchCommunity();
    if (communitySearchWasUnlocked && !unlocked) {
      communitySearch.value = "";
      communityManufacturer = undefined;
      openShoeEntries.community.clear();
    }
    communitySearchWasUnlocked = unlocked;
    renderCommunityManufacturers();
    const searching = communityView === "search";
    const locked = searching && !unlocked;
    communityTopTab.setAttribute("aria-selected", String(!searching));
    communitySearchTab.setAttribute("aria-selected", String(searching));
    communityTopTab.tabIndex = searching ? -1 : 0;
    communitySearchTab.tabIndex = searching ? 0 : -1;
    communityStatsPanel.setAttribute("aria-labelledby", searching ? communitySearchTab.id : communityTopTab.id);
    communitySearchControls.hidden = !searching || locked;
    communitySearch.disabled = !unlocked;
    communitySearchLock.hidden = !locked;
    communityStatsBody.hidden = locked;
    communityStatus.hidden = locked;
    communityUnlockRegistration.disabled = isSaving || (account.signedIn && !cloudReady);
    if (locked) {
      communityRankingScale.hidden = true;
      communityStatus.textContent = "";
      communityStatsBody.innerHTML = "";
      return;
    }
    const keywords = cleanName(communitySearch.value).split(" ").map(nameKey).filter(Boolean);
    const hasSearch = communityManufacturer !== undefined || keywords.length > 0;
    const visible = searching
      ? (hasSearch ? communityStatistics.filter((stat) => {
          const manufacturer = nameKey(shoeParts({ shoeName: stat.shoe_name }).manufacturer);
          return (communityManufacturer == null || manufacturer === communityManufacturer)
            && matchesCommunitySearch(stat, keywords);
        }) : [])
      : communityStatistics.slice(0, 5);
    const messages = {
      loading: "データを読み込んでいます…",
      disabled: "データは現在準備中です。",
      error: "データを取得できませんでした。時間をおいて再読み込みしてください。"
    };
    communityStatus.textContent = messages[communityLoadState] || (communityStatistics.length === 0
      ? "統計データを募集中です。"
      : searching
        ? (hasSearch ? `${visible.length}種類の候補が見つかりました。` : "メーカーを選ぶと、シューズの候補が表示されます。")
        : `平均寿命が長い上位${visible.length}種類を表示しています（全${communityStatistics.length}種類）。`);
    const showRanking = !searching && visible.length > 0 && communityLoadState === "ready";
    communityRankingScale.hidden = !showRanking;
    const rankingMaximum = visible.reduce((maximum, stat) => Math.max(maximum, Number(stat.average_km)), 0);
    communityRankingMaximum.textContent = toKm(rankingMaximum);
    rememberOpenShoes(communityStatsBody, "community");
    communityStatsBody.innerHTML = "";
    if (visible.length === 0) {
      const message = messages[communityLoadState] || (communityStatistics.length === 0
        ? "登録されているシューズはまだありません"
        : hasSearch ? "一致するシューズはありません。" : "メーカーを選ぶか、メーカー名・シューズ名を入力してください。");
      communityStatsBody.appendChild(personalText("p", "shoe-tool__cards-empty", message));
      return;
    }

    visible.forEach((stat, index) => {
      const shoe = shoeParts({ shoeName: stat.shoe_name });
      const { entry, cards } = createShoeEntry(shoe, stat.shoe_name, "community");
      if (!searching) {
        entry.className += " shoe-tool__ranking-entry";
        const chart = document.createElement("span");
        chart.className = "shoe-tool__ranking-chart";
        chart.appendChild(personalText("span", "shoe-tool__ranking-position", `${index + 1}位`));
        const track = document.createElement("span");
        track.className = "shoe-tool__ranking-track";
        track.setAttribute("aria-hidden", "true");
        const fill = document.createElement("span");
        fill.className = "shoe-tool__ranking-fill";
        fill.style.width = `${Number(stat.average_km) / rankingMaximum * 100}%`;
        track.appendChild(fill);
        chart.appendChild(track);
        const value = document.createElement("span");
        value.className = "shoe-tool__ranking-value";
        value.appendChild(personalText("strong", "", toKm(stat.average_km)));
        value.appendChild(personalText("small", "", `${stat.sample_count}件`));
        chart.appendChild(value);
        entry.children[0].appendChild(chart);
      }
      cards.appendChild(createStatCard(shoe, [
        ["メーカー", shoe.manufacturer || "未設定", false],
        ["件数", `${stat.sample_count}件`, false],
        ["平均", toKm(stat.average_km), true],
        ["中央値", toKm(stat.median_km), true],
        ["観測範囲", `${toKm(stat.minimum_km)}〜${toKm(stat.maximum_km)}`, false]
      ]));
      communityStatsBody.appendChild(entry);
    });
  }

  async function fetchShoeCatalog() {
    if (!COMMUNITY_ENABLED) return;
    try {
      const pageSize = 1000;
      const models = [];
      for (let offset = 0; ; offset += pageSize) {
        const endpoint = `${SUPABASE_URL}/rest/v1/rpc/get_shoe_catalog?order=shoe_name.asc,manufacturer.asc,model_name.asc&limit=${pageSize}&offset=${offset}`;
        const response = await fetch(endpoint, {
          headers: { apikey: SUPABASE_PUBLISHABLE_KEY }
        });
        if (!response.ok) throw new Error(`catalog_${response.status}`);
        const page = await response.json();
        if (!Array.isArray(page)) throw new Error("invalid_catalog");
        page.forEach((entry) => {
          if (!entry || typeof entry.shoe_name !== "string") return;
          const shoe = shoeParts({
            shoeName: entry.shoe_name,
            manufacturer: typeof entry.manufacturer === "string" ? entry.manufacturer : "",
            modelName: typeof entry.model_name === "string" ? entry.model_name : ""
          });
          if (shoe.manufacturer && shoe.modelName && shoe.manufacturer !== CUSTOM_OPTION && shoe.modelName !== CUSTOM_OPTION) {
            models.push(shoe);
          }
        });
        if (page.length < pageSize) break;
      }
      sharedCatalog = models;
      refreshManufacturers();
      refreshModels(true);
      renderCommunityView();
    } catch (error) {
      // Keep local records, manual input and previously loaded names usable.
      console.warn("共有シューズ候補を取得できませんでした。", error);
    }
  }

  async function fetchCommunityStats() {
    if (!COMMUNITY_ENABLED) {
      communityLoadState = "disabled";
      renderCommunityStats([]);
      return;
    }

    communityLoadState = "loading";
    renderCommunityView();
    try {
      const fields = "shoe_name,sample_count,average_km,median_km,minimum_km,maximum_km,updated_at";
      const stats = [];
      // Continue to an empty page so a server-side row cap never truncates search.
      for (let offset = 0; ; ) {
        const endpoint = `${SUPABASE_URL}/rest/v1/shoe_lifespan_stats?select=${fields}&order=sample_count.desc,shoe_name.asc,shoe_model_id.asc&limit=1000&offset=${offset}`;
        const response = await fetch(endpoint, {
          headers: { apikey: SUPABASE_PUBLISHABLE_KEY }
        });
        if (!response.ok) throw new Error(`stats_${response.status}`);
        const page = await response.json();
        if (!Array.isArray(page)) throw new Error("invalid_stats");
        if (page.length === 0) break;
        stats.push(...page);
        offset += page.length;
      }
      communityLoadState = "ready";
      renderCommunityStats(stats);
    } catch (error) {
      communityLoadState = "error";
      renderCommunityStats([]);
    }
  }

  async function submitCommunity(record) {
    if (record.lifecycle !== "retired") throw new Error("使用中の距離は寿命統計へ送信できません。");
    const endpoint = `${SUPABASE_URL}/functions/v1/submit-shoe-lifespan`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        requestId: record.id,
        ...(record.pendingUpdate ? { action: "save" } : {}),
        clientId: getClientId(record),
        shoeName: record.shoeName,
        // Legacy retries keep the exact original name used for aggregation.
        ...(record.structuredNames ? {
          manufacturer: record.manufacturer,
          modelName: record.modelName
        } : {}),
        distanceKm: record.distance,
        consent: true
      })
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const messages = {
        invalid_submission: "入力内容を確認してください。",
        record_not_owned: "この記録を更新できません。登録時と同じブラウザで操作してください。",
        server_not_configured: "統計は現在準備中です。"
      };
      throw new Error(messages[result.error] || "送信に失敗しました。");
    }
    if (record.structuredNames && result.shoe && typeof result.shoe.manufacturer === "string" && typeof result.shoe.modelName === "string" && typeof result.shoe.shoeName === "string") {
      record.manufacturer = result.shoe.manufacturer;
      record.modelName = result.shoe.modelName;
      record.shoeName = result.shoe.shoeName;
    }
  }

  async function retryShare(record) {
    if (!COMMUNITY_ENABLED || isSaving || record.lifecycle !== "retired") return;
    setSaving(true);
    setRecordFeedback(record.id, "再送しています…");
    try {
      const provided = { ...record };
      await submitCommunity(provided);
      provided.shareStatus = "shared";
      provided.pendingUpdate = false;
      Object.assign(record, await persistRecord(provided));
      saveRecords();
      renderAllLocal();
      setRecordFeedback(record.id, "データを提供しました。", "success");
      await Promise.all([fetchShoeCatalog(), fetchCommunityStats()]);
    } catch (error) {
      setRecordFeedback(record.id, error.message, "error");
    } finally {
      setSaving(false);
    }
  }

  function setSaving(saving, registering = false) {
    isSaving = saving;
    submitButton.disabled = saving || (account.signedIn && !cloudReady);
    accountUI.setBusy(saving);
    submitButton.textContent = saving && registering ? "登録中…" : "記録を追加";
    renderRecords();
  }

  function startEditing(record) {
    if (isSaving) return;
    editingRecordId = record.id;
    const shoe = shoeParts(record);
    recordEditDraft = { ...shoe, normalizedManufacturer: shoe.manufacturer,
      distance: String(record.distance), lifecycle: record.lifecycle, pairLabel: labelDrafts.get(record.id) ?? record.pairLabel ?? "" };
    recordFeedback.delete(record.id);
    renderRecords();
    recordEditors.get(record.id)?.distance.focus({ preventScroll: true });
  }

  async function saveRecordChanges(values, existing = null, report = setFormStatus) {
    if (isSaving) return;
    if (account.signedIn && !cloudReady) { report("ブラウザを再読み込みして、データを取得してください。", "error"); return; }
    const lifecycle = existing?.lifecycle === "retired" ? "retired"
      : values.lifecycle === "retired" ? "retired" : "active";
    const rawManufacturer = normalizeManufacturer(values.manufacturer);
    const rawModel = cleanName(values.modelName);
    const previousShoe = existing ? shoeParts(existing) : null;
    const keepingNames = existing && rawManufacturer === previousShoe.manufacturer && rawModel === previousShoe.modelName;
    const { manufacturer, modelName } = keepingNames ? previousShoe
      : shoeNames.resolveShoe(rawManufacturer, rawModel, knownShoes());
    const shoeName = keepingNames ? existing.shoeName : `${manufacturer} ${modelName}`;
    const structuredNames = keepingNames ? existing.structuredNames : true;
    const rawDistance = String(values.distance ?? "").trim();
    const distance = Number(rawDistance);
    const pairLabel = cleanName(values.pairLabel);

    if (pairLabel.length > 40) {
      report("識別名は40文字以内で入力してください。", "error");
      return;
    }
    const minimumDistance = lifecycle === "retired" ? 10 : 0;
    if ((!keepingNames && manufacturer.length < 2) || manufacturer.length > 40 || modelName.length < 2 || shoeName.length > 80 || !rawDistance || !Number.isFinite(distance) || distance < minimumDistance || distance > 3000) {
      report(`メーカー名・シューズ名と${minimumDistance}〜3000kmの走行距離を入力してください。メーカー名とシューズ名は合計80文字以内で入力してください。`, "error");
      return;
    }
    const roundedDistance = Math.round(distance * 10) / 10;
    const publicChanged = existing && (existing.shoeName !== shoeName || existing.distance !== roundedDistance ||
      existing.manufacturer !== manufacturer || existing.modelName !== modelName);
    const retiring = existing?.lifecycle === "active" && lifecycle === "retired";
    const needsCommunitySave = lifecycle === "retired" && (existing
      ? retiring ? COMMUNITY_ENABLED : existing.shareStatus !== "private" && (publicChanged || existing.shareStatus === "failed")
      : COMMUNITY_ENABLED);
    if (!existing && !newRecordIdentity) newRecordIdentity = { id: createUuid(), createdAt: new Date().toISOString() };
    let candidate = existing ? { ...existing } : { ...newRecordIdentity,
      shareStatus: COMMUNITY_ENABLED ? "failed" : "private", pendingUpdate: false };
    if (existing && publicChanged && candidate.shareStatus !== "private") candidate.pendingUpdate = true;
    Object.assign(candidate, { shoeName, manufacturer, modelName, structuredNames, pairLabel, lifecycle, distance: roundedDistance });
    if (lifecycle === "active") { candidate.shareStatus = "private"; candidate.pendingUpdate = false; }
    if (needsCommunitySave) candidate.shareStatus = "failed";
    if (account.signedIn) {
      candidate.contributionClientId ||= getClientId(candidate);
      setSaving(true, !existing);
      report("データを保存しています…");
      try { candidate = await persistRecord(candidate); }
      catch (error) { report(error.message, "error"); setSaving(false); return; }
    }
    const record = existing ? Object.assign(existing, candidate) : candidate;
    labelDrafts.delete(record.id);
    if (!existing) records.unshift(record);
    saveRecords();
    if (existing) {
      editingRecordId = null;
      recordEditDraft = null;
      revealRecordId = record.id;
    } else resetRecordForm();
    recordView = lifecycle;
    renderAllLocal();

    const reportSaved = (message, type = "success") => {
      report(message, type);
      if (existing) return;
      revealRecordId = record.id;
      setRecordFeedback(record.id, message, type);
      if (registrationDialog.open) registrationDialog.close();
    };

    if (!needsCommunitySave || !COMMUNITY_ENABLED) {
      if (account.signedIn) setSaving(false);
      reportSaved(account.signedIn ? "データを保存しました。" : existing ? "このブラウザの記録を変更しました。" : "このブラウザに記録しました。");
      if (existing) recordActionButtons.get(record.id)?.edit.focus({ preventScroll: true });
      return;
    }

    setSaving(true, !existing);
    report(existing ? "変更を保存し、匿名統計を更新しています…" : "データを送信しています…");
    try {
      const provided = { ...record };
      await submitCommunity(provided);
      provided.shareStatus = "shared";
      provided.pendingUpdate = false;
      Object.assign(record, await persistRecord(provided));
      saveRecords();
      if (existing) revealRecordId = record.id;
      renderAllLocal();
      reportSaved(existing ? "記録と匿名統計を更新しました。" : "データを提供しました。");
      await Promise.all([fetchShoeCatalog(), fetchCommunityStats()]);
    } catch (error) {
      reportSaved(`${error.message} ${account.signedIn ? "データは保存されています。統計への提供は再試行できます。" : "ブラウザ内の記録は保存されています。"}`, "error");
    } finally {
      setSaving(false);
      if (existing) recordActionButtons.get(record.id)?.edit.focus({ preventScroll: true });
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    await saveRecordChanges({ manufacturer: selectedManufacturer(),
      modelName: modelSelect.value === CUSTOM_OPTION ? customModel.value : modelSelect.value,
      lifecycle: lifecycleSelect.value, distance: document.getElementById("distance").value,
      pairLabel: document.getElementById("pair-label").value });
  });

  function selectCommunityTab(view, focus = false) {
    communityView = view;
    renderCommunityView();
    if (focus) (view === "top" ? communityTopTab : communitySearchTab).focus();
  }

  [communityTopTab, communitySearchTab].forEach((tab, index) => {
    tab.addEventListener("click", () => selectCommunityTab(index === 0 ? "top" : "search"));
    tab.addEventListener("keydown", (event) => {
      let next;
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") next = 1 - index;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = 1;
      else return;
      event.preventDefault();
      selectCommunityTab(next === 0 ? "top" : "search", true);
    });
  });
  communitySearch.addEventListener("input", renderCommunityView);
  communityUnlockRegistration.addEventListener("click", () => {
    if (isSaving || (account.signedIn && !cloudReady)) return;
    lifecycleSelect.value = "retired";
    updateLifecycleFields();
    openRegistrationDialog();
    manufacturerSelect.focus();
  });

  function selectRecordTab(view, focus = false) {
    recordView = view;
    renderRecords();
    if (focus) (view === "active" ? recordActiveTab : recordRetiredTab).focus();
  }
  [recordActiveTab, recordRetiredTab].forEach((tab, index) => {
    tab.addEventListener("click", () => selectRecordTab(index === 0 ? "active" : "retired"));
    tab.addEventListener("keydown", (event) => {
      const next = event.key === "Home" ? 0 : event.key === "End" ? 1
        : event.key === "ArrowRight" || event.key === "ArrowLeft" ? 1 - index : null;
      if (next === null) return;
      event.preventDefault();
      selectRecordTab(next === 0 ? "active" : "retired", true);
    });
  });

  updateLifecycleFields();
  renderAllLocal();
  fetchShoeCatalog();
  fetchCommunityStats();
  if (account.hasSavedSession) setSaving(true);
  accountUI.start().finally(() => { if (isSaving) setSaving(false); });
})();
