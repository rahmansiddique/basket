//
//  BasketTests.swift
//  BasketTests
//
//  Created by Inam Ur Rahman on 29/12/2026.
//

import Foundation
import Testing
@testable import Basket

// MARK: - The contract's examples

private enum Example {
    static let items = """
        {"items":[
        {"id":"3f2b8c1e-7a4d-4e59-9b06-5d1c2a8e7f30","name":"Milk","bought":true,"createdAt":"2026-12-29T08:46:00Z"},
        {"id":"a94e6d02-1c5b-4f7a-8e23-60b7d9f1c4a8","name":"Brown bread","bought":false,"createdAt":"2026-12-29T08:47:12Z"}
        ]}
        """
    static let empty = #"{"items":[]}"#
    static let added = """
        {"id":"a94e6d02-1c5b-4f7a-8e23-60b7d9f1c4a8","name":"Brown bread","bought":false,"createdAt":"2026-12-29T08:47:12Z"}
        """
    static let bought = """
        {"id":"a94e6d02-1c5b-4f7a-8e23-60b7d9f1c4a8","name":"Brown bread","bought":true,"createdAt":"2026-12-29T08:47:12Z"}
        """
    static let notBought = added
    static let invalidRequest = #"{"error":{"code":"invalid_request","message":"Missing required field: name"}}"#
    static let invalidName = #"{"error":{"code":"invalid_name","message":"Name must be 1 to 100 characters after trimming"}}"#
    static let invalidBody = #"{"error":{"code":"invalid_request","message":"Field must be a boolean: bought"}}"#
    static let invalidID = #"{"error":{"code":"invalid_request","message":"Malformed item ID"}}"#
    static let itemNotFound = #"{"error":{"code":"item_not_found","message":"Item not found"}}"#
    static let internalError = #"{"error":{"code":"internal_error","message":"Internal server error"}}"#

    static let milkID = "3f2b8c1e-7a4d-4e59-9b06-5d1c2a8e7f30"
    static let breadID = "a94e6d02-1c5b-4f7a-8e23-60b7d9f1c4a8"
}

// MARK: - Fake network layer

@MainActor
private final class FakeTransport: HTTPTransport {
    enum Reply {
        case response(Int, String)
        case failure(URLError.Code)
        /// Waits until the test calls `release`.
        case held
    }

    private(set) var requests: [URLRequest] = []
    private var replies: [Reply]
    private var waiting: [CheckedContinuation<(Int, String), Never>] = []

    init(_ replies: Reply...) {
        self.replies = replies
    }

    func data(for request: URLRequest) async throws -> (Data, URLResponse) {
        requests.append(request)
        try #require(!replies.isEmpty, "Unexpected request")
        let status: Int
        let body: String
        switch replies.removeFirst() {
        case let .response(code, text):
            (status, body) = (code, text)
        case let .failure(code):
            throw URLError(code)
        case .held:
            (status, body) = await withCheckedContinuation { waiting.append($0) }
        }
        let response = try #require(HTTPURLResponse(
            url: request.url!, statusCode: status, httpVersion: nil,
            headerFields: ["Content-Type": "application/json"]
        ))
        return (Data(body.utf8), response)
    }

    /// Answers the oldest held request, once there is one.
    func release(_ status: Int, _ body: String) async {
        await waitUntilHeld()
        waiting.removeFirst().resume(returning: (status, body))
    }

    func waitUntilHeld() async {
        while waiting.isEmpty {
            await Task.yield()
        }
    }
}

private func makeStore(_ transport: FakeTransport) -> ListStore {
    ListStore(api: BasketAPI(transport: transport))
}

private func json(_ request: URLRequest) throws -> NSDictionary {
    let body = try #require(request.httpBody)
    return try #require(try JSONSerialization.jsonObject(with: body) as? NSDictionary)
}

// MARK: - Loading

@MainActor
struct LoadingTests {
    @Test func showsLoadingUntilTheListArrives() async {
        let transport = FakeTransport(.held)
        let store = makeStore(transport)
        #expect(store.phase == .loading)

        let load = Task { await store.load() }
        await transport.waitUntilHeld()
        #expect(store.phase == .loading)
        #expect(store.items.isEmpty)

        await transport.release(200, Example.items)
        await load.value
        #expect(store.phase == .loaded)
    }

