import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { webcrypto } from "node:crypto";
import * as shoeNames from "../assets/js/shoe-names.mjs";
import { createShoeAccount } from "../assets/js/shoe-account.mjs";
import { mountShoeAccountUI } from "../assets/js/shoe-account-ui.mjs";

const html = fs.readFileSync(new URL("../_site/running/shoe-lifespan.html", import.meta.url), "utf8");
const source = fs.readFileSync(new URL("../assets/js/shoe-lifespan-app.mjs", import.meta.url), "utf8")
  .replace(/^import [^\n]+;\s*/gm, "");
// API fixtures for behavior tests; the app itself has no bundled shoe list.
const catalogFixture = [
  { manufacturer: "NIKE", model_name: "Pegasus 41", shoe_name: "NIKE Pegasus 41" },
  { manufacturer: "NIKE", model_name: "Vaporfly 3", shoe_name: "NIKE Vaporfly 3" },
  { manufacturer: "adidas", model_name: "ADIZERO EVO SL", shoe_name: "adidas ADIZERO EVO SL" }
];
assert.ok(!html.includes("data-shoe-catalog"));
assert.ok(!fs.existsSync(new URL("../_data/shoe_catalog.yml", import.meta.url)));
assert.ok(html.includes("シューズの記録は統計に利用しています"));
assert.ok(/<header[^>]*class="shoe-tool__hero[\s\S]*?class="shoe-tool__notice"[\s\S]*?href="\/running\/privacypolicy.html"[\s\S]*?<\/header>/.test(html));
assert.ok(!html.includes('id="share-stats"'));
assert.ok(!html.includes('id="cancel-edit"'));
assert.ok(!html.includes('id="personal-stats-body"'));
assert.ok(!html.includes("自分のシューズ集計"));
assert.ok(!html.includes('id="clear-all"'));
assert.ok(!html.includes("clearAllButton"));
assert.ok(!html.includes("自分の記録を全件削除"));

class Element {
  constructor(id = "") {
    this.id = id;
    this.children = [];
    this.handlers = {};
    this.value = "";
    this.disabled = false;
    this.hidden = false;
    this.open = false;
    this.attributes = {};
    this.style = {};
  }
  set innerHTML(value) {
    this.children = [];
    if (this.id === "manufacturer" || this.id === "shoe-name") this.value = "";
    for (const match of value.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/g)) {
      const child = new Element();
      child.textContent = match[2];
      this.children.push(child);
    }
  }
  get options() { return this.children; }
  appendChild(child) { this.children.push(child); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  focus() { this.focused = true; }
  scrollIntoView() {}
  showModal() { this.open = true; }
  close() { this.open = false; return this.emit("close"); }
  addEventListener(type, handler) { (this.handlers[type] ||= []).push(handler); }
  async emit(type, properties = {}) {
    for (const handler of this.handlers[type] || []) await handler({ preventDefault() {}, ...properties });
  }
}

async function startApp(saved = [], enabled = false, communityStats = [], settings = {}) {
  const ids = ["record-form", "record-heading", "record-help", "registration-dialog", "open-registration", "close-registration", "lifecycle", "record-tab-active", "record-tab-retired", "record-list-panel", "submit-record", "form-status",
    "records-body", "community-stats-body", "community-status",
    "personal-records-count",
    "featured-shoe", "featured-shoe-name", "featured-shoe-pair", "featured-shoe-distance-label", "featured-shoe-remaining", "featured-shoe-status", "featured-shoe-meter", "featured-shoe-progress", "featured-shoe-percentage", "featured-shoe-reference",
    "community-tab-top", "community-tab-search", "community-stats-panel", "community-search-controls", "community-search",
    "community-manufacturers", "community-search-lock", "community-unlock-registration",
    "community-ranking-scale", "community-ranking-maximum",
    "manufacturer", "shoe-name", "custom-manufacturer", "custom-shoe-name",
    "custom-manufacturer-wrap", "custom-shoe-name-wrap", "manufacturer-name-options", "model-name-suggestions", "distance", "pair-label"];
  const elements = Object.fromEntries(ids.map((id) => [id, new Element(id)]));
  elements.lifecycle.value = "active";
  const storage = new Map([["shoeLifespanRecordsV2", JSON.stringify(saved)]]);
  const config = { dataset: { supabaseUrl: enabled ? "https://example.supabase.co" : "", supabasePublishableKey: enabled ? "test-public-key" : "" } };
  const fields = { manufacturer: "manufacturer", shoeModel: "shoe-name", customShoeModel: "custom-shoe-name", distance: "distance", pairLabel: "pair-label" };
  const sent = [];
  const requests = [];
  const warnings = [];
  let accountActions;
  elements["record-form"].reset = () => {
    for (const id of ["manufacturer", "shoe-name", "custom-manufacturer", "custom-shoe-name", "distance", "pair-label"]) elements[id].value = "";
    elements.lifecycle.value = "active";
  };
  const context = vm.createContext({
    shoeNames, URL, TextEncoder,
    createShoeAccount: settings.accountApi ? () => settings.accountApi : createShoeAccount,
    mountShoeAccountUI: settings.accountApi ? (options) => {
      accountActions = options;
      return { setBusy() {}, update() {}, async start() {} };
    } : mountShoeAccountUI,
    console: { ...console, warn: (...args) => warnings.push(args) }, crypto: webcrypto,
    window: { crypto: webcrypto, matchMedia: () => ({ matches: settings.mobile === true }) },
    document: { querySelector: () => config, getElementById: (id) => elements[id], createElement: (tag) => {
      const element = new Element(); element.tagName = tag.toUpperCase(); return element;
    } },
    localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    FormData: class { get(name) { return elements[fields[name]]?.value || ""; } },
    fetch: async (url, options = {}) => {
      requests.push(url);
      if (options.method === "POST") sent.push(JSON.parse(options.body));
      if (url.includes("/rpc/get_shoe_catalog")) {
        if (settings.catalogGate) await settings.catalogGate;
        const offset = Number(new URL(url).searchParams.get("offset"));
        return {
          ok: !settings.catalogFailure,
          status: settings.catalogFailure ? 503 : 200,
          json: async () => (settings.catalog || catalogFixture).slice(offset, offset + 1000)
        };
      }
      if (url.includes("/rest/v1/shoe_lifespan_stats")) {
        if (settings.statsGate) await settings.statsGate;
        const offset = Number(new URL(url).searchParams.get("offset"));
        return { ok: !settings.statsFailure, status: settings.statsFailure ? 503 : 200,
          json: async () => communityStats.slice(offset, offset + (settings.statsPageSize || 1000)) };
      }
      return { ok: !settings.submitFailure, status: settings.submitFailure ? 500 : 201,
        json: async () => settings.submitFailure ? { error: "storage_error" } : { ok: true, shoe: settings.canonicalResponse } };
    }
  });
  new vm.Script(source).runInContext(context);
  await new Promise((resolve) => setImmediate(resolve));
  // Existing scenarios explicitly exercise completed records. Active-shoe
  // scenarios below keep the actual default form state and default record tab.
  if (settings.lifecycle !== "active") {
    elements.lifecycle.value = "retired";
    await elements.lifecycle.emit("change");
    await elements["record-tab-retired"].emit("click");
  }
  return { elements, storage, sent, requests, warnings, accountActions };
}

function recordItems(elements) {
  return elements["records-body"].children.filter((entry) => entry.tagName === "DETAILS")
    .flatMap((entry) => entry.children[1].children.map((card) => {
      const pair = card.children.find((child) => child.className === "shoe-tool__card-pair");
      const footer = card.children.find((child) => child.className === "shoe-tool__card-footer");
      return {
      entry, card, manufacturer: entry.children[0].children[0], model: entry.children[0].children[1],
      distance: card.children[1].children[0], pairLabel: pair.children[1],
      status: footer.children[0], meter: card.children.find((child) => child.className.startsWith("shoe-tool__lifespan")),
      edit: footer.children[1].children[0], remove: footer.children[1].children[1]
    }; }));
}

function statItems(elements, id = "community-stats-body") {
  return elements[id].children.filter((entry) => entry.tagName === "DETAILS").map((entry) => {
    const card = entry.children[1].children[0];
    return { entry, card, manufacturer: entry.children[0].children[0], model: entry.children[0].children[1],
      values: card.children[1].children.map((row) => row.children[1]) };
  });
}

function personalSummaries(elements) {
  return elements["records-body"].children.filter((entry) => entry.tagName === "DETAILS").flatMap((entry) => {
    const card = entry.children.find((child) => child.className.includes("shoe-tool__personal-summary"));
    return card ? [{ entry, card, model: entry.children[0].children[1], title: card.children[0],
      values: card.children[1].children.map((row) => row.children[1]) }] : [];
  });
}

function getEditor(elements) {
  const form = recordItems(elements).flatMap((item) => item.card.children)
    .find((child) => child.className === "shoe-tool__record-editor");
  if (!form) return null;
  const fields = Object.fromEntries(form.children.filter((child) => child.tagName === "LABEL")
    .map((label) => [label.children[1].name, label.children[1]]));
  return { ...fields, form, status: form.children.find((child) => child.getAttribute("role") === "status"),
    save: form.children.at(-1).children[0], cancel: form.children.at(-1).children[1] };
}

const legacy = { id: "7529e394-f7f0-4d81-9ee3-3ce9ec04d675", shoeName: "Nike Pegasus 41", distance: 500, shareStatus: "private" };
const app = await startApp([legacy, { ...legacy, id: "old-unknown", shoeName: "旧シューズ" },
  { ...legacy, id: "old-adidas", shoeName: "adidas ADIZERO EVO SL" }]);
const e = app.elements;
assert.equal(e["registration-dialog"].open, false);
await e["open-registration"].emit("click");
assert.equal(e["registration-dialog"].open, true);
assert.equal(e["open-registration"].getAttribute("aria-expanded"), "true");
e.distance.value = "123";
await e["close-registration"].emit("click");
assert.equal(e["registration-dialog"].open, false);
assert.equal(e["open-registration"].getAttribute("aria-expanded"), "false");
assert.equal(e["open-registration"].focused, true);
await e["open-registration"].emit("click");
assert.equal(e.distance.value, "123");
await e["registration-dialog"].close();
assert.equal(e["registration-dialog"].open, false);
e.distance.value = "";
assert.equal(e["shoe-name"].disabled, true);
assert.equal(recordItems(e)[0].manufacturer.textContent, "NIKE");
assert.equal(recordItems(e)[0].model.textContent, "Pegasus 41");
assert.equal(recordItems(e)[1].model.textContent, "旧シューズ");

e.manufacturer.value = "NIKE";
await e.manufacturer.emit("change");
assert.ok(e["shoe-name"].options.some((option) => option.value === "Pegasus 41"));
assert.ok(!e["shoe-name"].options.some((option) => option.value === "ADIZERO EVO SL"));
e["shoe-name"].value = "Pegasus 41";
e.manufacturer.value = "adidas";
await e.manufacturer.emit("change");
assert.equal(e["shoe-name"].value, "");
assert.ok(e["shoe-name"].options.some((option) => option.value === "ADIZERO EVO SL"));

e.manufacturer.value = "__custom__";
await e.manufacturer.emit("change");
e["custom-manufacturer"].value = "My Brand";
await e["custom-manufacturer"].emit("input");
e["shoe-name"].value = "__custom__";
await e["shoe-name"].emit("change");
assert.equal(e["custom-shoe-name"].required, true);
e["custom-shoe-name"].value = "Daily Runner";
await e["open-registration"].emit("click");
e.distance.value = "not-a-number";
await e["record-form"].emit("submit");
assert.equal(e["registration-dialog"].open, true);
assert.equal(e["custom-shoe-name"].value, "Daily Runner");
e.distance.value = "650";
await e["record-form"].emit("submit");
assert.equal(e["registration-dialog"].open, false);
assert.equal(e["open-registration"].getAttribute("aria-expanded"), "false");
assert.equal(e["open-registration"].focused, true);
const stored = JSON.parse(app.storage.get("shoeLifespanRecordsV2"));
assert.equal(stored[0].manufacturer, "My Brand");
assert.equal(stored[0].modelName, "Daily Runner");
assert.equal(stored[0].shoeName, "My Brand Daily Runner");
assert.equal(stored[0].structuredNames, true);
assert.equal(stored[1].shoeName, legacy.shoeName);
assert.equal(app.sent.length, 0);
assert.equal(e["shoe-name"].disabled, true);
assert.equal(e["custom-shoe-name"].disabled, true);

const reloaded = await startApp(stored, true);
const r = reloaded.elements;
r.manufacturer.value = "My Brand";
await r.manufacturer.emit("change");
assert.ok(r["shoe-name"].options.some((option) => option.value === "Daily Runner"));
r["shoe-name"].value = "Daily Runner";
r.distance.value = "700";
await r["open-registration"].emit("click");
await r["record-form"].emit("submit");
assert.equal(r["registration-dialog"].open, false);
assert.equal(reloaded.sent.length, 1);
assert.equal(reloaded.sent[0].manufacturer, "My Brand");
assert.equal(reloaded.sent[0].modelName, "Daily Runner");
assert.equal(reloaded.sent[0].shoeName, "My Brand Daily Runner");
assert.equal(reloaded.sent[0].consent, true);
assert.equal(JSON.parse(reloaded.storage.get("shoeLifespanRecordsV2"))[0].shareStatus, "shared");

const retryApp = await startApp([{ ...legacy, shareStatus: "failed" }], true);
await recordItems(retryApp.elements)[0].status.children[0].emit("click");
assert.equal(retryApp.sent[0].shoeName, "Nike Pegasus 41");
assert.equal(retryApp.sent[0].manufacturer, undefined);
assert.equal(retryApp.sent[0].requestId, legacy.id);

const privateApp = await startApp([legacy], true);
assert.equal(privateApp.sent.length, 0);
assert.equal(recordItems(privateApp.elements)[0].status.textContent, "提供なし");

const failedApp = await startApp([], true, [], { submitFailure: true });
failedApp.elements.manufacturer.value = "NIKE";
await failedApp.elements.manufacturer.emit("change");
failedApp.elements["shoe-name"].value = "Pegasus 41";
failedApp.elements.distance.value = "650";
await failedApp.elements["open-registration"].emit("click");
await failedApp.elements["record-form"].emit("submit");
assert.equal(failedApp.elements["registration-dialog"].open, false);
assert.ok(recordItems(failedApp.elements)[0].entry.open);
assert.ok(recordItems(failedApp.elements)[0].card.children.some(child => child.className.includes("shoe-tool__record-feedback") && child.textContent.includes("保存されています")));
assert.equal(failedApp.sent.length, 1);
assert.equal(failedApp.sent[0].consent, true);
assert.equal(JSON.parse(failedApp.storage.get("shoeLifespanRecordsV2"))[0].shareStatus, "failed");
assert.equal(failedApp.elements["submit-record"].disabled, false);

const communityApp = await startApp([], true, [{ shoe_name: "NIKE Community Model", sample_count: 1, average_km: 600, median_km: 600, minimum_km: 600, maximum_km: 600 }]);
communityApp.elements.manufacturer.value = "NIKE";
await communityApp.elements.manufacturer.emit("change");
assert.ok(communityApp.elements["shoe-name"].options.some((option) => option.value === "Community Model"));
assert.equal(statItems(communityApp.elements, "community-stats-body")[0].manufacturer.textContent, "NIKE");
assert.equal(statItems(communityApp.elements, "community-stats-body")[0].model.textContent, "Community Model");
assert.equal(statItems(communityApp.elements, "community-stats-body")[0].values[1].textContent, "1件");
console.log("PASS: dependent dropdowns, brand change, manual entries, legacy records/retries, local persistence, reset, community choices and structured API submission");

// A different browser with no personal records or published statistics still
// receives contributed names, including brands absent from the starter list.
const names = [
  { manufacturer: "Shared Brand", model_name: "Handmade Runner", shoe_name: "Shared Brand Handmade Runner" },
  { manufacturer: "SHARED BRAND", model_name: "handmade runner", shoe_name: "SHARED BRAND handmade runner" },
  { manufacturer: "NIKE", model_name: "PEGASUS 41", shoe_name: "NIKE PEGASUS 41" }
];
const sharedApp = await startApp([], true, [], { catalog: names });
assert.equal(sharedApp.elements.manufacturer.options.filter((option) => option.value.toLowerCase() === "shared brand").length, 1);
sharedApp.elements.manufacturer.value = "Shared Brand";
await sharedApp.elements.manufacturer.emit("change");
assert.equal(sharedApp.elements["shoe-name"].options.filter((option) => option.value.toLowerCase() === "handmade runner").length, 1);
sharedApp.elements.manufacturer.value = "NIKE";
await sharedApp.elements.manufacturer.emit("change");
assert.equal(sharedApp.elements["shoe-name"].options.filter((option) => option.value.toLowerCase() === "pegasus 41").length, 1);
assert.equal(sharedApp.elements["community-stats-body"].children[0].textContent, "登録されているシューズはまだありません");

const manyNames = Array.from({ length: 1001 }, (_, i) => ({ manufacturer: "Large Brand", model_name: `Model ${i}`, shoe_name: `Large Brand Model ${i}` }));
const pagedApp = await startApp([], true, [], { catalog: manyNames });
pagedApp.elements.manufacturer.value = "Large Brand";
await pagedApp.elements.manufacturer.emit("change");
assert.ok(pagedApp.elements["shoe-name"].options.some((option) => option.value === "Model 1000"));
assert.ok(pagedApp.requests.some((url) => url.includes("offset=1000")));

const unavailableApp = await startApp([legacy], true, [], { catalogFailure: true });
unavailableApp.elements.manufacturer.value = "NIKE";
await unavailableApp.elements.manufacturer.emit("change");
assert.ok(unavailableApp.elements["shoe-name"].options.some((option) => option.value === "Pegasus 41"));
assert.equal(unavailableApp.warnings.length, 1);

let finishCatalog;
const gate = new Promise((resolve) => { finishCatalog = resolve; });
const editingApp = await startApp([], true, [], { catalog: names, catalogGate: gate });
assert.ok(!editingApp.elements.manufacturer.options.some((option) => option.value === "NIKE"));
editingApp.elements.manufacturer.value = "__custom__";
await editingApp.elements.manufacturer.emit("change");
editingApp.elements["custom-manufacturer"].value = "Typing Brand";
await editingApp.elements["custom-manufacturer"].emit("input");
editingApp.elements["shoe-name"].value = "__custom__";
await editingApp.elements["shoe-name"].emit("change");
editingApp.elements["custom-shoe-name"].value = "Typing Model";
finishCatalog();
await new Promise((resolve) => setImmediate(resolve));
assert.equal(editingApp.elements["custom-manufacturer"].value, "Typing Brand");
assert.equal(editingApp.elements["custom-shoe-name"].value, "Typing Model");
assert.equal(editingApp.elements["shoe-name"].value, "__custom__");
assert.equal(editingApp.elements["custom-shoe-name"].required, true);
console.log("PASS: cross-browser names before statistics, deduplication, catalog pagination, offline fallback and preserving in-progress entries");

const seededApp = await startApp([], true, []);
assert.ok(seededApp.elements.manufacturer.options.some((option) => option.value === "NIKE"));
seededApp.elements.manufacturer.value = "NIKE";
await seededApp.elements.manufacturer.emit("change");
assert.ok(seededApp.elements["shoe-name"].options.some((option) => option.value === "Vaporfly 3"));
const emptyOfflineApp = await startApp([], false);
assert.equal(emptyOfflineApp.elements.manufacturer.options.length, 2);
assert.equal(emptyOfflineApp.elements.manufacturer.options[1].value, "__custom__");
assert.equal(emptyOfflineApp.elements["shoe-name"].disabled, true);
console.log("PASS: seeded choices come exclusively from the API; empty/offline browser supports manual input without YAML");

const aliasApp = await startApp([], true);
const a = aliasApp.elements;
a.manufacturer.value = "__custom__";
await a.manufacturer.emit("change");
a["custom-manufacturer"].value = "ＮＩＫＥ";
await a["custom-manufacturer"].emit("input");
a["shoe-name"].value = "__custom__";
await a["shoe-name"].emit("change");
a["custom-shoe-name"].value = "ぺが";
await a["custom-shoe-name"].emit("input");
assert.equal(a["model-name-suggestions"].hidden, false);
assert.equal(a["model-name-suggestions"].children[0].textContent, "Pegasus 41");
await a["model-name-suggestions"].children[0].emit("click");
assert.equal(a["custom-shoe-name"].value, "Pegasus 41");
assert.equal(a["custom-manufacturer"].value, "NIKE");
a["custom-shoe-name"].value = "ぺがさす４１";
await a["custom-shoe-name"].emit("blur");
assert.equal(a["custom-shoe-name"].value, "Pegasus 41");
a.distance.value = "650";
await a["record-form"].emit("submit");
assert.equal(aliasApp.sent[0].manufacturer, "NIKE");
assert.equal(aliasApp.sent[0].modelName, "Pegasus 41");

// The backend may know newer canonical names than this browser's catalog.
const canonicalApp = await startApp([], true, [], { catalog: [], canonicalResponse: {
  manufacturer: "NIKE", modelName: "Pegasus 41", shoeName: "NIKE Pegasus 41"
} });
const c = canonicalApp.elements;
c.manufacturer.value = "__custom__";
await c.manufacturer.emit("change");
c["custom-manufacturer"].value = "ナイキ";
await c["custom-manufacturer"].emit("input");
c["shoe-name"].value = "__custom__";
await c["shoe-name"].emit("change");
c["custom-shoe-name"].value = "ペガサス41";
c.distance.value = "650";
await c["record-form"].emit("submit");
const canonicalRecord = JSON.parse(canonicalApp.storage.get("shoeLifespanRecordsV2"))[0];
assert.equal(canonicalRecord.modelName, "Pegasus 41");
assert.equal(canonicalRecord.shoeName, "NIKE Pegasus 41");
console.log("PASS: live kana suggestions, picking a suggestion, blur canonicalization, canonical submission and server-name synchronization");

const rankedStats = [
  ["BROOKS Ghost 17", 1], ["NIKE Vomero 18", 2], ["New Balance FuelCell Rebel v5", 10],
  ["HOKA Clifton 10", 15], ["adidas ADIZERO EVO SL", 20], ["ASICS NOVABLAST 5", 25], ["NIKE Pegasus 41", 30]
].map(([shoe_name, sample_count]) => ({ shoe_name, sample_count, average_km: 600, median_km: 600,
  minimum_km: 400, maximum_km: 800 }));
const rankedApp = await startApp([legacy], true, rankedStats, { statsPageSize: 3 });
const ranked = rankedApp.elements;
const resultModels = () => statItems(ranked, "community-stats-body").map((row) => row.model.textContent);
assert.equal(ranked["community-stats-body"].children.length, 5);
assert.deepEqual(resultModels(), ["Pegasus 41", "NOVABLAST 5", "ADIZERO EVO SL", "Clifton 10", "FuelCell Rebel v5"]);
assert.equal(ranked["community-search-controls"].hidden, true);
assert.equal(ranked["community-tab-top"].getAttribute("aria-selected"), "true");
assert.ok(ranked["community-status"].textContent.includes("全7種類"));
assert.ok(rankedApp.requests.some((url) => url.includes("shoe_lifespan_stats") && url.includes("offset=3")));
await ranked["community-tab-search"].emit("click");
assert.equal(ranked["community-search-controls"].hidden, false);
assert.equal(ranked["community-stats-panel"].getAttribute("aria-labelledby"), "community-tab-search");
assert.equal(ranked["community-stats-body"].children[0].textContent, "メーカーを選ぶか、メーカー名・シューズ名を入力してください。");
ranked["community-search"].value = "ナイキ";
await ranked["community-search"].emit("input");
assert.deepEqual(resultModels(), ["Pegasus 41", "Vomero 18"]);
ranked["community-search"].value = "ｎｉｋｅ　ペガサス";
await ranked["community-search"].emit("input");
assert.deepEqual(resultModels(), ["Pegasus 41"]);
ranked["community-search"].value = "ボメロ";
await ranked["community-search"].emit("input");
assert.deepEqual(resultModels(), ["Vomero 18"]);
await ranked["community-tab-top"].emit("click");
assert.equal(ranked["community-stats-body"].children.length, 5);
assert.equal(ranked["community-search-controls"].hidden, true);
await ranked["community-tab-top"].emit("keydown", { key: "ArrowRight" });
assert.equal(ranked["community-tab-search"].getAttribute("aria-selected"), "true");
assert.equal(ranked["community-tab-search"].tabIndex, 0);
assert.equal(ranked["community-tab-search"].focused, true);
assert.equal(ranked["community-search"].value, "ボメロ");
assert.deepEqual(resultModels(), ["Vomero 18"]);
await ranked["community-tab-search"].emit("keydown", { key: "Home" });
assert.equal(ranked["community-tab-top"].getAttribute("aria-selected"), "true");
await ranked["community-tab-top"].emit("keydown", { key: "End" });
assert.equal(ranked["community-tab-search"].getAttribute("aria-selected"), "true");
ranked["community-search"].value = "見つからないシューズ";
await ranked["community-search"].emit("input");
assert.equal(ranked["community-stats-body"].children[0].textContent, "一致するシューズはありません。");
assert.equal(ranked["community-status"].textContent, "0種類の候補が見つかりました。");
ranked["community-search"].value = "";
await ranked["community-search"].emit("input");
assert.equal(ranked["community-stats-body"].children[0].textContent, "メーカーを選ぶか、メーカー名・シューズ名を入力してください。");

const allStats = Array.from({ length: 1001 }, (_, i) => ({ ...rankedStats[0], shoe_name: `Large Brand Model ${i}`, sample_count: i + 1 }));
const allStatsApp = await startApp([legacy], true, allStats);
assert.equal(statItems(allStatsApp.elements, "community-stats-body")[0].model.textContent, "Large Brand Model 1000");
assert.ok(allStatsApp.requests.some((url) => url.includes("shoe_lifespan_stats") && url.includes("offset=1000")));
await allStatsApp.elements["community-tab-search"].emit("click");
allStatsApp.elements["community-search"].value = "Model 1000";
await allStatsApp.elements["community-search"].emit("input");
assert.equal(allStatsApp.elements["community-stats-body"].children.length, 1);
assert.equal(statItems(allStatsApp.elements, "community-stats-body")[0].model.textContent, "Large Brand Model 1000");

const statsErrorApp = await startApp([legacy], true, [], { statsFailure: true });
await statsErrorApp.elements["community-tab-search"].emit("click");
statsErrorApp.elements["community-search"].value = "NIKE";
await statsErrorApp.elements["community-search"].emit("input");
assert.ok(statsErrorApp.elements["community-status"].textContent.includes("データを取得できませんでした"));
console.log("PASS: top five, all-model search, Japanese aliases, preserved query, keyboard tabs, >1000 statistics, smaller server page caps, empty results and API failure");

const pairsApp = await startApp([], true);
const pairs = pairsApp.elements;
for (const [pairLabel, distance] of [["青", "600"], [" 白 ", "800"]]) {
  pairs.lifecycle.value = "retired";
  await pairs.lifecycle.emit("change");
  pairs.manufacturer.value = "NIKE";
  await pairs.manufacturer.emit("change");
  pairs["shoe-name"].value = "Pegasus 41";
  pairs["pair-label"].value = pairLabel;
  pairs.distance.value = distance;
  await pairs["record-form"].emit("submit");
  assert.equal(pairs["pair-label"].value, "");
}
let savedPairs = JSON.parse(pairsApp.storage.get("shoeLifespanRecordsV2"));
assert.deepEqual(savedPairs.map((record) => record.pairLabel), ["白", "青"]);
assert.notEqual(savedPairs[0].id, savedPairs[1].id);
assert.equal(pairsApp.sent.length, 2);
assert.notEqual(pairsApp.sent[0].requestId, pairsApp.sent[1].requestId);
for (const sent of pairsApp.sent) {
  assert.equal(sent.shoeName, "NIKE Pegasus 41");
  assert.equal(Object.hasOwn(sent, "pairLabel"), false);
}
assert.equal(recordItems(pairs)[0].pairLabel.value, "白");
assert.equal(recordItems(pairs)[1].pairLabel.value, "青");
assert.equal(personalSummaries(pairs).length, 1);
assert.equal(personalSummaries(pairs)[0].title.textContent, "使い終えた2足の集計");
assert.equal(personalSummaries(pairs)[0].values[0].textContent, "700.0 km");
assert.equal(personalSummaries(pairs)[0].values[1].textContent, "700.0 km");

const blueLabel = recordItems(pairs)[1].pairLabel;
blueLabel.value = "  練習用（青）  ";
await blueLabel.emit("input");
await blueLabel.emit("change");
savedPairs = JSON.parse(pairsApp.storage.get("shoeLifespanRecordsV2"));
assert.equal(savedPairs[1].pairLabel, "練習用(青)");
assert.equal(savedPairs[1].id, pairsApp.sent[0].requestId);
assert.equal(savedPairs[1].shareStatus, "shared");
assert.equal(pairsApp.sent.length, 2);

const reloadedPairs = await startApp(savedPairs, true);
assert.equal(recordItems(reloadedPairs.elements)[1].pairLabel.value, "練習用(青)");
assert.equal(reloadedPairs.sent.length, 0);
await recordItems(reloadedPairs.elements)[0].remove.emit("click");
const remainingPairs = JSON.parse(reloadedPairs.storage.get("shoeLifespanRecordsV2"));
assert.equal(remainingPairs.length, 1);
assert.equal(remainingPairs[0].pairLabel, "練習用(青)");
assert.equal(remainingPairs[0].distance, 600);
assert.equal(personalSummaries(reloadedPairs.elements).length, 0);

const legacyLabelApp = await startApp([legacy], true);
const legacyLabel = recordItems(legacyLabelApp.elements)[0].pairLabel;
assert.equal(legacyLabel.value, "");
legacyLabel.value = "1足目";
await legacyLabel.emit("input");
const renamedLegacy = JSON.parse(legacyLabelApp.storage.get("shoeLifespanRecordsV2"))[0];
assert.equal(renamedLegacy.pairLabel, "1足目");
assert.equal(renamedLegacy.id, legacy.id);
assert.equal(renamedLegacy.shoeName, legacy.shoeName);
assert.equal(renamedLegacy.shareStatus, "private");
assert.equal(legacyLabelApp.sent.length, 0);

pairs.manufacturer.value = "NIKE";
await pairs.manufacturer.emit("change");
pairs["shoe-name"].value = "Pegasus 41";
pairs.distance.value = "650";
pairs["pair-label"].value = "あ".repeat(41);
await pairs["record-form"].emit("submit");
assert.equal(pairsApp.sent.length, 2);
assert.equal(JSON.parse(pairsApp.storage.get("shoeLifespanRecordsV2")).length, 2);
assert.equal(pairs["form-status"].textContent, "識別名は40文字以内で入力してください。");

const labelledRetryApp = await startApp([{ ...legacy, pairLabel: "白", shareStatus: "failed" }], true);
await recordItems(labelledRetryApp.elements)[0].status.children[0].emit("click");
assert.equal(labelledRetryApp.sent[0].requestId, legacy.id);
assert.equal(Object.hasOwn(labelledRetryApp.sent[0], "pairLabel"), false);
assert.equal(JSON.parse(labelledRetryApp.storage.get("shoeLifespanRecordsV2"))[0].pairLabel, "白");
console.log("PASS: separate pairs of one model, optional local labels, inline autosave, reload, individual deletion, unchanged aggregates, private labels, legacy editing, length validation and retry persistence");

const editableRecord = { ...legacy, shareStatus: "shared", pairLabel: "1足目", createdAt: "2026-11-01T00:00:00.000Z" };
const editApp = await startApp([editableRecord], true);
const edit = editApp.elements;
await recordItems(edit)[0].edit.emit("click");
assert.equal(getEditor(edit).manufacturer.value, "NIKE");
assert.equal(getEditor(edit).modelName.value, "Pegasus 41");
assert.equal(getEditor(edit).distance.value, "500");
assert.equal(getEditor(edit).pairLabel.value, "1足目");
getEditor(edit).distance.value = "700";
await getEditor(edit).form.emit("submit");
let edited = JSON.parse(editApp.storage.get("shoeLifespanRecordsV2"));
assert.equal(edited.length, 1);
assert.equal(edited[0].id, editableRecord.id);
assert.equal(edited[0].createdAt, editableRecord.createdAt);
assert.equal(edited[0].distance, 700);
assert.equal(edited[0].pendingUpdate, false);
assert.equal(editApp.sent[0].action, "save");
assert.equal(editApp.sent[0].requestId, editableRecord.id);
assert.equal(editApp.sent[0].shoeName, editableRecord.shoeName);
assert.equal(editApp.sent[0].manufacturer, undefined);
assert.equal(getEditor(edit), null);
assert.equal(personalSummaries(edit).length, 0);
assert.equal(recordItems(edit)[0].distance.textContent, "700.0");

await recordItems(edit)[0].edit.emit("click");
getEditor(edit).manufacturer.value = "adidas";
await getEditor(edit).manufacturer.emit("change");
getEditor(edit).modelName.value = "ADIZERO EVO SL";
getEditor(edit).distance.value = "900";
getEditor(edit).pairLabel.value = "白";
await getEditor(edit).form.emit("submit");
edited = JSON.parse(editApp.storage.get("shoeLifespanRecordsV2"));
assert.equal(edited.length, 1);
assert.equal(edited[0].id, editableRecord.id);
assert.equal(edited[0].shoeName, "adidas ADIZERO EVO SL");
assert.equal(editApp.sent[1].manufacturer, "adidas");
assert.equal(editApp.sent[1].modelName, "ADIZERO EVO SL");
assert.equal(editApp.sent[1].action, "save");
assert.equal(editApp.sent[1].requestId, editableRecord.id);
assert.equal(Object.hasOwn(editApp.sent[1], "pairLabel"), false);
assert.equal(recordItems(edit)[0].manufacturer.textContent, "adidas");

await recordItems(edit)[0].edit.emit("click");
getEditor(edit).distance.value = "950";
await getEditor(edit).cancel.emit("click");
assert.equal(JSON.parse(editApp.storage.get("shoeLifespanRecordsV2"))[0].distance, 900);
assert.equal(editApp.sent.length, 2);
await recordItems(edit)[0].edit.emit("click");
getEditor(edit).pairLabel.value = "レース用";
await getEditor(edit).form.emit("submit");
assert.equal(JSON.parse(editApp.storage.get("shoeLifespanRecordsV2"))[0].pairLabel, "レース用");
assert.equal(editApp.sent.length, 2);

const editFailedApp = await startApp([editableRecord], true, [], { submitFailure: true });
await recordItems(editFailedApp.elements)[0].edit.emit("click");
getEditor(editFailedApp.elements).distance.value = "850";
await getEditor(editFailedApp.elements).form.emit("submit");
const pending = JSON.parse(editFailedApp.storage.get("shoeLifespanRecordsV2"));
assert.equal(pending.length, 1);
assert.equal(pending[0].id, editableRecord.id);
assert.equal(pending[0].distance, 850);
assert.equal(pending[0].shareStatus, "failed");
assert.equal(pending[0].pendingUpdate, true);
const resumedEdit = await startApp(pending, true);
await recordItems(resumedEdit.elements)[0].status.children[0].emit("click");
assert.equal(resumedEdit.sent[0].action, "save");
assert.equal(resumedEdit.sent[0].requestId, editableRecord.id);
assert.equal(resumedEdit.sent[0].distanceKm, 850);
assert.equal(JSON.parse(resumedEdit.storage.get("shoeLifespanRecordsV2"))[0].shareStatus, "shared");
assert.equal(JSON.parse(resumedEdit.storage.get("shoeLifespanRecordsV2"))[0].pendingUpdate, false);

const unknownEditApp = await startApp([{ ...legacy, shoeName: "旧シューズ" }], true);
await recordItems(unknownEditApp.elements)[0].edit.emit("click");
assert.equal(getEditor(unknownEditApp.elements).manufacturer.value, "");
assert.equal(getEditor(unknownEditApp.elements).modelName.value, "旧シューズ");
getEditor(unknownEditApp.elements).distance.value = "800";
await getEditor(unknownEditApp.elements).form.emit("submit");
const savedUnknown = JSON.parse(unknownEditApp.storage.get("shoeLifespanRecordsV2"))[0];
assert.equal(savedUnknown.shoeName, "旧シューズ");
assert.equal(savedUnknown.distance, 800);
assert.equal(savedUnknown.shareStatus, "private");
assert.equal(unknownEditApp.sent.length, 0);

await recordItems(edit)[0].edit.emit("click");
getEditor(edit).distance.value = "3";
await getEditor(edit).form.emit("submit");
assert.ok(getEditor(edit));
assert.equal(JSON.parse(editApp.storage.get("shoeLifespanRecordsV2"))[0].distance, 900);
assert.equal(editApp.sent.length, 2);
await recordItems(edit)[0].remove.emit("click");
assert.equal(getEditor(edit), null);
assert.equal(edit["submit-record"].textContent, "記録を追加");
console.log("PASS: edit/save/cancel, stable record IDs, model changes, label-only edits without network, pending edits and retry after reload, legacy records, private-record privacy, validation and deleting an edited record");

// Editing stays in the individual record; a separate registration draft is untouched.
const inlineApp = await startApp([editableRecord], true);
const inline = inlineApp.elements;
inline.manufacturer.value = "__custom__";
await inline.manufacturer.emit("change");
inline["custom-manufacturer"].value = "My New Brand";
await inline["custom-manufacturer"].emit("input");
inline["shoe-name"].value = "__custom__";
await inline["shoe-name"].emit("change");
inline["custom-shoe-name"].value = "Future Runner";
inline.distance.value = "123";
inline["pair-label"].value = "登録途中";
inline.lifecycle.value = "active";
await inline.lifecycle.emit("change");
inline["form-status"].textContent = "新規登録フォームのメッセージ";
const registrationSnapshot = () => ["manufacturer", "custom-manufacturer", "shoe-name", "custom-shoe-name", "distance", "pair-label", "lifecycle"]
  .map((id) => inline[id].value);
const registrationDraft = registrationSnapshot();
await recordItems(inline)[0].edit.emit("click");
assert.deepEqual(registrationSnapshot(), registrationDraft);
assert.equal(recordItems(inline)[0].entry.open, true);
assert.equal(recordItems(inline)[0].card.children.includes(getEditor(inline).form), true);
getEditor(inline).distance.value = "3";
await getEditor(inline).form.emit("submit");
assert.ok(getEditor(inline).status.className.includes("is-error"));
assert.ok(getEditor(inline).status.textContent.includes("10〜3000km"));
assert.equal(inline["form-status"].textContent, "新規登録フォームのメッセージ");
assert.deepEqual(registrationSnapshot(), registrationDraft);
assert.equal(JSON.parse(inlineApp.storage.get("shoeLifespanRecordsV2"))[0].distance, 500);
await getEditor(inline).cancel.emit("click");
assert.equal(getEditor(inline), null);
assert.equal(recordItems(inline)[0].edit.focused, true);
assert.deepEqual(registrationSnapshot(), registrationDraft);
await recordItems(inline)[0].edit.emit("click");
assert.equal(getEditor(inline).distance.value, "500");
getEditor(inline).distance.value = "640";
await getEditor(inline).form.emit("submit");
assert.equal(getEditor(inline), null);
assert.equal(recordItems(inline)[0].distance.textContent, "640.0");
assert.deepEqual(registrationSnapshot(), registrationDraft);
assert.equal(inline["form-status"].textContent, "新規登録フォームのメッセージ");
assert.ok(recordItems(inline)[0].card.children.some((child) => child.textContent === "記録と匿名統計を更新しました。"));
assert.ok(recordItems(editFailedApp.elements)[0].card.children.some((child) => child.className === "shoe-tool__record-feedback is-error" && child.textContent.includes("ブラウザ内の記録は保存されています")));
assert.equal(inline["submit-record"].textContent, "記録を追加");

let releaseInlineStats;
const inlineStatsGate = new Promise((resolve) => { releaseInlineStats = resolve; });
const delayedInlineApp = await startApp([{ ...editableRecord, lifecycle: "active" }], true, [], { lifecycle: "active", statsGate: inlineStatsGate });
await recordItems(delayedInlineApp.elements)[0].edit.emit("click");
getEditor(delayedInlineApp.elements).distance.value = "321";
await getEditor(delayedInlineApp.elements).distance.emit("input");
getEditor(delayedInlineApp.elements).pairLabel.value = "未保存の識別名";
await getEditor(delayedInlineApp.elements).pairLabel.emit("input");
releaseInlineStats();
await new Promise((resolve) => setImmediate(resolve));
assert.equal(getEditor(delayedInlineApp.elements).distance.value, "321");
assert.equal(getEditor(delayedInlineApp.elements).pairLabel.value, "未保存の識別名");
assert.equal(recordItems(delayedInlineApp.elements)[0].entry.open, true);
await getEditor(delayedInlineApp.elements).cancel.emit("click");
assert.equal(recordItems(delayedInlineApp.elements)[0].distance.textContent, "500.0");
assert.equal(delayedInlineApp.sent.length, 0);
console.log("PASS: editing within the record card, isolated registration drafts, inline validation/success/failure, cancel focus, and unsaved edits retained while statistics load");

const mobileRecords = [
  { ...editableRecord, id: "41a15e30-3a5e-4d62-846f-cf462bca927d", distance: 600, pairLabel: "青" },
  { ...editableRecord, id: "af9d8886-b2f5-4141-b884-0e1e6198aa4e", distance: 800, pairLabel: "白" },
  { ...editableRecord, id: "98e625e4-64dc-4c34-bc9b-4709d9388b30", shoeName: "adidas ADIZERO TAKUMI SEN 11", distance: 800 }
];
const accordionApp = await startApp(mobileRecords, true, rankedStats, { mobile: true });
const accordion = accordionApp.elements;
assert.equal(accordion["personal-records-count"].textContent, "3件");
assert.equal(personalSummaries(accordion).length, 1);
assert.equal(accordion["records-body"].children.length, 2);
assert.equal(recordItems(accordion).length, 3);
assert.equal(accordion["records-body"].children[0].children[1].children.length, 2);
for (const id of ["records-body", "community-stats-body"]) {
  for (const entry of accordion[id].children) {
    assert.equal(entry.tagName, "DETAILS");
    assert.equal(entry.open, false);
    const summary = entry.children[0];
    assert.equal(summary.tagName, "SUMMARY");
    assert.equal(summary.children.length, id === "community-stats-body" ? 3 : 2);
    assert.ok(summary.children.every((node) => node.tagName === "SPAN"));
    assert.equal(entry.children[1].children[0].tagName, "ARTICLE");
  }
}
assert.equal(recordItems(accordion)[0].manufacturer.textContent, "NIKE");
assert.equal(recordItems(accordion)[0].model.textContent, "Pegasus 41");
assert.equal(recordItems(accordion)[0].distance.textContent, "600.0");
assert.equal(recordItems(accordion)[0].pairLabel.value, "青");
assert.equal(recordItems(accordion)[1].pairLabel.value, "白");
const nike = personalSummaries(accordion).find((item) => item.model.textContent === "Pegasus 41");
assert.equal(nike.title.textContent, "使い終えた2足の集計");
assert.equal(nike.values[0].textContent, "700.0 km");
assert.equal(nike.values[1].textContent, "700.0 km");
const publicPegasus = statItems(accordion, "community-stats-body").find((item) => item.model.textContent === "Pegasus 41");
assert.equal(publicPegasus.values[1].textContent, "30件");
assert.equal(publicPegasus.values[4].textContent, "400.0 km〜800.0 km");
assert.deepEqual(publicPegasus.card.children[1].children.map((row) => row.children[0].textContent),
  ["メーカー", "件数", "平均", "中央値", "観測範囲"]);
assert.ok(accordionApp.requests.filter((url) => url.includes("shoe_lifespan_stats"))
  .every((url) => !url.includes("trimmed_average_km")));
assert.ok(!html.includes("補正平均"));

const firstEntry = recordItems(accordion)[0].entry;
firstEntry.open = true;
await firstEntry.emit("toggle");
recordItems(accordion)[0].pairLabel.value = "青・練習用";
await recordItems(accordion)[0].pairLabel.emit("input");
await recordItems(accordion)[0].edit.emit("click");
assert.equal(getEditor(accordion).pairLabel.value, "青・練習用");
assert.equal(recordItems(accordion)[0].entry.open, true);
await getEditor(accordion).cancel.emit("click");
assert.equal(recordItems(accordion)[0].entry.open, true);
await recordItems(accordion)[0].edit.emit("click");
getEditor(accordion).distance.value = "750";
await getEditor(accordion).form.emit("submit");
assert.equal(accordionApp.sent[0].action, "save");
assert.equal(accordionApp.sent[0].requestId, mobileRecords[0].id);
assert.equal(recordItems(accordion)[0].distance.textContent, "750.0");
assert.equal(recordItems(accordion)[0].entry.open, true);
await recordItems(accordion)[1].remove.emit("click");
assert.equal(personalSummaries(accordion).length, 0);
assert.equal(recordItems(accordion).length, 2);
assert.equal(accordion["personal-records-count"].textContent, "2件");
assert.equal(accordion["records-body"].children.length, 2);

const currentPublicPegasus = statItems(accordion, "community-stats-body").find((item) => item.model.textContent === "Pegasus 41");
currentPublicPegasus.entry.open = true;
await currentPublicPegasus.entry.emit("toggle");
await accordion["community-tab-search"].emit("click");
accordion["community-search"].value = "NIKE";
await accordion["community-search"].emit("input");
let foundPublic = statItems(accordion, "community-stats-body").find((item) => item.model.textContent === "Pegasus 41");
assert.equal(foundPublic.entry.open, true);
foundPublic.entry.open = false;
await foundPublic.entry.emit("toggle");
accordion["community-search"].value = "HOKA";
await accordion["community-search"].emit("input");
accordion["community-search"].value = "NIKE";
await accordion["community-search"].emit("input");
foundPublic = statItems(accordion, "community-stats-body").find((item) => item.model.textContent === "Pegasus 41");
assert.equal(foundPublic.entry.open, false);

const retryCards = await startApp([{ ...editableRecord, shareStatus: "failed" }], true);
await recordItems(retryCards.elements)[0].status.children[0].emit("click");
assert.equal(retryCards.sent[0].requestId, editableRecord.id);
assert.equal(recordItems(retryCards.elements)[0].status.textContent, "提供済み");
const emptyCards = await startApp([], false);
assert.equal(emptyCards.elements["records-body"].children[0].textContent, "使い終えた記録はまだありません。");
assert.equal(personalSummaries(emptyCards.elements).length, 0);
assert.ok(!html.includes("<table"));
console.log("PASS: accordion lists and ranking, grouped pairs, record/statistic cards, preserved open state, search, editing, deletion, retry and empty states");

const referenceStat = { shoe_name: "NIKE Pegasus 41", sample_count: 3, average_km: 1000,
  median_km: 1000, minimum_km: 800, maximum_km: 1200 };
const currentApp = await startApp([], true, [referenceStat], { lifecycle: "active" });
const current = currentApp.elements;
assert.match(html, /<select id="lifecycle"[^>]*>\s*<option value="active">使用中<\/option>/);
assert.equal(current.lifecycle.value, "active");
assert.equal(current.distance.min, "0");
current.manufacturer.value = "NIKE";
await current.manufacturer.emit("change");
current["shoe-name"].value = "Pegasus 41";
current.distance.value = "0";
current["pair-label"].value = "青";
await current["record-form"].emit("submit");
let currentSaved = JSON.parse(currentApp.storage.get("shoeLifespanRecordsV2"));
const activeId = currentSaved[0].id;
assert.equal(currentSaved[0].lifecycle, "active");
assert.equal(currentSaved[0].shareStatus, "private");
assert.equal(currentSaved[0].distance, 0);
assert.equal(currentApp.sent.length, 0);
assert.equal(currentApp.storage.has("shoeLifespanClientIdV1"), false);
assert.equal(recordItems(current)[0].status.textContent, "使用中");
assert.equal(recordItems(current)[0].meter.children[0].getAttribute("role"), "meter");
assert.equal(recordItems(current)[0].meter.children[0].children[0].style.width, "0%");
assert.equal(personalSummaries(current).length, 0);

await recordItems(current)[0].edit.emit("click");
getEditor(current).distance.value = "500";
await getEditor(current).form.emit("submit");
assert.equal(currentApp.sent.length, 0);
let gauge = recordItems(current)[0].meter;
assert.equal(gauge.children[0].children[0].style.width, "50%");
assert.equal(gauge.children[0].getAttribute("aria-valuenow"), "50");
assert.equal(gauge.children[1].children[0].textContent, "平均の50%");
assert.ok(gauge.children[1].children[1].textContent.includes("1000.0 km（3件）"));
assert.equal(gauge.children[2].textContent, "平均まであと500.0 km");
assert.equal(JSON.parse(currentApp.storage.get("shoeLifespanRecordsV2"))[0].id, activeId);

current.manufacturer.value = "NIKE";
await current.manufacturer.emit("change");
current["shoe-name"].value = "Pegasus 41";
current.distance.value = "1250";
current["pair-label"].value = "白";
await current["record-form"].emit("submit");
assert.equal(recordItems(current).length, 2);
assert.equal(current["records-body"].children.length, 1);
gauge = recordItems(current)[0].meter;
assert.equal(gauge.children[0].children[0].style.width, "100%");
assert.equal(gauge.children[1].children[0].textContent, "平均の125%");
assert.ok(gauge.children[0].getAttribute("aria-valuetext").includes("125%"));
assert.equal(gauge.children[2].textContent, "平均を250.0 km上回っています");
assert.equal(currentApp.sent.length, 0);
assert.equal(personalSummaries(current).length, 0);

await recordItems(current)[1].edit.emit("click");
getEditor(current).lifecycle.value = "retired";
await getEditor(current).lifecycle.emit("change");
assert.equal(getEditor(current).distance.min, "10");
getEditor(current).distance.value = "800";
await getEditor(current).form.emit("submit");
assert.equal(currentApp.sent.length, 1);
assert.equal(currentApp.sent[0].requestId, activeId);
assert.equal(currentApp.sent[0].distanceKm, 800);
assert.equal(currentApp.sent[0].action, undefined);
assert.equal(recordItems(current).length, 1);
assert.equal(recordItems(current)[0].meter.children[0].children[0].style.width, "80%");
assert.ok(recordItems(current)[0].meter.className.includes("is-near"));
assert.equal(recordItems(current)[0].pairLabel.value, "青");
assert.equal(personalSummaries(current).length, 0);
await recordItems(current)[0].edit.emit("click");
assert.equal(getEditor(current).lifecycle.disabled, true);
getEditor(current).distance.value = "900";
await getEditor(current).form.emit("submit");
assert.equal(currentApp.sent[1].action, "save");
assert.equal(currentApp.sent[1].requestId, activeId);
await current["record-tab-active"].emit("click");
assert.equal(recordItems(current).length, 1);
assert.equal(recordItems(current)[0].pairLabel.value, "白");
currentSaved = JSON.parse(currentApp.storage.get("shoeLifespanRecordsV2"));
const reopenedActive = await startApp(currentSaved, true, [referenceStat], { lifecycle: "active" });
assert.equal(recordItems(reopenedActive.elements).length, 1);
assert.equal(reopenedActive.sent.length, 0);
assert.equal(recordItems(reopenedActive.elements)[0].meter.children[1].children[0].textContent, "平均の125%");

const activeFixture = { ...editableRecord, lifecycle: "active", shareStatus: "private", distance: 500 };
const missingMean = await startApp([activeFixture], true, [{ ...referenceStat, average_km: 0 }], { lifecycle: "active" });
gauge = recordItems(missingMean.elements)[0].meter;
assert.equal(gauge.children[0].getAttribute("role"), null);
assert.equal(gauge.children[1].textContent, "平均寿命のデータがまだありません。");
const versionMismatch = await startApp([{ ...activeFixture, shoeName: "NIKE Vaporfly 3" }], true,
  [{ ...referenceStat, shoe_name: "NIKE Vaporfly 4" }], { lifecycle: "active" });
assert.equal(recordItems(versionMismatch.elements)[0].meter.children[0].getAttribute("role"), null);
const japaneseMean = await startApp([{ ...activeFixture, shoeName: "NIKE ペガサス４１" }], true,
  [referenceStat], { lifecycle: "active" });
assert.equal(recordItems(japaneseMean.elements)[0].meter.children[1].children[0].textContent, "平均の50%");

let finishStatistics;
const delayedStatistics = new Promise((resolve) => { finishStatistics = resolve; });
const loadingMean = await startApp([activeFixture], true, [referenceStat], { lifecycle: "active", statsGate: delayedStatistics });
assert.equal(recordItems(loadingMean.elements)[0].meter.children[1].textContent, "平均寿命を読み込んでいます…");
recordItems(loadingMean.elements)[0].entry.open = true;
await recordItems(loadingMean.elements)[0].entry.emit("toggle");
finishStatistics();
await new Promise((resolve) => setImmediate(resolve));
assert.equal(recordItems(loadingMean.elements)[0].meter.children[1].children[0].textContent, "平均の50%");
assert.equal(recordItems(loadingMean.elements)[0].entry.open, true);
const unavailableMean = await startApp([activeFixture], true, [], { lifecycle: "active", statsFailure: true });
assert.ok(recordItems(unavailableMean.elements)[0].meter.children[1].textContent.includes("取得できませんでした"));

const oldHistory = await startApp([legacy], true, [], { lifecycle: "active" });
assert.equal(recordItems(oldHistory.elements).length, 0);
assert.equal(personalSummaries(oldHistory.elements).length, 0);
await oldHistory.elements["record-tab-retired"].emit("click");
assert.equal(recordItems(oldHistory.elements)[0].model.textContent, "Pegasus 41");
assert.equal(oldHistory.sent.length, 0);
const invalidCurrent = await startApp([], true, [], { lifecycle: "active" });
invalidCurrent.elements.manufacturer.value = "NIKE";
await invalidCurrent.elements.manufacturer.emit("change");
invalidCurrent.elements["shoe-name"].value = "Pegasus 41";
for (const value of ["", "-1"]) {
  invalidCurrent.elements.distance.value = value;
  await invalidCurrent.elements["record-form"].emit("submit");
  assert.equal(recordItems(invalidCurrent.elements).length, 0);
}
invalidCurrent.elements.lifecycle.value = "retired";
await invalidCurrent.elements.lifecycle.emit("change");
invalidCurrent.elements.distance.value = "0";
await invalidCurrent.elements["record-form"].emit("submit");
assert.equal(invalidCurrent.sent.length, 0);
assert.equal(recordItems(invalidCurrent.elements).length, 0);
console.log("PASS: active shoes remain local, mean lifespan meter at zero/below/above average, per-pair tracking, retirement and idempotent edits, history migration, alias matching, generation isolation, loading/error states and distance validation");

const exactlyMean = await startApp([{ ...activeFixture, distance: 1000 }], true, [referenceStat], { lifecycle: "active" });
assert.equal(recordItems(exactlyMean.elements)[0].meter.children[1].children[0].textContent, "平均の100%");
assert.equal(recordItems(exactlyMean.elements)[0].meter.children[2].textContent, "平均と同じ距離です。");
assert.ok(recordItems(exactlyMean.elements)[0].meter.className.includes("is-over"));

// Both lifecycle tabs use the community average, with the same color boundaries.
for (const lifecycle of ["active", "retired"]) {
  for (const [distance, expectedBand, expectedWidth, expectedPercent] of [
    [10, "green", "1%", 1], [799, "green", "79.9%", 79.9], [800, "is-near", "80%", 80],
    [999, "is-near", "99.9%", 99.9], [1000, "is-over", "100%", 100], [1250, "is-over", "100%", 125]
  ]) {
    const colorApp = await startApp([{ ...activeFixture, lifecycle, distance }], true, [referenceStat], { lifecycle });
    const meter = recordItems(colorApp.elements)[0].meter;
    assert.equal(meter.children[0].children[0].style.width, expectedWidth);
    assert.equal(meter.children[1].children[0].textContent, `平均の${expectedPercent}%`);
    if (expectedBand === "green") assert.ok(!/is-near|is-over/.test(meter.className));
    else assert.ok(meter.className.includes(expectedBand));
    assert.ok(meter.children[1].children[1].textContent.includes("1000.0 km（3件）"));
    assert.equal(colorApp.sent.length, 0);
  }
}
const retiredWithoutMean = await startApp([{ ...activeFixture, lifecycle: "retired" }], true, []);
assert.equal(recordItems(retiredWithoutMean.elements)[0].meter.children[0].children[0].style.width, "0%");
assert.equal(recordItems(retiredWithoutMean.elements)[0].meter.children[1].textContent, "平均寿命のデータがまだありません。");
console.log("PASS: green/amber/red lifespan bands at 80% and 100%, completed-shoe bars, clamped overflow, missing reference, and no writes while rendering");
const outsideTopFive = await startApp([activeFixture], true,
  [...rankedStats.filter((stat) => stat.shoe_name !== referenceStat.shoe_name).map((stat) => ({ ...stat, average_km: 1200 })), { ...referenceStat, sample_count: 1 }],
  { lifecycle: "active" });
assert.ok(!statItems(outsideTopFive.elements, "community-stats-body").some((stat) => stat.model.textContent === "Pegasus 41"));
assert.equal(recordItems(outsideTopFive.elements)[0].meter.children[1].children[0].textContent, "平均の50%");
const failedRetirement = await startApp([activeFixture], true, [referenceStat], { lifecycle: "active", submitFailure: true });
await recordItems(failedRetirement.elements)[0].edit.emit("click");
getEditor(failedRetirement.elements).lifecycle.value = "retired";
await getEditor(failedRetirement.elements).lifecycle.emit("change");
getEditor(failedRetirement.elements).distance.value = "700";
await getEditor(failedRetirement.elements).form.emit("submit");
const pendingRetirement = JSON.parse(failedRetirement.storage.get("shoeLifespanRecordsV2"));
assert.equal(pendingRetirement[0].lifecycle, "retired");
assert.equal(pendingRetirement[0].shareStatus, "failed");
const resumeRetirement = await startApp(pendingRetirement, true);
await recordItems(resumeRetirement.elements)[0].status.children[0].emit("click");
assert.equal(resumeRetirement.sent[0].requestId, activeFixture.id);
assert.equal(resumeRetirement.sent[0].action, undefined);
assert.equal(JSON.parse(resumeRetirement.storage.get("shoeLifespanRecordsV2")).length, 1);
console.log("PASS: exact mean, lifespan lookup beyond the visible top five and retry of a failed retirement after reload");

const summaryRecords = [
  { ...activeFixture, id: "10000000-0000-4000-8000-000000000001", manufacturer: "NIKE", modelName: "Pegasus 41", distance: 2500 },
  ...[400, 500, 1200].map((distance, index) => ({ ...legacy, id: `20000000-0000-4000-8000-00000000000${index + 1}`,
    manufacturer: "NIKE", modelName: "Pegasus 41", lifecycle: "retired", distance })),
  { ...legacy, id: "30000000-0000-4000-8000-000000000001", manufacturer: "NIKE", modelName: "Pegasus 40", shoeName: "NIKE Pegasus 40", distance: 2000 },
  { ...legacy, id: "40000000-0000-4000-8000-000000000001", manufacturer: "adidas", modelName: "Pegasus 41", shoeName: "adidas Pegasus 41", distance: 1500 }
];
const summaryApp = await startApp(summaryRecords, true, [referenceStat], { lifecycle: "active" });
const summaryView = summaryApp.elements;
assert.equal(recordItems(summaryView).length, 1);
assert.equal(personalSummaries(summaryView).length, 1);
assert.equal(personalSummaries(summaryView)[0].title.textContent, "使い終えた3足の集計");
assert.deepEqual(personalSummaries(summaryView)[0].values.map((node) => node.textContent), ["700.0 km", "500.0 km"]);
assert.equal(personalSummaries(summaryView)[0].entry.open, false);
assert.equal(summaryApp.sent.length, 0);
await summaryView["record-tab-retired"].emit("click");
assert.equal(recordItems(summaryView).length, 5);
assert.equal(summaryView["personal-records-count"].textContent, "5件");
assert.equal(personalSummaries(summaryView).length, 1);
assert.deepEqual(personalSummaries(summaryView)[0].values.map((node) => node.textContent), ["700.0 km", "500.0 km"]);
await recordItems(summaryView)[0].edit.emit("click");
getEditor(summaryView).distance.value = "700";
await getEditor(summaryView).form.emit("submit");
assert.deepEqual(personalSummaries(summaryView)[0].values.map((node) => node.textContent), ["800.0 km", "700.0 km"]);
await recordItems(summaryView)[0].edit.emit("click");
getEditor(summaryView).modelName.value = "Pegasus 42";
await getEditor(summaryView).form.emit("submit");
assert.equal(personalSummaries(summaryView)[0].title.textContent, "使い終えた2足の集計");
assert.deepEqual(personalSummaries(summaryView)[0].values.map((node) => node.textContent), ["850.0 km", "850.0 km"]);
await recordItems(summaryView).find((item) => item.model.textContent === "Pegasus 41" && item.distance.textContent === "500.0").remove.emit("click");
assert.equal(personalSummaries(summaryView).length, 0);
assert.equal(summaryApp.sent.length, 0);
const summaryReload = await startApp(JSON.parse(summaryApp.storage.get("shoeLifespanRecordsV2")), true, [referenceStat], { lifecycle: "active" });
assert.equal(personalSummaries(summaryReload.elements).length, 0);
await recordItems(summaryReload.elements)[0].edit.emit("click");
getEditor(summaryReload.elements).lifecycle.value = "retired";
getEditor(summaryReload.elements).distance.value = "800";
await getEditor(summaryReload.elements).form.emit("submit");
assert.equal(personalSummaries(summaryReload.elements).length, 1);
assert.equal(personalSummaries(summaryReload.elements)[0].title.textContent, "使い終えた2足の集計");
assert.deepEqual(personalSummaries(summaryReload.elements)[0].values.map((node) => node.textContent), ["1000.0 km", "1000.0 km"]);
assert.equal(summaryReload.sent.length, 1);
assert.equal(summaryReload.sent[0].requestId, summaryRecords[0].id);
while (recordItems(summaryReload.elements).length) await recordItems(summaryReload.elements)[0].remove.emit("click");
assert.equal(personalSummaries(summaryReload.elements).length, 0);
assert.deepEqual(JSON.parse(summaryReload.storage.get("shoeLifespanRecordsV2")), []);
console.log("PASS: integrated personal summaries appear from two completed pairs, exclude active shoes/other brands/generations, compute odd/even medians, and update after edits, model changes, deletion, reload, retirement and individual deletion");

const lifespanRanking = [
  { ...referenceStat, shoe_name: "NIKE Vaporfly 3", average_km: 650, sample_count: 99 },
  { ...referenceStat, shoe_name: "ASICS NOVABLAST 5", average_km: 720, sample_count: 20 },
  { ...referenceStat, shoe_name: "NIKE Pegasus 41", average_km: 780, sample_count: 1 },
  { ...referenceStat, shoe_name: "HOKA Rincon 4", average_km: 820, sample_count: 3 }
];
const graphApp = await startApp([legacy], true, lifespanRanking);
const graph = graphApp.elements;
let graphRows = statItems(graph, "community-stats-body");
assert.deepEqual(graphRows.map((row) => row.model.textContent), ["Rincon 4", "Pegasus 41", "NOVABLAST 5", "Vaporfly 3"]);
assert.equal(graph["community-ranking-scale"].hidden, false);
assert.equal(graph["community-ranking-maximum"].textContent, "820.0 km");
assert.ok(graph["community-status"].textContent.includes("平均寿命が長い上位4種類"));
const graphAverages = [820, 780, 720, 650];
graphRows.forEach((row, index) => {
  const chart = row.entry.children[0].children[2];
  assert.equal(chart.children[0].textContent, `${index + 1}位`);
  assert.equal(chart.children[1].getAttribute("aria-hidden"), "true");
  assert.ok(Math.abs(parseFloat(chart.children[1].children[0].style.width) - graphAverages[index] / 820 * 100) < 0.000001);
  assert.equal(chart.children[2].children[0].textContent, `${graphAverages[index].toFixed(1)} km`);
  assert.equal(row.entry.open, false);
});
assert.equal(graphRows[3].entry.children[0].children[2].children[2].children[1].textContent, "99件");
graphRows[0].entry.open = true;
await graphRows[0].entry.emit("toggle");
await graph["community-tab-search"].emit("click");
assert.equal(graph["community-ranking-scale"].hidden, true);
graph["community-search"].value = "HOKA";
await graph["community-search"].emit("input");
assert.equal(statItems(graph, "community-stats-body")[0].entry.children[0].children.length, 2);
assert.equal(statItems(graph, "community-stats-body")[0].entry.open, true);
await graph["community-tab-top"].emit("click");
assert.equal(statItems(graph, "community-stats-body")[0].entry.open, true);
assert.equal(graph["community-ranking-scale"].hidden, false);
const rankingTies = await startApp([], true, [
  { ...referenceStat, shoe_name: "NIKE Pegasus 41", average_km: 780, sample_count: 1 },
  { ...referenceStat, shoe_name: "ASICS NOVABLAST 5", average_km: 780, sample_count: 3 },
  { ...referenceStat, shoe_name: "Bad Zero", average_km: 0 },
  { ...referenceStat, shoe_name: "Bad Missing", average_km: null },
  { ...referenceStat, shoe_name: "Bad Number", average_km: "invalid" }
]);
assert.deepEqual(statItems(rankingTies.elements, "community-stats-body").map((row) => row.model.textContent), ["NOVABLAST 5", "Pegasus 41"]);
assert.equal(rankingTies.elements["community-ranking-maximum"].textContent, "780.0 km");
console.log("PASS: lifespan-ranked bars, common zero baseline and proportional lengths, visible distances/counts, ranking/search disclosure state, ties and invalid data");

const makerSearchApp = await startApp([legacy], true, rankedStats);
const makerSearch = makerSearchApp.elements;
await makerSearch["community-tab-search"].emit("click");
const makerButton = (label) => makerSearch["community-manufacturers"].children.find((button) => button.textContent === label);
assert.ok(makerButton("NIKE"));
assert.ok(makerButton("ASICS"));
assert.equal(makerButton("PUMA"), undefined);
makerSearch["community-search"].value = "前の検索語";
await makerSearch["community-search"].emit("input");
const nikeMakerButton = makerButton("NIKE");
await nikeMakerButton.emit("click");
assert.equal(makerSearch["community-search"].value, "");
assert.equal(nikeMakerButton.getAttribute("aria-pressed"), "true");
assert.deepEqual(statItems(makerSearch, "community-stats-body").map((row) => row.model.textContent), ["Pegasus 41", "Vomero 18"]);
assert.equal(makerSearch["community-status"].textContent, "2種類の候補が見つかりました。");
statItems(makerSearch, "community-stats-body").forEach((row) => {
  assert.equal(row.entry.children[0].children.length, 2);
  assert.equal(row.entry.open, false);
});
makerSearch["community-search"].value = "ボメロ";
await makerSearch["community-search"].emit("input");
assert.equal(makerButton("NIKE"), nikeMakerButton);
assert.deepEqual(statItems(makerSearch, "community-stats-body").map((row) => row.model.textContent), ["Vomero 18"]);
makerSearch.manufacturer.value = "NIKE";
await makerSearch.manufacturer.emit("change");
makerSearch["shoe-name"].value = "Pegasus 41";
makerSearch.distance.value = "450";
await makerButton("ASICS").emit("click");
assert.equal(makerSearch["community-search"].value, "");
assert.equal(makerButton("NIKE").getAttribute("aria-pressed"), "false");
assert.equal(makerButton("ASICS").getAttribute("aria-pressed"), "true");
assert.deepEqual(statItems(makerSearch, "community-stats-body").map((row) => row.model.textContent), ["NOVABLAST 5"]);
assert.equal(makerSearch.manufacturer.value, "NIKE");
assert.equal(makerSearch["shoe-name"].value, "Pegasus 41");
assert.equal(makerSearch.distance.value, "450");
await makerSearch["community-tab-top"].emit("click");
assert.equal(statItems(makerSearch, "community-stats-body").length, 5);
await makerSearch["community-tab-search"].emit("click");
assert.equal(makerButton("ASICS").getAttribute("aria-pressed"), "true");
assert.deepEqual(statItems(makerSearch, "community-stats-body").map((row) => row.model.textContent), ["NOVABLAST 5"]);
await makerButton("すべて").emit("click");
assert.equal(statItems(makerSearch, "community-stats-body").length, 7);
makerSearch["community-search"].value = "ニューバランス";
await makerSearch["community-search"].emit("input");
assert.deepEqual(statItems(makerSearch, "community-stats-body").map((row) => row.model.textContent), ["FuelCell Rebel v5"]);

const newMakerApp = await startApp([legacy], true, [
  { ...referenceStat, shoe_name: "Shared Brand Handmade Runner" },
  { ...referenceStat, shoe_name: "メーカー不明のシューズ" }
], { catalog: [{ manufacturer: "Shared Brand", model_name: "Handmade Runner", shoe_name: "Shared Brand Handmade Runner" }] });
await newMakerApp.elements["community-tab-search"].emit("click");
const newMakerButton = newMakerApp.elements["community-manufacturers"].children.find((button) => button.textContent === "Shared Brand");
assert.ok(newMakerButton);
await newMakerButton.emit("click");
assert.equal(statItems(newMakerApp.elements, "community-stats-body")[0].model.textContent, "Handmade Runner");
assert.equal(statItems(newMakerApp.elements, "community-stats-body")[0].manufacturer.textContent, "Shared Brand");
const unknownMakerButton = newMakerApp.elements["community-manufacturers"].children.find((button) => button.textContent === "メーカー未設定");
await unknownMakerButton.emit("click");
assert.equal(statItems(newMakerApp.elements, "community-stats-body").length, 1);
assert.equal(statItems(newMakerApp.elements, "community-stats-body")[0].model.textContent, "メーカー不明のシューズ");
assert.equal(statsErrorApp.elements["community-manufacturers"].children[0].disabled, true);
console.log("PASS: manufacturer tabs, dependent shoe candidate disclosures, keyword narrowing, clear-on-maker-change, selection retention, new makers from shared catalog, unknown makers and error state");

// Exercise the app's cloud/guest boundary independently of the account dialog.
const cloudRows=new Map(),cloudAttempts=[];let cloudFailure=false,cloudListFailure=false;
const cloudApi={signedIn:false,hasSavedSession:false,account:{contributorId:webcrypto.randomUUID()},
  async listRecords(){if(cloudListFailure)throw new Error("読み込み失敗");return structuredClone([...cloudRows.values()]);},
  async saveRecord(record){
    cloudAttempts.push(structuredClone(record));
    if(cloudFailure)throw new Error("クラウド保存失敗");
    const old=cloudRows.get(record.id);
    if((old?.cloudVersion||0)!==(record.cloudVersion||0))throw new Error("競合しています");
    const row={...record,cloudVersion:(old?.cloudVersion||0)+1};cloudRows.set(row.id,row);return structuredClone(row);
  },
  async deleteRecord(record){if(cloudFailure)throw new Error("削除失敗");cloudRows.delete(record.id);},
};
const guestCloud={...legacy,id:webcrypto.randomUUID(),manufacturer:"NIKE",modelName:"Pegasus 41",lifecycle:"active",distance:100,createdAt:new Date().toISOString()};
const cloudApp=await startApp([guestCloud],true,[],{lifecycle:"active",accountApi:cloudApi});
const ce=cloudApp.elements,originalGuest=cloudApp.storage.get("shoeLifespanRecordsV2");
assert.equal(recordItems(ce).length,1);
cloudApi.signedIn=true;await cloudApp.accountActions.onSignIn();
assert.equal(recordItems(ce).length,0);assert.equal(cloudRows.size,0);assert.equal(cloudApp.sent.length,0);
await cloudApp.accountActions.onImport();assert.equal(cloudRows.size,1);assert.equal(recordItems(ce).length,1);
await cloudApp.accountActions.onImport();assert.equal(cloudRows.size,1);assert.equal(cloudApp.sent.length,0);
assert.equal(cloudApp.storage.get("shoeLifespanRecordsV2"),originalGuest);
await recordItems(ce)[0].edit.emit("click");getEditor(ce).distance.value="250";
cloudFailure=true;await getEditor(ce).form.emit("submit");
assert.equal(cloudRows.get(guestCloud.id).distance,100);assert.equal(getEditor(ce).distance.value,"250");
assert.ok(getEditor(ce).status.textContent.includes("クラウド保存失敗"));
cloudFailure=false;await getEditor(ce).form.emit("submit");
assert.equal(cloudRows.get(guestCloud.id).distance,250);assert.equal(getEditor(ce),null);
assert.equal(cloudApp.storage.get("shoeLifespanRecordsV2"),originalGuest);
// Autosaving an identification label also commits only after a cloud success.
let cloudItem=recordItems(ce)[0];cloudItem.pairLabel.value="クラウドの青";await cloudItem.pairLabel.emit("input");
cloudFailure=true;await cloudItem.pairLabel.emit("change");assert.equal(cloudRows.get(guestCloud.id).pairLabel,"");
await recordItems(ce)[0].edit.emit("click");assert.equal(getEditor(ce).pairLabel.value,"クラウドの青");
cloudFailure=false;await getEditor(ce).form.emit("submit");assert.equal(cloudRows.get(guestCloud.id).pairLabel,"クラウドの青");
cloudApi.signedIn=false;cloudApp.accountActions.onSignOut();assert.equal(recordItems(ce)[0].distance.textContent,"100.0");
cloudApi.signedIn=true;cloudListFailure=true;await assert.rejects(cloudApp.accountActions.onSignIn(),/読み込み失敗/);
assert.equal(recordItems(ce).length,0);assert.equal(ce["submit-record"].disabled,true);
cloudListFailure=false;await cloudApp.accountActions.onSignIn();assert.equal(recordItems(ce)[0].distance.textContent,"250.0");
cloudFailure=true;await recordItems(ce)[0].remove.emit("click");assert.equal(recordItems(ce).length,1);assert.equal(cloudRows.size,1);
cloudFailure=false;await recordItems(ce)[0].remove.emit("click");assert.equal(recordItems(ce).length,0);assert.equal(cloudRows.size,0);
assert.equal(cloudApp.storage.get("shoeLifespanRecordsV2"),originalGuest);
ce.manufacturer.value="NIKE";await ce.manufacturer.emit("change");ce["shoe-name"].value="Pegasus 41";ce.distance.value="300";
await ce["open-registration"].emit("click");
cloudFailure=true;await ce["record-form"].emit("submit");const retriedNewId=cloudAttempts.at(-1).id;
assert.equal(ce["registration-dialog"].open,true);
assert.equal(ce.distance.value,"300");assert.equal(recordItems(ce).length,0);
cloudFailure=false;await ce["record-form"].emit("submit");assert.equal(cloudAttempts.at(-1).id,retriedNewId);
assert.equal(ce["registration-dialog"].open,false);
assert.equal(cloudRows.get(retriedNewId).distance,300);assert.equal(cloudApp.sent.length,0);
await recordItems(ce)[0].edit.emit("click");getEditor(ce).lifecycle.value="retired";getEditor(ce).distance.value="850";
await getEditor(ce).form.emit("submit");assert.equal(cloudApp.sent.length,1);
assert.equal(cloudApp.sent[0].clientId,cloudApi.account.contributorId);
assert.equal(cloudRows.get(retriedNewId).shareStatus,"shared");
assert.equal(cloudApp.storage.get("shoeLifespanRecordsV2"),originalGuest);
console.log("PASS: cloud/guest separation, explicit idempotent imports without public submissions, cloud-first edits/labels/deletes, failed-save draft retention, failed-load gating, reload and logout guest restoration");

const featuredBase={...activeFixture,id:"featured-asics",shoeName:"ASICS NOVABLAST 4",manufacturer:"ASICS",modelName:"NOVABLAST 4",distance:662,pairLabel:"青"};
const featuredNike={...activeFixture,id:"featured-nike",shoeName:"NIKE Pegasus 41",manufacturer:"NIKE",modelName:"Pegasus 41",distance:750,pairLabel:"白"};
const featuredStats=[{...referenceStat,shoe_name:"ASICS NOVABLAST 4",average_km:800},{...referenceStat,average_km:1000}];
const featuredApp=await startApp([featuredBase,featuredNike,
  {...featuredBase,id:"featured-retired",lifecycle:"retired",distance:800},
  {...featuredBase,id:"featured-unknown",shoeName:"Other Prototype",manufacturer:"Other",modelName:"Prototype",distance:799.9}],true,featuredStats,{lifecycle:"active"});
const fe=featuredApp.elements;
assert.equal(fe["featured-shoe"].hidden,false);
assert.equal(fe["featured-shoe"].getAttribute("data-record-id"),featuredBase.id);
assert.equal(fe["featured-shoe-name"].textContent,"ASICS NOVABLAST 4");
assert.equal(fe["featured-shoe-pair"].textContent,"青");
assert.equal(fe["featured-shoe-remaining"].textContent,"138");
assert.equal(fe["featured-shoe-percentage"].textContent,"82.7");
assert.equal(fe["featured-shoe-status"].textContent,"交換が近い");
assert.ok(fe["featured-shoe"].className.includes("is-near"));
assert.equal(fe["featured-shoe-progress"].getAttribute("stroke-dasharray"),"82.75 100");
assert.ok(fe["featured-shoe-reference"].textContent.includes("800.0 km"));
await fe["record-tab-retired"].emit("click");
assert.equal(fe["featured-shoe"].getAttribute("data-record-id"),featuredBase.id);
await fe["record-tab-active"].emit("click");
await recordItems(fe).find(item=>item.manufacturer.textContent==="ASICS").edit.emit("click");
getEditor(fe).distance.value="500";await getEditor(fe).form.emit("submit");
assert.equal(fe["featured-shoe"].getAttribute("data-record-id"),featuredNike.id);
assert.equal(fe["featured-shoe-status"].textContent,"余裕あり");
assert.equal(fe["featured-shoe-percentage"].textContent,"75");
await recordItems(fe).find(item=>item.manufacturer.textContent==="NIKE").edit.emit("click");
getEditor(fe).distance.value="1010";await getEditor(fe).form.emit("submit");
assert.equal(fe["featured-shoe-remaining"].textContent,"10");
assert.equal(fe["featured-shoe-distance-label"].textContent,"平均寿命を超過");
assert.equal(fe["featured-shoe-percentage"].textContent,"101");
assert.ok(fe["featured-shoe"].className.includes("is-over"));
assert.equal(fe["featured-shoe-progress"].getAttribute("stroke-dasharray"),"100 100");
assert.equal(fe["featured-shoe-meter"].getAttribute("aria-valuenow"),"100");
await recordItems(fe).find(item=>item.manufacturer.textContent==="NIKE").remove.emit("click");
assert.equal(fe["featured-shoe"].getAttribute("data-record-id"),featuredBase.id);
await recordItems(fe).find(item=>item.manufacturer.textContent==="ASICS").remove.emit("click");
assert.equal(fe["featured-shoe"].hidden,true);
assert.equal(fe["featured-shoe-name"].textContent,"");
assert.equal(featuredApp.sent.length,0);
for(const [distance,percent,status] of [[0,"0","余裕あり"],[640,"80","交換が近い"],[799.9,"99.9","交換が近い"],[800,"100","交換の目安"]]){
  const check=await startApp([{...featuredBase,distance}],true,featuredStats,{lifecycle:"active"});
  assert.equal(check.elements["featured-shoe-percentage"].textContent,percent);
  assert.equal(check.elements["featured-shoe-status"].textContent,status);
}
const multiplePairs=await startApp([featuredBase,{...featuredBase,id:"featured-other-pair",distance:799,pairLabel:"2足目"}],true,featuredStats,{lifecycle:"active"});
assert.equal(multiplePairs.elements["featured-shoe-pair"].textContent,"2足目");
const differentGeneration=await startApp([{...featuredBase,shoeName:"ASICS NOVABLAST 5",modelName:"NOVABLAST 5"}],true,featuredStats,{lifecycle:"active"});
assert.equal(differentGeneration.elements["featured-shoe"].hidden,true);
const noMean=await startApp([featuredBase],true,[],{lifecycle:"active"});
assert.equal(noMean.elements["featured-shoe"].hidden,true);
const failedMean=await startApp([featuredBase],true,featuredStats,{lifecycle:"active",statsFailure:true});
assert.equal(failedMean.elements["featured-shoe"].hidden,true);
const ties=await startApp([{...featuredBase,distance:900},{...featuredNike,distance:900}],true,featuredStats,{lifecycle:"active"});
assert.equal(ties.elements["featured-shoe"].getAttribute("data-record-id"),featuredBase.id);
// Choose by remaining percentage, even when another shoe has fewer km left.
const ratioStats=[{...referenceStat,shoe_name:"ASICS NOVABLAST 4",average_km:400},{...referenceStat,average_km:2000}];
const byPercentage=await startApp([{...featuredBase,distance:300},{...featuredNike,distance:1600}],true,ratioStats,{lifecycle:"active"});
assert.equal(byPercentage.elements["featured-shoe"].getAttribute("data-record-id"),featuredNike.id);
assert.equal(byPercentage.elements["featured-shoe-percentage"].textContent,"80");
assert.equal(byPercentage.elements["featured-shoe-remaining"].textContent,"400");
const overduePercentage=await startApp([{...featuredBase,distance:420},{...featuredNike,distance:2800}],true,ratioStats,{lifecycle:"active"});
assert.equal(overduePercentage.elements["featured-shoe"].getAttribute("data-record-id"),featuredNike.id);
assert.equal(overduePercentage.elements["featured-shoe-percentage"].textContent,"140");
assert.ok(overduePercentage.elements["featured-shoe"].className.includes("is-over"));
const equalPercentage=await startApp([{...featuredNike,distance:1600},{...featuredBase,distance:320}],true,ratioStats,{lifecycle:"active"});
assert.equal(equalPercentage.elements["featured-shoe"].getAttribute("data-record-id"),featuredBase.id);
cloudApi.signedIn=false;cloudRows.clear();
cloudRows.set(featuredNike.id,{...featuredNike,distance:995,cloudVersion:1});
const featuredCloud=await startApp([featuredBase],true,featuredStats,{lifecycle:"active",accountApi:cloudApi});
assert.equal(featuredCloud.elements["featured-shoe"].getAttribute("data-record-id"),featuredBase.id);
cloudApi.signedIn=true;await featuredCloud.accountActions.onSignIn();
assert.equal(featuredCloud.elements["featured-shoe"].getAttribute("data-record-id"),featuredNike.id);
cloudRows.clear();await featuredCloud.accountActions.onSignIn();
assert.equal(featuredCloud.elements["featured-shoe"].hidden,true);
assert.equal(featuredCloud.elements["featured-shoe-name"].textContent,"");
cloudApi.signedIn=false;featuredCloud.accountActions.onSignOut();
assert.equal(featuredCloud.elements["featured-shoe"].getAttribute("data-record-id"),featuredBase.id);
console.log("PASS: featured active pair selected by lowest remaining percentage, same-model pair labels, percentage bands, overdue priority/ring clamping, tab independence, live edits/deletes, missing/error/generation exclusions, deterministic ties and private/guest isolation");

// Search eligibility follows saved completed records, never drafts or active pairs.
const gatedApp = await startApp([], true, rankedStats, { lifecycle: "active" });
const ge = gatedApp.elements;
assert.equal(statItems(ge).length, 5);
assert.equal(ge["community-search-lock"].hidden, true);
await ge["community-tab-search"].emit("click");
function assertSearchLocked(elements) {
  assert.equal(elements["community-search-lock"].hidden, false);
  assert.equal(elements["community-search-controls"].hidden, true);
  assert.equal(elements["community-stats-body"].hidden, true);
  assert.equal(elements["community-stats-body"].children.length, 0);
  assert.equal(elements["community-search"].disabled, true);
  assert.ok(elements["community-manufacturers"].children.every(button => button.disabled));
}
assertSearchLocked(ge);
ge["community-search"].value = "NIKE";
await ge["community-search"].emit("input");
await ge["community-manufacturers"].children[0].emit("click");
assertSearchLocked(ge);
await ge["community-tab-top"].emit("click");
assert.equal(statItems(ge).length, 5);
assert.equal(ge["community-stats-body"].hidden, false);
await ge["community-tab-search"].emit("click");
await ge["community-unlock-registration"].emit("click");
assert.equal(ge["registration-dialog"].open, true);
assert.equal(ge.lifecycle.value, "retired");
assert.equal(ge.distance.min, "10");
assert.equal(ge.manufacturer.focused, true);
assert.equal(JSON.parse(gatedApp.storage.get("shoeLifespanRecordsV2")).length, 0);
await ge["close-registration"].emit("click");
assertSearchLocked(ge);
await ge["community-unlock-registration"].emit("click");
ge.manufacturer.value = "NIKE";
await ge.manufacturer.emit("change");
ge["shoe-name"].value = "Pegasus 41";
ge.distance.value = "5";
await ge["record-form"].emit("submit");
assertSearchLocked(ge);
ge.distance.value = "650";
await ge["record-form"].emit("submit");
assert.equal(ge["registration-dialog"].open, false);
assert.equal(ge["community-tab-search"].getAttribute("aria-selected"), "true");
assert.equal(ge["community-search-lock"].hidden, true);
assert.equal(ge["community-search-controls"].hidden, false);
assert.equal(ge["community-search"].disabled, false);
await ge["community-manufacturers"].children[0].emit("click");
assert.equal(statItems(ge).length, 7);
const reloadedGate = await startApp(JSON.parse(gatedApp.storage.get("shoeLifespanRecordsV2")), true, rankedStats);
await reloadedGate.elements["community-tab-search"].emit("click");
assert.equal(reloadedGate.elements["community-search-lock"].hidden, true);
await ge["record-tab-retired"].emit("click");
await recordItems(ge)[0].remove.emit("click");
assertSearchLocked(ge);
assert.equal(ge["community-search"].value, "");
await ge["community-tab-top"].emit("click");
assert.equal(statItems(ge).length, 5);
const activeGate = await startApp([activeFixture], true, rankedStats, { lifecycle: "active", submitFailure: true });
await activeGate.elements["community-tab-search"].emit("click");
assertSearchLocked(activeGate.elements);
await recordItems(activeGate.elements)[0].edit.emit("click");
getEditor(activeGate.elements).lifecycle.value = "retired";
await getEditor(activeGate.elements).form.emit("submit");
assert.equal(activeGate.elements["community-search-lock"].hidden, true);
assert.equal(JSON.parse(activeGate.storage.get("shoeLifespanRecordsV2"))[0].shareStatus, "failed");

// Eligibility must not carry from a guest into another account, including failed loads.
cloudApi.signedIn = false;
cloudRows.clear();
const accountGate = await startApp([legacy], true, rankedStats, { accountApi: cloudApi });
const age = accountGate.elements;
await age["community-tab-search"].emit("click");
assert.equal(age["community-search-lock"].hidden, true);
cloudApi.signedIn = true;
cloudListFailure = true;
await assert.rejects(accountGate.accountActions.onSignIn(), /読み込み失敗/);
assertSearchLocked(age);
assert.equal(age["community-unlock-registration"].disabled, true);
cloudListFailure = false;
await accountGate.accountActions.onSignIn();
assertSearchLocked(age);
await age["community-unlock-registration"].emit("click");
age.manufacturer.value = "NIKE";
await age.manufacturer.emit("change");
age["shoe-name"].value = "Pegasus 41";
age.distance.value = "500";
cloudFailure = true;
await age["record-form"].emit("submit");
assertSearchLocked(age);
cloudFailure = false;
await age["record-form"].emit("submit");
assert.equal(age["community-search-lock"].hidden, true);
cloudApi.signedIn = false;
accountGate.accountActions.onSignOut();
assert.equal(age["community-search-lock"].hidden, true);
const emptyGuestGate = await startApp([], true, rankedStats, { accountApi: cloudApi });
await emptyGuestGate.elements["community-tab-search"].emit("click");
assertSearchLocked(emptyGuestGate.elements);
cloudApi.signedIn = true;
await emptyGuestGate.accountActions.onSignIn();
assert.equal(emptyGuestGate.elements["community-search-lock"].hidden, true);
cloudApi.signedIn = false;
emptyGuestGate.accountActions.onSignOut();
assertSearchLocked(emptyGuestGate.elements);
console.log("PASS: public top five, concealed/disabled search before retirement, registration CTA, invalid drafts, saved retirement/reload unlock, last-deletion relock, failed public submission, failed private save/load and account/guest isolation");
