import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { createAccountHandler } from "./handler.mjs";

Deno.serve(createAccountHandler({
  createClient,
  config: {
    url: Deno.env.get("SUPABASE_URL") ?? "",
    publishableKey: Deno.env.get("SHOE_STATS_PUBLISHABLE_KEY") ?? "",
    secretKey: Deno.env.get("SHOE_STATS_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    rateSecret: Deno.env.get("KUTSUDOKI_RATE_LIMIT_SECRET") ?? "",
    blogOrigin: Deno.env.get("KUTSUDOKI_BLOG_ORIGIN") ?? "https://ara03541506-sys.github.io",
    origins: (Deno.env.get("KUTSUDOKI_AUTH_ORIGINS") ?? "http://127.0.0.1:4002,http://localhost:4002").split(",").map((origin) => origin.trim()),
  },
}));
