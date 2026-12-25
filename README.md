# My Song Library

A small offline-first song library web app.

## Run

Start the app with `npm start`, then open the local address printed by the server.

## Lyrics

Lyrics aren't fetched automatically; paste them into the lyrics panel and press **Save lyrics** to store them in the local song library.

Lyrics can be pasted as plain text, LRC (for example, `[00:12.34]A lyric line`), or a JSON array such as `[{"time":12.34,"text":"A lyric line"}]`. Timed lyrics highlight and scroll with playback; tap a line to seek, and use the +/-0.25-second controls to adjust sync by up to half a second. Untimed lyrics remain static.

The app publishes the selected track's title, artist, album, and artwork to the Lock Screen and Control Center through the browser Media Session API, independently of embedded audio tags. On HTTPS hosting it uses a secure artwork URL when one is saved, or the built-in square fallback cover for local-only artwork. Playback and track controls are also available from the system media controls. When embedded in iOS, the app additionally publishes playback position and artwork to the native now-playing bridge.
