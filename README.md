# My Song Library

A small offline-first song library web app.

## Song recognition

For browser-based file recognition, the app sends a 10-second WAV sample to AudD through the local Node server. The AudD token stays on the server and is never placed in the browser. AudD returns title, artist, and album when available; the standard recognition response does not provide a confidence score, so the app labels confidence as unavailable rather than inventing one.

The iOS app uses its native ShazamKit integration instead. ShazamKit does not provide a match-confidence score.

### Set up browser recognition

1. Install Node.js 20 or newer.
2. Create an AudD account and copy an API token from the [AudD dashboard](https://dashboard.audd.io/). AudD currently offers 300 free requests for new accounts; check its [pricing](https://audd.io/pricing/) before production use.
3. Set the token in your terminal without adding it to source control:

   **PowerShell**
   ```powershell
   $env:AUDD_API_TOKEN = "your-token"
   ```

   **macOS/Linux**
   ```sh
   export AUDD_API_TOKEN="your-token"
   ```

4. From the project directory, run:
   ```sh
   npm start
   ```
5. Open `http://127.0.0.1:3000`, add an audio file to the library, select it in the Player, and press **Identify song**.

The web app accepts MP3, M4A, AAC, WAV, AIFF, FLAC, OGG, and Opus files when the browser can decode them. It prepares a mono 44.1 kHz WAV sample from the first 10 seconds before sending it; files must be at least 3 seconds and no larger than 25 MB. The server enforces AudD's 10 MB upload limit. If the browser cannot decode a selected format, convert it to MP3, M4A, or WAV and try again.

If AudD finds a match, the app saves the title, artist, album, and artwork (when supplied) to the song and displays the recognition result. No-match and provider/network errors leave the existing song details unchanged. The local server binds to `127.0.0.1`; do not expose it directly to the public internet. A public deployment needs authentication and rate limiting in front of the recognition endpoint.

### iOS ShazamKit setup

Open `ios/SongLibraryApp.xcodeproj` in Xcode on a Mac. Set a unique bundle identifier and select your Apple Developer team. In Certificates, Identifiers & Profiles, enable the ShazamKit service for that App ID before running on a device.

When a song plays in the iOS app, its title, artist, album, artwork, and playback position are published to the Lock Screen and Control Center.

The iOS app identifies up to 10 seconds of audio when songs are added or when you press **Identify song** in the player. Recognition is skipped for files over 25 MB or shorter than 3 seconds. Matches update title, artist, and artwork where ShazamKit provides them; ShazamKit does not return album or confidence metadata, so existing album details remain unchanged. If there is no match, existing details remain unchanged.
