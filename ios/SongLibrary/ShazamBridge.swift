import AVFoundation
import Foundation
import MediaPlayer
import ShazamKit
import UIKit
import WebKit

final class ShazamBridge: NSObject, WKScriptMessageHandler {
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

        guard
            let body = message.body as? [String: Any],
            let requestID = body["id"] as? String,
            let pcmBase64 = body["pcmBase64"] as? String,
            let sampleRate = body["sampleRate"] as? Double,
            sampleRate == 44100
        else {
            return
        }

        Task { [weak self] in
            guard let self = self else { return }
            let result = await self.identify(pcmBase64: pcmBase64)
            await MainActor.run {
                self.reply(to: requestID, with: result)
            }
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

    private func identify(pcmBase64: String) async -> [String: Any] {
        guard
            let data = Data(base64Encoded: pcmBase64),
            data.count.isMultiple(of: 2),
            data.count >= 44100 * 3 * 2,
            data.count <= 44100 * 10 * 2
        else {
            return ["status": "error", "message": "The audio sample was invalid."]
        }

        let bytes = [UInt8](data)
        guard let format = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 1) else {
            return ["status": "error", "message": "Could not prepare audio for Shazam."]
        }

        let frameCount = bytes.count / 2
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frameCount)),
              let channel = buffer.floatChannelData?[0] else {
            return ["status": "error", "message": "Could not prepare audio for Shazam."]
        }

        buffer.frameLength = AVAudioFrameCount(frameCount)
        for index in 0..<frameCount {
            let bits = UInt16(bytes[index * 2]) | (UInt16(bytes[index * 2 + 1]) << 8)
            channel[index] = Float(Int16(bitPattern: bits)) / 32768
        }

        do {
            let generator = SHSignatureGenerator()
            try generator.append(buffer, at: nil)
            let signature = generator.signature()
            let matchResult = await SHSession().result(from: signature)

            switch matchResult {
            case .match(let match):
                guard let item = match.mediaItems.first else {
                    return ["status": "noMatch"]
                }
                var result: [String: Any] = ["status": "match", "provider": "ShazamKit"]
                if let title = item.title { result["title"] = title }
                if let artist = item.artist { result["artist"] = artist }
                if let artworkURL = item.artworkURL { result["artworkUrl"] = artworkURL.absoluteString }
                return result
            case .noMatch(_):
                return ["status": "noMatch"]
            case .error(let error, _):
                return ["status": "error", "message": error.localizedDescription]
            }
        } catch {
            return ["status": "error", "message": error.localizedDescription]
        }
    }

    @MainActor
    private func reply(to requestID: String, with result: [String: Any]) {
        guard
            let data = try? JSONSerialization.data(withJSONObject: ["id": requestID, "result": result]),
            let json = String(data: data, encoding: .utf8)
        else {
            return
        }

        let script = "window.dispatchEvent(new CustomEvent('songlibrary-shazam-result', { detail: \(json) }));"
        webView?.evaluateJavaScript(script) { _, error in
            if let error {
                NSLog("Could not return the Shazam result to the library: %@", error.localizedDescription)
            }
        }
    }
}
