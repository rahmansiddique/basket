// The schemas in contract/openapi.yaml. Unknown response fields are ignored,
// which is what Codable does by default.

struct Item: Codable, Equatable, Identifiable {
    /// Opaque: sent back exactly as received.
    let id: String
    let name: String
    let bought: Bool
    /// Not shown or sorted on; the server's order is kept.
    let createdAt: String
}

struct ItemList: Codable {
    let items: [Item]
}

struct NewItem: Codable {
    let name: String
}

struct ItemUpdate: Codable {
    let bought: Bool
}

struct ErrorResponse: Codable {
    struct Detail: Codable {
        /// What went wrong. The message is for developers and is never shown.
        let code: String
    }

    let error: Detail
}
