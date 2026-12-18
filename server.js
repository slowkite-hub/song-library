"use strict";

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const ROOT = __dirname;
const MAX_AUDIO_SIZE = 25 * 1024 * 1024;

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
const AUDD_API_TOKEN = String(process.env.AUDD_API_TOKEN || "").trim();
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

function readRequestBody(request, maxSize) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxSize) {
        settled = true;
        chunks.length = 0;
        reject(Object.assign(new Error("Audio file is too large."), { status: 413 }));
        request.resume();
        return;
      }
      if (!settled) chunks.push(chunk);
    });
    request.on("end", () => {
      if (!settled) resolve(Buffer.concat(chunks));
    });
    request.on("error", (error) => {
      if (!settled) reject(error);
    });
  });
}

function getAudioFilename(request) {
  const encoded = request.headers["x-audio-filename"];
  if (typeof encoded !== "string") return "song.audio";

  let filename;
  try {
    filename = decodeURIComponent(encoded);
  } catch {
    return "song.audio";
  }
  filename = filename.replace(/[\\/]/g, "_").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 120);
  return filename || "song.audio";
}

async function identifyAudio(request, response) {
  if (!AUDD_API_TOKEN) {
    sendJson(response, 503, { error: "AudD is not configured on the server." });
    request.resume();
    return;
  }

  const contentType = String(request.headers["content-type"] || "").split(";", 1)[0].toLowerCase();
  if (!contentType.startsWith("audio/") && contentType !== "application/octet-stream") {
    sendJson(response, 415, { error: "Please send an audio file." });
    request.resume();
    return;
  }

  const contentLength = Number(request.headers["content-length"]);
  if (Number.isFinite(contentLength) && contentLength > MAX_AUDIO_SIZE) {
    sendJson(response, 413, { error: "Audio files must be 25 MB or smaller." });
    request.resume();
    return;
  }

  try {
    const audio = await readRequestBody(request, MAX_AUDIO_SIZE);
    if (!audio.length) {
      sendJson(response, 400, { error: "The audio file is empty." });
      return;
    }

    const form = new FormData();
    form.append("api_token", AUDD_API_TOKEN);
    form.append("file", new Blob([audio], { type: contentType }), getAudioFilename(request));

    const auddResponse = await fetch("https://api.audd.io/", {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(60000)
    });
    if (!auddResponse.ok) {
      sendJson(response, 502, { error: "AudD could not process this audio. Please try again." });
      return;
    }

    const payload = await auddResponse.json();
    if (payload.status !== "success") {
      sendJson(response, 502, { error: "AudD could not process this audio. Please try again." });
      return;
    }

    const match = payload.result;
    if (!match) {
      sendJson(response, 200, { result: null });
      return;
    }

    const artworkUrl = match.apple_music?.artwork?.url;
    sendJson(response, 200, {
      result: {
        title: typeof match.title === "string" ? match.title : "",
        artist: typeof match.artist === "string" ? match.artist : "",
        album: typeof match.album === "string" ? match.album : "",
        release_date: typeof match.release_date === "string" ? match.release_date : "",
        artwork_url: typeof artworkUrl === "string" && artworkUrl.startsWith("https://") ? artworkUrl : ""
      }
    });
  } catch (error) {
    if (response.headersSent) return;
    if (error.status === 413) {
      sendJson(response, 413, { error: "Audio files must be 25 MB or smaller." });
      return;
    }
    console.error("Could not identify audio.", error);
    sendJson(response, 502, { error: "Could not reach AudD. Please try again." });
  }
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

  if (pathname === "/api/identify") {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      sendJson(response, 405, { error: "Method not allowed." });
      request.resume();
      return;
    }
    identifyAudio(request, response);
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
