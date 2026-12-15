import Foundation
import MediaPlayer
import UIKit
import WebKit

final class NowPlayingBridge: NSObject, WKScriptMessageHandler {
    weak var webView: WKWebView?
    private var nowPlayingTrackID: String?
    private var artworkRequestID = UUID()

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "nowPlaying" {
            guard let body = message.body as? [String: Any] else {
                NSLog("Received invalid Now Playing metadata from the song library.")
                return
            }
            DispatchQueue.main.async { [weak self] in
                self?.updateNowPlaying(body)
            }
            return
        }

    }

    private func updateNowPlaying(_ body: [String: Any]) {
        let center = MPNowPlayingInfoCenter.default()
        if body["clear"] as? Bool == true {
            nowPlayingTrackID = nil
            artworkRequestID = UUID()
            center.nowPlayingInfo = nil
            return
        }

        guard let trackID = body["trackId"] as? String else {
            NSLog("Now Playing metadata did not include a track ID.")
            return
        }

        let trackChanged = nowPlayingTrackID != trackID
        if trackChanged {
            nowPlayingTrackID = trackID
            artworkRequestID = UUID()
        }

        var info = center.nowPlayingInfo ?? [:]
        info[MPMediaItemPropertyTitle] = body["title"] as? String ?? "Unknown title"
        info[MPMediaItemPropertyArtist] = body["artist"] as? String ?? "Unknown artist"
        if let album = body["album"] as? String, !album.isEmpty {
            info[MPMediaItemPropertyAlbumTitle] = album
        } else {
            info.removeValue(forKey: MPMediaItemPropertyAlbumTitle)
        }

        let duration = body["duration"] as? Double ?? 0
        let elapsedTime = body["elapsedTime"] as? Double ?? 0
        if duration > 0 {
            info[MPMediaItemPropertyPlaybackDuration] = duration
        } else {
            info.removeValue(forKey: MPMediaItemPropertyPlaybackDuration)
        }
        info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = duration > 0
            ? min(max(0, elapsedTime), duration)
            : max(0, elapsedTime)
        info[MPNowPlayingInfoPropertyPlaybackRate] = (body["isPlaying"] as? Bool ?? false) ? 1.0 : 0.0
        info[MPNowPlayingInfoPropertyDefaultPlaybackRate] = 1.0
        info[MPNowPlayingInfoPropertyMediaType] = MPNowPlayingInfoMediaType.audio.rawValue

        if trackChanged || body["artworkChanged"] as? Bool == true {
            artworkRequestID = UUID()
            let requestID = artworkRequestID
            if let encodedArtwork = body["artworkBase64"] as? String,
               let artworkData = Data(base64Encoded: encodedArtwork),
               let image = UIImage(data: artworkData) {
                info[MPMediaItemPropertyArtwork] = makeArtwork(image)
            } else {
                info.removeValue(forKey: MPMediaItemPropertyArtwork)
                if let artworkString = body["artworkURL"] as? String,
                   let artworkURL = URL(string: artworkString),
                   artworkURL.scheme == "https" {
                    loadArtwork(from: artworkURL, trackID: trackID, requestID: requestID)
                }
            }
        }

        center.nowPlayingInfo = info
    }

    private func makeArtwork(_ image: UIImage) -> MPMediaItemArtwork {
        MPMediaItemArtwork(boundsSize: image.size) { _ in image }
    }

    private func loadArtwork(from url: URL, trackID: String, requestID: UUID) {
        URLSession.shared.dataTask(with: url) { [weak self] data, response, error in
            guard
                error == nil,
                let data = data,
                let response = response as? HTTPURLResponse,
                (200..<300).contains(response.statusCode),
                let image = UIImage(data: data)
            else {
                NSLog("Could not load artwork for Now Playing: %@", error?.localizedDescription ?? "Invalid image response.")
                return
            }

            DispatchQueue.main.async {
                guard
                    let self = self,
                    self.nowPlayingTrackID == trackID,
                    self.artworkRequestID == requestID
                else {
                    return
                }
                var info = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
                info[MPMediaItemPropertyArtwork] = self.makeArtwork(image)
                MPNowPlayingInfoCenter.default().nowPlayingInfo = info
            }
        }.resume()
    }

}
