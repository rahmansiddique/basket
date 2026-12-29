#if DEBUG
import Foundation

/// The fake network layer for UI tests, which cannot pass one in themselves.
/// It is used only when the app is launched with `BASKET_UI_TEST` set, and is
/// not part of release builds.
struct UITestTransport: HTTPTransport {
    enum Writes: String {
        case succeed, fail, hang
    }

    /// What happens to a request that changes the list.
    let writes: Writes

    static var fromEnvironment: UITestTransport? {
        ProcessInfo.processInfo.environment["BASKET_UI_TEST"]
            .flatMap(Writes.init)
            .map { UITestTransport(writes: $0) }
    }

    func data(for request: URLRequest) async throws -> (Data, URLResponse) {
        var status = 200
        // The contract's examples.
        var body = """
            {"items":[
            {"id":"3f2b8c1e-7a4d-4e59-9b06-5d1c2a8e7f30","name":"Milk","bought":true,"createdAt":"2026-12-29T08:46:00Z"},
            {"id":"a94e6d02-1c5b-4f7a-8e23-60b7d9f1c4a8","name":"Brown bread","bought":false,"createdAt":"2026-12-29T08:47:12Z"}
            ]}
            """
        if request.httpMethod != "GET" {
            switch writes {
            case .succeed where request.httpMethod == "DELETE":
                (status, body) = (204, "")
            case .succeed, .fail:
                // UI tests only need writes other than delete to fail.
                status = 500
                body = #"{"error":{"code":"internal_error","message":"Internal server error"}}"#
            case .hang:
                try await Task.sleep(for: .seconds(3600))
            }
        }
        let response = HTTPURLResponse(
            url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil
        )!
        return (Data(body.utf8), response)
    }
}
#endif
