# My Song Library

A small offline-first song library web app.

## iOS app with ShazamKit

Open `ios/SongLibraryApp.xcodeproj` in Xcode on a Mac. Set a unique bundle identifier and select your Apple Developer team. In Certificates, Identifiers & Profiles, enable the ShazamKit service for that App ID before running on a device.

The iOS app bundles the existing web library and uses ShazamKit to identify up to 10 seconds of audio when songs are added. Automatic recognition is skipped for files over 25 MB or shorter than 3 seconds. Matches update the song title, artist, and artwork; if there is no match, the embedded tags and filename-based details remain unchanged. The web app continues to work independently in a browser.
