"use strict";

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const ROOT = __dirname;

function loadLocalEnvFile() {
  const filename = path.join(ROOT, ".env");
  if (!fs.existsSync(filename)) return;

  const lines = fs.readFileSync(filename, "utf8").split(/\r?\n/);
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return;

    const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) throw new Error(`Invalid .env entry on line ${index + 1}.`);

    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[match[1]] === undefined) process.env[match[1]] = value;
  });
}

loadLocalEnvFile();

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";
const STATIC_FILES = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/service-worker.js", ["service-worker.js", "text/javascript; charset=utf-8"]],
  ["/jsmediatags.min.js", ["jsmediatags.min.js", "text/javascript; charset=utf-8"]],
  ["/manifest.webmanifest", ["manifest.webmanifest", "application/manifest+json"]],
  ["/song-app-icon-192.png", ["song-app-icon-192.png", "image/png"]],
  ["/song-app-icon-512.png", ["song-app-icon-512.png", "image/png"]]
]);

function sendJson(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(body));
}

function serveStaticFile(request, response, pathname) {
  const asset = STATIC_FILES.get(pathname);
  if (!asset) {
    sendJson(response, 404, { error: "Not found." });
    return;
  }

  const [filename, contentType] = asset;
  const stream = fs.createReadStream(path.join(ROOT, filename));
  stream.on("error", (error) => {
    console.error(`Could not read ${filename}.`, error);
    if (!response.headersSent) sendJson(response, 500, { error: "Could not load the app." });
    else response.destroy(error);
  });
  response.writeHead(200, {
    "Content-Type": contentType,
    "Cache-Control": "no-cache"
  });
  stream.pipe(response);
}

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error("PORT must be a valid TCP port.");
}

const server = http.createServer((request, response) => {
  let pathname;
  try {
    pathname = new URL(request.url, `http://${HOST}`).pathname;
  } catch (error) {
    sendJson(response, 400, { error: "Invalid request URL." });
    return;
  }

  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    sendJson(response, 405, { error: "Method not allowed." });
    request.resume();
    return;
  }
  serveStaticFile(request, response, pathname);
});

server.requestTimeout = 75000;
server.listen(PORT, HOST, () => {
  console.log(`Song Library is available at http://${HOST}:${PORT}`);
});
