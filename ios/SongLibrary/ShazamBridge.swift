import AVFoundation
import Foundation
import ShazamKit
import WebKit

final class ShazamBridge: NSObject, WKScriptMessageHandler {
    weak var webView: WKWebView?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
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
