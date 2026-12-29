import Foundation

/// The network layer. Tests replace it with a fake.
protocol HTTPTransport {
    func data(for request: URLRequest) async throws -> (Data, URLResponse)
}

extension URLSession: HTTPTransport {
    func data(for request: URLRequest) async throws -> (Data, URLResponse) {
        try await data(for: request, delegate: nil)
    }
}

enum APIError: Error, Equatable {
    /// The server answered with the contract's error body.
    case server(status: Int, code: String)
    /// The server answered with something the contract does not describe.
    case unexpectedResponse(status: Int?)
}

struct BasketAPI {
    var transport: any HTTPTransport
    var baseURL = URL(string: "http://localhost:3000/v1")!

    func listItems() async throws -> [Item] {
        let list: ItemList = try await send(request("GET", "items"), expecting: 200)
        return list.items
    }

    /// Not safe to retry: every successful call adds another item.
    func addItem(name: String) async throws -> Item {
        var request = request("POST", "items")
        try setBody(NewItem(name: name), on: &request)
        return try await send(request, expecting: 201)
    }

    func updateItem(id: String, bought: Bool) async throws -> Item {
        var request = request("PATCH", "items", id)
        try setBody(ItemUpdate(bought: bought), on: &request)
        return try await send(request, expecting: 200)
    }

    /// Safe to retry: it succeeds even if no item has the ID any more.
    func deleteItem(id: String) async throws {
        let (data, response) = try await transport.data(for: request("DELETE", "items", id))
        try check(response, data, is: 204)
    }

    private func request(_ method: String, _ path: String...) -> URLRequest {
        let url = path.reduce(baseURL) { $0.appending(component: $1) }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = method
        return request
    }

    private func setBody(_ body: some Encodable, on request: inout URLRequest) throws {
        request.httpBody = try JSONEncoder().encode(body)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    }

    private func send<Response: Decodable>(
        _ request: URLRequest,
        expecting status: Int
    ) async throws -> Response {
        let (data, response) = try await transport.data(for: request)
        try check(response, data, is: status)
        do {
            return try JSONDecoder().decode(Response.self, from: data)
        } catch {
            throw APIError.unexpectedResponse(status: status)
        }
    }

    private func check(_ response: URLResponse, _ data: Data, is status: Int) throws {
        let received = (response as? HTTPURLResponse)?.statusCode

        guard let received, received == status else {
            if let received, let body = try? JSONDecoder().decode(ErrorResponse.self, from: data) {
                throw APIError.server(status: received, code: body.error.code)
            }
            throw APIError.unexpectedResponse(status: received)
        }
    }
}
