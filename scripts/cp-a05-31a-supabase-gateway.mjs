#!/usr/bin/env node
/**
 * CP-A05.31A — Local Supabase-shaped gateway over disposable PostgREST.
 * Serves /rest/v1 and minimal /auth/v1 for isolated Playwright (not production).
 */
import http from "node:http";
import { createHmac, randomUUID } from "node:crypto";

const PORT = Number(process.env.CP_A05_31A_GATEWAY_PORT || 18210);
const TARGET = process.env.CP_A05_31A_POSTGREST || "http://127.0.0.1:18199";
const JWT_SECRET =
  process.env.CP_A05_31A_JWT_SECRET ||
  "super-secret-jwt-token-with-at-least-32-characters-long";
const ADMIN_ID = process.env.CP_A05_31A_ADMIN_ID || "00000000-0000-0000-0000-0000000000aa";
const ADMIN_EMAIL = process.env.CP_A05_31A_ADMIN_EMAIL || "cpa0531a-admin@example.test";
const ADMIN_PASSWORD = process.env.CP_A05_31A_ADMIN_PASSWORD || "local-only-admin-pass";
const GUEST_ID = process.env.CP_A05_31A_GUEST_ID || "00000000-0000-0000-0000-0000000000bb";
const GUEST_EMAIL = process.env.CP_A05_31A_GUEST_EMAIL || "cpa0531a-guest@example.test";
const GUEST_PASSWORD = process.env.CP_A05_31A_GUEST_PASSWORD || "local-only-guest-pass";

function b64url(v) {
  return Buffer.from(v).toString("base64url");
}

function mintJwt(payload) {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(
    JSON.stringify({
      iss: "supabase",
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
      ...payload,
    }),
  );
  const data = `${header}.${body}`;
  return `${data}.${createHmac("sha256", JWT_SECRET).update(data).digest("base64url")}`;
}

function sessionFor(user) {
  // Must be DB role `authenticated` so PostgREST applies JWT + RLS (auth.uid()).
  // `postgres` is rejected as a JWT role by PostgREST on this stack.
  const access_token = mintJwt({
    sub: user.id,
    role: "authenticated",
    email: user.email,
    aud: "authenticated",
  });
  return {
    access_token,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: randomUUID(),
    user: {
      id: user.id,
      aud: "authenticated",
      role: "authenticated",
      email: user.email,
      email_confirmed_at: new Date().toISOString(),
      app_metadata: { provider: "email" },
      user_metadata: {},
      created_at: new Date().toISOString(),
    },
  };
}

const users = [
  { id: ADMIN_ID, email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  { id: GUEST_ID, email: GUEST_EMAIL, password: GUEST_PASSWORD },
];

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function proxyRest(req, res, pathWithQuery) {
  const target = `${TARGET}${pathWithQuery}`;
  const headers = { ...req.headers };
  delete headers.host;
  const upstream = http.request(target, { method: req.method, headers }, (up) => {
    const outHeaders = { ...up.headers, ...CORS };
    res.writeHead(up.statusCode || 502, outHeaders);
    up.pipe(res);
  });
  upstream.on("error", (err) => {
    res.writeHead(502, { "content-type": "text/plain", ...CORS });
    res.end(`gateway rest error: ${err.message}`);
  });
  req.pipe(upstream);
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers":
    "authorization, apikey, content-type, x-client-info, x-supabase-api-version, accept, prefer, range",
  "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
  "access-control-expose-headers": "content-range, prefer-count, content-profile",
};

function json(res, status, body) {
  const raw = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(raw),
    ...CORS,
  });
  res.end(raw);
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);
    let path = url.pathname;

    if (req.method === "OPTIONS") {
      res.writeHead(204, { ...CORS, "content-length": 0 });
      res.end();
      return;
    }

    if (path.startsWith("/rest/v1")) {
      path = path.slice("/rest/v1".length) || "/";
      proxyRest(req, res, `${path}${url.search}`);
      return;
    }

    if (path === "/auth/v1/token" && req.method === "POST") {
      const raw = await readBody(req);
      let email = "";
      let password = "";
      const ct = String(req.headers["content-type"] || "");
      if (ct.includes("application/json")) {
        const body = JSON.parse(raw.toString("utf8") || "{}");
        email = body.email || "";
        password = body.password || "";
      } else {
        const params = new URLSearchParams(raw.toString("utf8"));
        email = params.get("email") || "";
        password = params.get("password") || "";
      }
      const user = users.find((u) => u.email === email && u.password === password);
      if (!user) {
        json(res, 400, { error: "invalid_grant", error_description: "Invalid login credentials" });
        return;
      }
      json(res, 200, sessionFor(user));
      return;
    }

    if (path === "/auth/v1/user" && req.method === "GET") {
      const auth = String(req.headers.authorization || "");
      const token = auth.replace(/^Bearer\s+/i, "").trim();
      if (!token) {
        json(res, 401, { message: "No authorization header" });
        return;
      }
      try {
        const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
        const user = users.find((u) => u.id === payload.sub) || {
          id: payload.sub,
          email: payload.email || "unknown@example.test",
        };
        json(res, 200, {
          id: user.id,
          aud: "authenticated",
          role: "authenticated",
          email: user.email,
          email_confirmed_at: new Date().toISOString(),
          app_metadata: { provider: "email" },
          user_metadata: {},
          created_at: new Date().toISOString(),
        });
      } catch {
        json(res, 401, { message: "Invalid JWT" });
      }
      return;
    }

    if (path === "/auth/v1/logout" && req.method === "POST") {
      json(res, 204, {});
      return;
    }

    // Health
    if (path === "/health") {
      json(res, 200, { ok: true, target: TARGET, port: PORT });
      return;
    }

    json(res, 404, { error: "not_found", path });
  })
  .listen(PORT, "127.0.0.1", () => {
    console.log(`cp-a05-31a gateway on ${PORT} → ${TARGET}`);
  });
