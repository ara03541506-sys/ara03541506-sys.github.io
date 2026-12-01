import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { createStaticApp } from "../scripts/kutsudoki-worker.mjs";

function assertProtected(response) {
  assert.equal(response.headers.get("Content-Security-Policy"), "frame-ancestors 'none'");
  assert.equal(response.headers.get("X-Frame-Options"), "DENY");
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
}
const origin = "https://kutsudoki.example";
const app = createStaticApp({
  "/index.html": { type: "text/html; charset=utf-8", body: gzipSync("<h1>App</h1>").toString("base64") },
});
for (const route of ["/", "/index", "/index.html?anything=private"]) {
  const response = app.fetch(new Request(origin + route, { headers: { Cookie: "private=token" } }));
  assertProtected(response);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "<h1>App</h1>");
  assert.equal(response.headers.has("Set-Cookie"), false);
}
for (const route of ["/", "/missing"]) {
  const response = app.fetch(new Request(origin + route, { method: "HEAD" }));
  assertProtected(response);
  assert.equal(await response.text(), "");
}
for (const route of ["/missing", "/__proto__", "/constructor", "/_headers", "/.openai/hosting.json", "/supabase/schema.sql"]) {
  const response = app.fetch(new Request(origin + route));
  assertProtected(response);
  assert.equal(response.status, 404, route);
}
for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
  const response = app.fetch(new Request(origin, { method }));
  assertProtected(response);
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("Allow"), "GET, HEAD");
}

// Exercise the actual single-file deployment, including every public asset.
const [workerPath, staticRoot] = process.argv.slice(2);
assert.ok(workerPath && staticRoot, "Pass the built Worker and matching static build directory");
const source = await readFile(workerPath, "utf8");
const { default: built } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
assert.equal(typeof built.fetch, "function");
const names = await readdir(staticRoot, { recursive: true, withFileTypes: true });
let checked = 0;
for (const entry of names) {
  if (!entry.isFile() || entry.name.startsWith(".") || entry.name === "_headers") continue;
  const filename = path.join(entry.parentPath, entry.name);
  const route = "/" + path.relative(staticRoot, filename).split(path.sep).join("/");
  for (const method of ["GET", "HEAD"]) {
    const response = await built.fetch(new Request(origin + route, { method }));
    assertProtected(response);
    assert.equal(response.status, 200, route);
    assert.match(response.headers.get("Content-Type"), /^(text\/(html|css|javascript); charset=utf-8|image\/png|application\/manifest\+json; charset=utf-8)$/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), method === "GET" ? await readFile(filename) : Buffer.alloc(0), route);
  }
  checked++;
}
for (const route of ["/", "/index", "/running/shoe-lifespan", "/running/privacypolicy"]) {
  const response = await built.fetch(new Request(origin + route));
  assertProtected(response);
  assert.equal(response.status, 200, route);
  assert.match(await response.text(), /<!DOCTYPE html>/i);
}
const manifestResponse = await built.fetch(new Request(origin + "/kutsudoki.webmanifest"));
assertProtected(manifestResponse);
const manifest = await manifestResponse.json();
assert.equal(manifest.name, "KutsuDoki（クツドキ）");
assert.equal(manifest.start_url, "/running/shoe-lifespan.html");
assert.equal((await built.fetch(new Request(origin + manifest.start_url))).status, 200);
for (const icon of [...manifest.icons, { src: "/images/kutsudoki-icon-180.png", sizes: "180x180" }]) {
  const response = await built.fetch(new Request(origin + icon.src));
  assert.equal(response.headers.get("Content-Type"), "image/png");
  const png = Buffer.from(await response.arrayBuffer());
  assert.deepEqual(png.subarray(0, 8), Buffer.from([137,80,78,71,13,10,26,10]));
  assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes);
}
const html = await (await built.fetch(new Request(origin))).text();
assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="\/images\/kutsudoki-icon-180.png"/);
assert.match(html, /rel="manifest" href="\/kutsudoki.webmanifest"/);
assert.match(html, /manifest-src 'self'/);
assert.equal(checked, 15, "Only public, allowlisted app files should be served");
console.log(`Embedding protection, direct links, GET/HEAD and ${checked} unchanged public assets passed`);
