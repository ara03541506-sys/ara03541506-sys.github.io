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
    assert.match(response.headers.get("Content-Type"), /^(text\/(html|css|javascript); charset=utf-8|image\/png)$/);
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
assert.equal(checked, 11, "Only public, allowlisted app files should be served");
console.log(`Embedding protection, direct links, GET/HEAD and ${checked} unchanged public assets passed`);