    @Test func keepsTheServersItemsAndOrder() async throws {
        let transport = FakeTransport(.response(200, Example.items))
        let store = makeStore(transport)

        await store.load()

        #expect(store.items.map(\.name) == ["Milk", "Brown bread"])
        #expect(store.items.map(\.bought) == [true, false])
        #expect(store.items.map(\.id) == [Example.milkID, Example.breadID])
        #expect(store.items.first?.createdAt == "2026-12-29T08:46:00Z")
        let request = try #require(transport.requests.first)
        #expect(request.httpMethod == "GET")
        #expect(request.url?.absoluteString == "http://localhost:3000/v1/items")
    }

    @Test func ignoresUnknownResponseFields() async {
        let body = """
            {"total":1,"items":[{"id":"a","name":"Milk","bought":false,"createdAt":"2026-12-29T08:46:00Z","note":"x"}]}
            """
        let store = makeStore(FakeTransport(.response(200, body)))

        await store.load()

        #expect(store.phase == .loaded)
        #expect(store.items.map(\.name) == ["Milk"])
    }

    @Test func anEmptyListIsLoadedWithNoItems() async {
        let store = makeStore(FakeTransport(.response(200, Example.empty)))

        await store.load()

        #expect(store.phase == .loaded)
        #expect(store.items.isEmpty)
        #expect(store.problem == nil)
    }

    @Test(arguments: [
        FakeReply(status: 500, body: Example.internalError),
        FakeReply(status: 200, body: "not JSON"),
        FakeReply(status: 502, body: ""),
    ])
    func showsAnErrorWhenTheFirstLoadFails(reply: FakeReply) async {
        let store = makeStore(FakeTransport(.response(reply.status, reply.body)))

        await store.load()

        #expect(store.phase == .failed)
        #expect(store.items.isEmpty)
    }

    @Test func showsAnErrorWhenTheServerCannotBeReached() async {
        let store = makeStore(FakeTransport(.failure(.cannotConnectToHost)))

        await store.load()

        #expect(store.phase == .failed)
    }

    @Test func retryingAfterAnErrorLoadsTheList() async {
        let store = makeStore(FakeTransport(
            .response(500, Example.internalError),
            .response(200, Example.items)
        ))
        await store.load()

        await store.load()

        #expect(store.phase == .loaded)
        #expect(store.items.count == 2)
    }

    @Test func aFailedRefreshKeepsTheList() async {
        let store = makeStore(FakeTransport(
            .response(200, Example.items),
            .response(500, Example.internalError)
        ))
        await store.load()

        await store.load()

        #expect(store.phase == .loaded)
        #expect(store.items.count == 2)
        #expect(store.problem == .refreshFailed)
    }

    @Test func aCancelledLoadIsNotAnError() async {
        let store = makeStore(FakeTransport(.failure(.cancelled)))

        await store.load()

        #expect(store.phase == .loading)
        #expect(store.problem == nil)
    }

    @Test func aListFetchedBeforeAnAddIsFetchedAgain() async {
        let transport = FakeTransport(
            .response(200, Example.empty),
            .held,
            .response(201, Example.added),
            .response(200, "{\"items\":[\(Example.added)]}")
        )
        let store = makeStore(transport)
        await store.load()

        let refresh = Task { await store.load() }
        await transport.waitUntilHeld()
        store.draft = "Brown bread"
        await store.addDraft()
        await transport.release(200, Example.empty)
        await refresh.value

        #expect(store.items.map(\.name) == ["Brown bread"])
        #expect(transport.requests.count == 4)
    }
}

struct FakeReply: Sendable {
    let status: Int
    let body: String
}

// MARK: - Adding

