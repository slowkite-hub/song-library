"use strict";

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const ROOT = __dirname;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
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

async function readAudioBody(request) {
  const declaredLength = Number(request.headers["content-length"]);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_UPLOAD_BYTES) {
    request.resume();
    return { error: { status: 413, message: "Audio sample exceeds AudD's 10 MB upload limit." } };
  }

  const chunks = [];
  let totalBytes = 0;
  let tooLarge = false;
  for await (const chunk of request) {
    if (tooLarge) continue;
    totalBytes += chunk.length;
    if (totalBytes > MAX_UPLOAD_BYTES) {
      tooLarge = true;
      chunks.length = 0;
      continue;
    }
    chunks.push(chunk);
  }

  if (tooLarge) {
    return { error: { status: 413, message: "Audio sample exceeds AudD's 10 MB upload limit." } };
  }
  if (totalBytes === 0) {
    return { error: { status: 400, message: "No audio sample was received." } };
  }
  return { audio: Buffer.concat(chunks, totalBytes) };
}

function getProviderError(payload) {
  const error = payload && payload.error;
  if (typeof error === "string") return error;
  if (error && typeof error.error_message === "string") return error.error_message;
  if (error && typeof error.message === "string") return error.message;
  return "The recognition provider rejected the request.";
}

function getAudDAlbum(result) {
  if (result.apple_music && typeof result.apple_music.albumName === "string") {
    return result.apple_music.albumName;
  }
  if (typeof result.album === "string") return result.album;
  if (result.spotify && result.spotify.album && typeof result.spotify.album.name === "string") {
    return result.spotify.album.name;
  }
  if (result.deezer && result.deezer.album && typeof result.deezer.album.title === "string") {
    return result.deezer.album.title;
  }
  return "";
}

function getAudDArtwork(result) {
  const appleMusicUrl = result.apple_music?.artwork?.url;
  if (typeof appleMusicUrl === "string" && appleMusicUrl.startsWith("https://")) {
    return appleMusicUrl.replace("{w}", "600").replace("{h}", "600");
  }

  const spotifyImages = result.spotify?.album?.images;
  if (Array.isArray(spotifyImages)) {
    const image = spotifyImages.find((item) => item && typeof item.url === "string" && item.url.startsWith("https://"));
    if (image) return image.url;
  }

  const deezerUrl = result.deezer?.album?.cover_xl ||
    result.deezer?.album?.cover_big ||
    result.deezer?.album?.cover_medium;
  if (typeof deezerUrl === "string" && deezerUrl.startsWith("https://")) {
    return deezerUrl;
  }
  return "";
}

async function recognize(request, response) {
  const apiToken = process.env.AUDD_API_TOKEN;
  if (!apiToken) {
    sendJson(response, 503, {
      error: "Recognition is not configured. Set the AUDD_API_TOKEN environment variable."
    });
    request.resume();
    return;
  }

  const contentType = String(request.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  if (contentType !== "audio/wav") {
    sendJson(response, 415, { error: "Expected a WAV audio sample." });
    request.resume();
    return;
  }

  let audio;
  try {
    const body = await readAudioBody(request);
    if (body.error) {
      sendJson(response, body.error.status, { error: body.error.message });
      return;
    }
    audio = body.audio;
  } catch (error) {
    console.error("Could not receive the audio sample.", error);
    sendJson(response, 400, { error: "The audio upload could not be read." });
    return;
  }

  const form = new FormData();
  form.set("api_token", apiToken);
  form.set("return", "apple_music");
  form.set("file", new Blob([audio], { type: "audio/wav" }), "sample.wav");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);
  try {
    const providerResponse = await fetch("https://api.audd.io/", {
      method: "POST",
      body: form,
      signal: controller.signal
    });
    let payload;
    try {
      payload = await providerResponse.json();
    } catch (error) {
      console.error("AudD returned an invalid response.", error);
      sendJson(response, 502, { error: "The recognition provider returned an invalid response." });
      return;
    }

    if (!providerResponse.ok || !payload || typeof payload !== "object" || payload.status !== "success") {
      sendJson(response, 502, { error: getProviderError(payload) });
      return;
    }

    const result = payload.result;
    if (!result) {
      sendJson(response, 200, { status: "noMatch" });
      return;
    }

    const artworkUrl = getAudDArtwork(result);
    const confidence = Number.isFinite(result.confidence)
      ? result.confidence
      : Number.isFinite(result.score) ? result.score : null;

    sendJson(response, 200, {
      status: result.title && result.artist ? "match" : "noMatch",
      provider: "AudD",
      title: typeof result.title === "string" ? result.title : "",
      artist: typeof result.artist === "string" ? result.artist : "",
      album: getAudDAlbum(result),
      confidence,
      artworkUrl,
      songLink: typeof result.song_link === "string" ? result.song_link : ""
    });
  } catch (error) {
    if (error.name === "AbortError") {
      sendJson(response, 504, { error: "Song recognition timed out. Please try again." });
    } else {
      console.error("Could not contact AudD.", error);
      sendJson(response, 502, { error: "The recognition provider could not be reached. Please try again." });
    }
  } finally {
    clearTimeout(timeout);
  }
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

  if (pathname === "/api/recognize") {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      sendJson(response, 405, { error: "Use POST to recognize an audio sample." });
      request.resume();
      return;
    }
    recognize(request, response);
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
  if (!process.env.AUDD_API_TOKEN) {
    console.warn("Recognition is not configured. Set AUDD_API_TOKEN before using Identify song.");
  }
});
