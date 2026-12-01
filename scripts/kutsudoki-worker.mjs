// Replaced by build-kutsudoki-app.py --worker with public, allowlisted assets.
const assets = /* KUTSUDOKI_ASSETS */ {};

export function createStaticApp(files) {
  const headersFor = (type) => new Headers({
    "Content-Type": type,
    "Content-Security-Policy": "frame-ancestors 'none'",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "public, max-age=0, must-revalidate",
  });
  const aliases = {
    "/": "/index.html",
    "/index": "/index.html",
    "/running/shoe-lifespan": "/running/shoe-lifespan.html",
    "/running/privacypolicy": "/running/privacypolicy.html",
  };
  return {
    fetch(request) {
      const head = request.method === "HEAD";
      if (request.method !== "GET" && !head) {
        const headers = headersFor("text/plain; charset=utf-8");
        headers.set("Allow", "GET, HEAD");
        return new Response("Method not allowed", { status: 405, headers });
      }
      const path = new URL(request.url).pathname;
      const key = Object.hasOwn(aliases, path) ? aliases[path] : path;
      const asset = Object.hasOwn(files, key) ? files[key] : null;
      if (!asset) return new Response(head ? null : "Not found", {
        status: 404, headers: headersFor("text/plain; charset=utf-8"),
      });
      const headers = headersFor(asset.type);
      if (head) return new Response(null, { headers });
      const compressed = Uint8Array.from(atob(asset.body), (character) => character.charCodeAt(0));
      const body = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"));
      return new Response(body, { headers });
    },
  };
}

export default createStaticApp(assets);