@MainActor
struct AddingTests {
    @Test func sendsTheNameAndAppendsTheNewItem() async throws {
        let transport = FakeTransport(
            .response(200, Example.empty),
            .response(201, Example.added)
        )
        let store = makeStore(transport)
        await store.load()
        store.draft = "Brown bread"

        await store.addDraft()

        #expect(store.items == [Item(
            id: Example.breadID, name: "Brown bread", bought: false,
            createdAt: "2026-12-29T08:47:12Z"
        )])
        #expect(store.draft == "")
        #expect(store.problem == nil)
        let request = try #require(transport.requests.last)
        #expect(request.httpMethod == "POST")
        #expect(request.url?.absoluteString == "http://localhost:3000/v1/items")
        #expect(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
        #expect(try json(request) == ["name": "Brown bread"])
    }

    @Test func leavesTrimmingToTheServer() async throws {
        let transport = FakeTransport(.response(201, Example.added))
        let store = makeStore(transport)
        store.draft = "  Brown bread "

        await store.addDraft()

        #expect(try json(#require(transport.requests.first)) == ["name": "  Brown bread "])
        #expect(store.items.map(\.name) == ["Brown bread"])
    }

    @Test(arguments: ["", "   ", "\n"])
    func doesNotSendABlankName(name: String) async {
        let transport = FakeTransport()
        let store = makeStore(transport)
        store.draft = name

        #expect(!store.canAdd)
        await store.addDraft()

        #expect(transport.requests.isEmpty)
    }

    @Test func sendsOnlyOnceWhileAnAddIsInProgress() async {
        let transport = FakeTransport(.held)
        let store = makeStore(transport)
        store.draft = "Brown bread"

        let first = Task { await store.addDraft() }
        await transport.waitUntilHeld()
        #expect(store.isAdding)
        #expect(!store.canAdd)
        await store.addDraft()
        await transport.release(201, Example.added)
        await first.value

        #expect(transport.requests.count == 1)
        #expect(!store.isAdding)
    }

    @Test func keepsTextTypedWhileAnAddIsInProgress() async {
        let transport = FakeTransport(.held)
        let store = makeStore(transport)
        store.draft = "Brown bread"

        let add = Task { await store.addDraft() }
        await transport.waitUntilHeld()
        store.draft = "Eggs"
        await transport.release(201, Example.added)
        await add.value

        #expect(store.draft == "Eggs")
    }

    @Test(arguments: [
        (FakeReply(status: 400, body: Example.invalidName), ListStore.Problem.invalidName),
        (FakeReply(status: 400, body: Example.invalidRequest), .addFailed),
        (FakeReply(status: 500, body: Example.internalError), .addFailed),
        (FakeReply(status: 201, body: "not JSON"), .addUnconfirmed),
    ])
    func aRejectedAddKeepsTheTextAndSaysWhy(reply: FakeReply, problem: ListStore.Problem) async {
        let store = makeStore(FakeTransport(.response(reply.status, reply.body)))
        store.draft = "Brown bread"

        await store.addDraft()

        #expect(store.problem == problem)
        #expect(store.draft == "Brown bread")
        #expect(store.items.isEmpty)
    }

    @Test func aLostAddIsNotRetried() async {
        let transport = FakeTransport(.failure(.timedOut))
        let store = makeStore(transport)
        store.draft = "Brown bread"

        await store.addDraft()

        #expect(store.problem == .addUnconfirmed)
        #expect(transport.requests.count == 1)
    }
}

// MARK: - Marking bought and not bought

@MainActor
struct MarkingTests {
    @Test(arguments: [
        (true, FakeReply(status: 200, body: Example.bought)),
        (false, FakeReply(status: 200, body: Example.notBought)),
    ])
    func sendsTheValueAndShowsTheResult(bought: Bool, reply: FakeReply) async throws {
        let transport = FakeTransport(
            .response(200, Example.items),
            .response(reply.status, reply.body)
        )
        let store = makeStore(transport)
        await store.load()
        let bread = try #require(store.items.last)

        await store.setBought(bought, for: bread)

        #expect(store.items.map(\.id) == [Example.milkID, Example.breadID])
        #expect(store.items.last?.bought == bought)
        let request = try #require(transport.requests.last)
        #expect(request.httpMethod == "PATCH")
        #expect(request.url?.absoluteString == "http://localhost:3000/v1/items/\(Example.breadID)")
        #expect(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
        // Compared as text, because NSDictionary treats true and 1 as equal.
        #expect(request.httpBody.map { String(decoding: $0, as: UTF8.self) } == "{\"bought\":\(bought)}")
    }

