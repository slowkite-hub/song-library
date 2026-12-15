import SwiftUI
import WebKit

struct SongLibraryWebView: UIViewRepresentable {
    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeUIView(context: Context) -> WKWebView {
        let contentController = WKUserContentController()
        contentController.add(context.coordinator.bridge, name: "shazamRecognition")
        contentController.add(context.coordinator.bridge, name: "nowPlaying")

        let configuration = WKWebViewConfiguration()
        configuration.userContentController = contentController

        let webView = WKWebView(frame: .zero, configuration: configuration)
        context.coordinator.bridge.webView = webView

        guard let appURL = Bundle.main.url(forResource: "index", withExtension: "html") else {
            assertionFailure("The app bundle is missing index.html.")
            return webView
        }
        webView.loadFileURL(appURL, allowingReadAccessTo: Bundle.main.bundleURL)
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator {
        let bridge = ShazamBridge()
    }
}
