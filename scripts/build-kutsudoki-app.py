#!/usr/bin/env python3
"""Build an isolated, allowlisted KutsuDoki site; never deploys anything."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
BLOG_ORIGIN = "https://ara03541506-sys.github.io"
FILES = [
    "running/shoe-lifespan.html", "assets/css/site.css", "assets/css/tailwind.min.css",
    "assets/js/shoe-names.mjs", "assets/js/shoe-account.mjs",
    "assets/js/shoe-account-ui.mjs", "assets/js/shoe-lifespan-app.mjs",
    "images/favicon.png", "images/kutsudoki-share-v2.png",
]

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", default="http://127.0.0.1:4002")
    parser.add_argument("--output", default="/tmp/kutsudoki-app")
    args = parser.parse_args()
    origin = urlsplit(args.origin)
    if (args.origin != f"{origin.scheme}://{origin.netloc}" or origin.username or origin.password
            or not origin.hostname or origin.scheme not in ("http", "https")
            or (origin.scheme != "https" and origin.hostname not in ("localhost", "127.0.0.1", "::1"))
            or args.origin == BLOG_ORIGIN):
        parser.error("--origin must be an HTTPS origin distinct from the blog, or loopback HTTP")
    output = Path(args.output).expanduser().resolve()
    # Reusing a build directory must not delete an unrelated directory.
    if output in (ROOT, *ROOT.parents) or output == Path("/tmp"):
        parser.error("Choose a dedicated output directory")
    marker = output / ".kutsudoki-build"
    if output.exists() and any(output.iterdir()) and not marker.is_file():
        parser.error("Output must be empty or a previous KutsuDoki build")
    with tempfile.TemporaryDirectory(prefix="kutsudoki-build-") as temporary:
        temporary = Path(temporary)
        override = temporary / "app.yml"
        override.write_text(json.dumps({"url": args.origin, "baseurl": "", "kutsudoki": {
            "accounts_enabled": True, "app_origin": args.origin, "blog_origin": BLOG_ORIGIN,
        }}), encoding="utf-8")
        built = temporary / "site"
        subprocess.run(["bundle", "exec", "jekyll", "build", "--config",
                        f"{ROOT / '_config.yml'},{override}", "--destination", str(built)], cwd=ROOT, check=True)
        if output.exists():
            shutil.rmtree(output)
        output.mkdir(parents=True)
        for name in FILES:
            target = output / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(built / name, target)
        shutil.copyfile(built / "running/shoe-lifespan.html", output / "index.html")
        shutil.copyfile(built / "running/kutsudoki-privacy.html", output / "running/privacypolicy.html")
        (output / "_headers").write_text("""/*
  Content-Security-Policy: frame-ancestors 'none'
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=()
/*.html
  Cache-Control: no-cache
/assets/js/*
  Cache-Control: no-cache
""", encoding="utf-8")
        marker.write_text(args.origin + "\n", encoding="utf-8")
    print(f"Built isolated app: {output}")
    if origin.hostname in ("localhost", "127.0.0.1"):
        print(f"Preview: python3 -m http.server {origin.port or 80} --bind 127.0.0.1 --directory {output}")

if __name__ == "__main__":
    main()