    @Test func showsTheItemAsUpdatingUntilTheServerAnswers() async throws {
        let transport = FakeTransport(.response(200, Example.items), .held)
        let store = makeStore(transport)
        await store.load()
        let bread = try #require(store.items.last)

        let update = Task { await store.setBought(true, for: bread) }
        await transport.waitUntilHeld()
        #expect(store.updatingIDs == [Example.breadID])
        #expect(store.items.last?.bought == false)
        await store.setBought(true, for: bread)
        await transport.release(200, Example.bought)
        await update.value

        #expect(store.updatingIDs.isEmpty)
        #expect(store.items.last?.bought == true)
        #expect(transport.requests.count == 2)
    }

    @Test(arguments: [
        FakeReply(status: 400, body: Example.invalidBody),
        FakeReply(status: 400, body: Example.invalidID),
        FakeReply(status: 500, body: Example.internalError),
    ])
    func aFailedUpdateLeavesTheItemAsItWas(reply: FakeReply) async throws {
        let store = makeStore(FakeTransport(
            .response(200, Example.items),
            .response(reply.status, reply.body)
        ))
        await store.load()
        let bread = try #require(store.items.last)

        await store.setBought(true, for: bread)

        #expect(store.items.last == bread)
        #expect(store.problem == .updateFailed)
        #expect(store.updatingIDs.isEmpty)
    }

    @Test func aMissingItemReloadsTheList() async throws {
        let transport = FakeTransport(
            .response(200, Example.items),
            .response(404, Example.itemNotFound),
            .response(200, Example.empty)
        )
        let store = makeStore(transport)
        await store.load()
        let bread = try #require(store.items.last)

        await store.setBought(true, for: bread)

        #expect(store.problem == .itemGone)
        #expect(store.items.isEmpty)
        #expect(transport.requests.map(\.httpMethod) == ["GET", "PATCH", "GET"])
    }
}

// MARK: - Deleting

private let onlyMilk = """
    {"items":[{"id":"3f2b8c1e-7a4d-4e59-9b06-5d1c2a8e7f30","name":"Milk","bought":true,"createdAt":"2026-12-29T08:46:00Z"}]}
    """

@MainActor
struct DeletingTests {
    @Test func sendsTheDeleteAndRemovesTheRowWithoutAMessage() async throws {
        let transport = FakeTransport(.response(200, Example.items), .response(204, ""))
        let store = makeStore(transport)
        await store.load()
        let bread = try #require(store.items.last)

        await store.delete(bread)

        #expect(store.items.map(\.name) == ["Milk"])
        #expect(store.problem == nil)
        #expect(store.updatingIDs.isEmpty)
        #expect(transport.requests.count == 2)
        let request = try #require(transport.requests.last)
        #expect(request.httpMethod == "DELETE")
        #expect(request.url?.absoluteString == "http://localhost:3000/v1/items/\(Example.breadID)")
        #expect(request.httpBody == nil)
        #expect(request.value(forHTTPHeaderField: "Content-Type") == nil)
    }

    @Test func theRowStaysAndAcceptsNoOtherActionWhilePending() async throws {
        let transport = FakeTransport(.response(200, Example.items), .held, .response(204, ""))
        let store = makeStore(transport)
        await store.load()
        let milk = try #require(store.items.first)
        let bread = try #require(store.items.last)

        let delete = Task { await store.delete(bread) }
        await transport.waitUntilHeld()
        #expect(store.items.map(\.name) == ["Milk", "Brown bread"])
        #expect(store.updatingIDs == [Example.breadID])
        await store.delete(bread)
        await store.setBought(true, for: bread)
        #expect(transport.requests.count == 2)

        // Other rows still work.
        await store.delete(milk)
        #expect(store.items.map(\.name) == ["Brown bread"])
        #expect(store.updatingIDs == [Example.breadID])

        await transport.release(204, "")
        await delete.value
        #expect(store.items.isEmpty)
        #expect(store.updatingIDs.isEmpty)
        #expect(transport.requests.map(\.httpMethod) == ["GET", "DELETE", "DELETE"])
    }

