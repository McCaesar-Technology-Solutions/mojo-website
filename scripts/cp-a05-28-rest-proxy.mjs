#!/usr/bin/env node
/** Tiny /rest/v1 → PostgREST proxy for isolated CP-A05.28 supabase-js clients. */
import http from "node:http";

const TARGET_PMS = "http://127.0.0.1:18198";
const TARGET_WEB = "http://127.0.0.1:18199";
const PORT = 18208;

function proxy(targetBase, req, res) {
  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);
  let path = url.pathname;
  if (path.startsWith("/rest/v1")) path = path.slice("/rest/v1".length) || "/";
  const target = `${targetBase}${path}${url.search}`;
  const headers = { ...req.headers };
  delete headers.host;
  const upstream = http.request(
    target,
    { method: req.method, headers },
    (up) => {
      res.writeHead(up.statusCode || 502, up.headers);
      up.pipe(res);
    },
  );
  upstream.on("error", (err) => {
    res.writeHead(502, { "content-type": "text/plain" });
    res.end(`proxy error: ${err.message}`);
  });
  req.pipe(upstream);
}

http
  .createServer((req, res) => {
    const host = req.headers["x-cp-a05-28-target"] || "pms";
    proxy(host === "web" ? TARGET_WEB : TARGET_PMS, req, res);
  })
  .listen(PORT, "127.0.0.1", () => {
    console.log(`cp-a05-28-rest-proxy listening on ${PORT}`);
  });
