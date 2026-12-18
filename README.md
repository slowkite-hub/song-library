# My Song Library

A small offline-first song library web app.

## Song identification

Select a song and press **Identify song** to send its audio to AudD. When a match is found, the app saves the title, artist, album, release year, and available cover art to the local library. Audio files must be 25 MB or smaller. The selected audio is sent to AudD for processing.

The AudD API token is read by the Node server from `AUDD_API_TOKEN`; it is never sent to the browser. The server loads a local `.env` file when present. Copy `.env.example` to `.env` and set your token there, or provide `AUDD_API_TOKEN` in the server's environment. Keep `.env` private; it is excluded from Git.

Start the app with `npm start`, then open the local address printed by the server. Audio recognition requires the app to be opened from this web server; it is unavailable in the standalone iOS file-based WebView.

## Lyrics

Use **Find lyrics** to open a Genius search based on the song's title and artist. Review or paste lyrics in the lyrics panel, then press **Save lyrics** to store them in the local song library.

When embedded in iOS, the app publishes now-playing title, artist, album, artwork, and playback position to the Lock Screen and Control Center.