    @Test func aRowBeingMarkedCannotBeDeleted() async throws {
        let transport = FakeTransport(.response(200, Example.items), .held)
        let store = makeStore(transport)
        await store.load()
        let bread = try #require(store.items.last)

        let update = Task { await store.setBought(true, for: bread) }
        await transport.waitUntilHeld()
        await store.delete(bread)
        await transport.release(200, Example.bought)
        await update.value

        #expect(transport.requests.map(\.httpMethod) == ["GET", "PATCH"])
        #expect(store.items.count == 2)
    }

    @Test(arguments: [
        FakeReply(status: 400, body: Example.invalidID),
        FakeReply(status: 500, body: Example.internalError),
        FakeReply(status: 502, body: ""),
        FakeReply(status: 200, body: ""),
        // Not in the contract for DELETE, so it is an ordinary failure.
        FakeReply(status: 404, body: Example.itemNotFound),
    ])
    func aFailedDeleteKeepsTheRowAndSaysSo(reply: FakeReply) async throws {
        let transport = FakeTransport(
            .response(200, Example.items),
            .response(reply.status, reply.body)
        )
        let store = makeStore(transport)
        await store.load()
        let bread = try #require(store.items.last)

        await store.delete(bread)

        #expect(store.items.map(\.name) == ["Milk", "Brown bread"])
        #expect(store.problem == .deleteFailed)
        #expect(store.problem?.message == "Couldn't delete the item. Try again.")
        #expect(store.updatingIDs.isEmpty)
        #expect(transport.requests.count == 2)
    }

    @Test(arguments: [URLError.Code.timedOut, .cannotConnectToHost, .networkConnectionLost])
    func aDeleteWithNoResponseKeepsTheRowWhichCanBeUsedAgain(code: URLError.Code) async throws {
        let transport = FakeTransport(
            .response(200, Example.items),
            .failure(code),
            .response(204, "")
        )
        let store = makeStore(transport)
        await store.load()
        let bread = try #require(store.items.last)

        await store.delete(bread)

        #expect(store.items.count == 2)
        #expect(store.problem == .deleteFailed)
        #expect(store.updatingIDs.isEmpty)

        await store.delete(bread)
        #expect(store.items.map(\.name) == ["Milk"])
    }

    @Test func aListRequestedBeforeADeleteDoesNotBringTheItemBack() async throws {
        let transport = FakeTransport(
            .response(200, Example.items),
            .held,
            .response(204, ""),
            .response(200, onlyMilk)
        )
        let store = makeStore(transport)
        await store.load()
        let bread = try #require(store.items.last)

        let refresh = Task { await store.load() }
        await transport.waitUntilHeld()
        await store.delete(bread)
        await transport.release(200, Example.items)
        await refresh.value

        #expect(store.items.map(\.name) == ["Milk"])
        #expect(transport.requests.map(\.httpMethod) == ["GET", "GET", "DELETE", "GET"])
    }

    @Test func aStaleListIsDroppedEvenIfFetchingAgainFails() async throws {
        let transport = FakeTransport(
            .response(200, Example.items),
            .held,
            .response(204, ""),
            .response(500, Example.internalError)
        )
        let store = makeStore(transport)
        await store.load()
        let bread = try #require(store.items.last)

        let refresh = Task { await store.load() }
        await transport.waitUntilHeld()
        await store.delete(bread)
        await transport.release(200, Example.items)
        await refresh.value

        #expect(store.items.map(\.name) == ["Milk"])
        #expect(store.problem == .refreshFailed)
    }
}

// MARK: - Marking an item that someone else deleted

@MainActor
struct MarkingADeletedItemTests {
    @Test func removesTheRowAndSaysSoBeforeTheRefetchAnswers() async throws {
        let transport = FakeTransport(
            .response(200, Example.items),
            .response(404, Example.itemNotFound),
            .held
        )
        let store = makeStore(transport)
        await store.load()
        let bread = try #require(store.items.last)

        let update = Task { await store.setBought(true, for: bread) }
        await transport.waitUntilHeld()

        #expect(store.items.map(\.name) == ["Milk"])
        #expect(store.problem?.message == "That item is no longer on the list.")

        await transport.release(200, Example.empty)
        await update.value
        #expect(store.items.isEmpty)
        #expect(store.problem == .itemGone)
    }

