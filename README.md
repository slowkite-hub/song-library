# My Song Library

A small offline-first song library web app.

## iOS app with ShazamKit

Open `ios/SongLibraryApp.xcodeproj` in Xcode on a Mac. Set a unique bundle identifier and select your Apple Developer team. In Certificates, Identifiers & Profiles, enable the ShazamKit service for that App ID before running on a device.

The iOS app bundles the existing web library and uses ShazamKit to identify up to 10 seconds of audio when songs are added or when you press **Identify song** in the player. Recognition is skipped for files over 25 MB or shorter than 3 seconds. Matches update the song title, artist, and artwork; if there is no match, existing details remain unchanged. Manual Shazam identification is available in the iOS app; the web app continues to work independently in a browser.