    @Test(arguments: [
        FakeTransport.Reply.response(500, Example.internalError),
        .response(200, "not JSON"),
        .failure(.cannotConnectToHost),
    ])
    private func aFailedRefetchKeepsTheRowsAndOnlyThatMessage(refetch: FakeTransport.Reply) async throws {
        let transport = FakeTransport(
            .response(200, Example.items),
            .response(404, Example.itemNotFound),
            refetch
        )
        let store = makeStore(transport)
        await store.load()
        let bread = try #require(store.items.last)

        await store.setBought(true, for: bread)

        #expect(store.phase == .loaded)
        #expect(store.items.map(\.name) == ["Milk"])
        #expect(store.problem == .itemGone)
        #expect(transport.requests.count == 3)
    }

    @Test func aFailedRefetchShowsNothingOnceTheMessageIsDismissed() async throws {
        let transport = FakeTransport(
            .response(200, Example.items),
            .response(404, Example.itemNotFound),
            .held
        )
        let store = makeStore(transport)
        await store.load()
        let bread = try #require(store.items.last)

        let update = Task { await store.setBought(true, for: bread) }
        await transport.waitUntilHeld()
        store.problem = nil
        await transport.release(500, Example.internalError)
        await update.value

        #expect(store.problem == nil)
    }

    @Test func aListRequestedEarlierDoesNotBringTheItemBack() async throws {
        let transport = FakeTransport(
            .response(200, Example.items),
            .held,
            .response(404, Example.itemNotFound),
            // The refetch fails, so only the stale list could restore the row.
            .response(500, Example.internalError),
            .response(200, onlyMilk)
        )
        let store = makeStore(transport)
        await store.load()
        let bread = try #require(store.items.last)

        let refresh = Task { await store.load() }
        await transport.waitUntilHeld()
        await store.setBought(true, for: bread)
        await transport.release(200, Example.items)
        await refresh.value

        #expect(store.items.map(\.name) == ["Milk"])
        #expect(transport.requests.count == 5)
    }
}

// MARK: - Overlapping requests

@MainActor
struct OverlappingRequestTests {
    @Test func anEarlierRefreshThatFailsKeepsTheItemGoneMessage() async throws {
        let transport = FakeTransport(
            .response(200, Example.items),
            .held,
            .response(404, Example.itemNotFound),
            .response(200, onlyMilk)
        )
        let store = makeStore(transport)
        await store.load()
        let bread = try #require(store.items.last)

        let refresh = Task { await store.load() }
        await transport.waitUntilHeld()
        await store.setBought(true, for: bread)
        await transport.release(500, Example.internalError)
        await refresh.value

        #expect(store.problem == .itemGone)
        #expect(store.items.map(\.name) == ["Milk"])
    }

    @Test func aLateAddDoesNotBringBackADeletedItem() async throws {
        let transport = FakeTransport(
            .response(200, Example.empty),
            .held,
            .response(200, "{\"items\":[\(Example.added)]}"),
            .response(204, "")
        )
        let store = makeStore(transport)
        await store.load()
        store.draft = "Brown bread"

        let add = Task { await store.addDraft() }
        await transport.waitUntilHeld()
        await store.load()
        let bread = try #require(store.items.last)
        await store.delete(bread)
        await transport.release(201, Example.added)
        await add.value

        #expect(store.items.isEmpty)
        #expect(store.draft == "")
        #expect(store.problem == nil)
    }

    @Test func aLateAddDoesNotBringBackAnItemFoundToBeGone() async throws {
        let transport = FakeTransport(
            .response(200, Example.empty),
            .held,
            .response(200, "{\"items\":[\(Example.added)]}"),
            .response(404, Example.itemNotFound),
            .response(200, Example.empty)
        )
        let store = makeStore(transport)
        await store.load()
        store.draft = "Brown bread"

        let add = Task { await store.addDraft() }
        await transport.waitUntilHeld()
        await store.load()
        let bread = try #require(store.items.last)
        await store.setBought(true, for: bread)
        await transport.release(201, Example.added)
        await add.value

        #expect(store.items.isEmpty)
        #expect(store.draft == "")
        // The add succeeded, so the only message is the one about the mark.
        #expect(store.problem == .itemGone)
    }
}
