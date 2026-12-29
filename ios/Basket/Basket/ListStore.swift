import Foundation
import Observation

@Observable
final class ListStore {
    enum Phase: Equatable {
        case loading
        case loaded
        case failed
    }

    enum Problem: Equatable {
        case refreshFailed
        case invalidName
        case addFailed
        /// No usable answer, so the item may or may not have been added.
        case addUnconfirmed
        case updateFailed
        case itemGone
        case deleteFailed

        var message: String {
            switch self {
            case .refreshFailed: "Couldn't refresh the list."
            case .invalidName: "Names must be 1 to 100 characters."
            case .addFailed: "Couldn't add the item. Try again."
            case .addUnconfirmed: "Couldn't confirm the item was added. Pull to refresh before trying again."
            case .updateFailed: "Couldn't update the item. Try again."
            case .itemGone: "That item is no longer on the list."
            case .deleteFailed: "Couldn't delete the item. Try again."
            }
        }
    }

    private(set) var phase = Phase.loading
    private(set) var items: [Item] = []
    private(set) var isAdding = false
    /// Items with a mark or a delete in progress. They accept no other action.
    private(set) var updatingIDs: Set<String> = []
    var problem: Problem?
    /// The name being typed.
    var draft = ""

    /// Counts successful changes, to spot a list fetched before one of them.
    private var revision = 0
    /// IDs removed while an add is pending, in case it answers with one of them.
    private var removedWhileAdding: Set<String> = []
    private let api: BasketAPI

    init(api: BasketAPI) {
        self.api = api
    }

    /// Only a pre-check for an empty field. The server decides what is valid.
    var canAdd: Bool {
        !isAdding && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    func load() async {
        await load(reportingFailedRefresh: true)
    }

    private func load(reportingFailedRefresh: Bool) async {
        if phase != .loaded {
            phase = .loading
        }
        do {
            var fetched: [Item]
            var startRevision: Int
            repeat {
                startRevision = revision
                fetched = try await api.listItems()
            } while startRevision != revision
            items = fetched
            phase = .loaded
        } catch where Self.isCancellation(error) {
            return
        } catch {
            if phase != .loaded {
                phase = .failed
            } else if reportingFailedRefresh && problem != .itemGone {
                // A refresh that overlapped a mark must not hide that message.
                problem = .refreshFailed
            }
        }
    }

    func addDraft() async {
        guard canAdd else { return }
        let name = draft
        isAdding = true
        defer {
            isAdding = false
            removedWhileAdding = []
        }
        do {
            let item = try await api.addItem(name: name)
            revision += 1
            // A new item is the newest, so it goes last.
            if !removedWhileAdding.contains(item.id), !replace(item) {
                items.append(item)
            }
            if draft == name {
                draft = ""
            }
        } catch APIError.server(_, code: "invalid_name") {
            problem = .invalidName
        } catch APIError.server {
            problem = .addFailed
        } catch {
            problem = .addUnconfirmed
        }
    }

    func setBought(_ bought: Bool, for item: Item) async {
        guard !updatingIDs.contains(item.id) else { return }
        updatingIDs.insert(item.id)
        defer { updatingIDs.remove(item.id) }
        do {
            let updated = try await api.updateItem(id: item.id, bought: bought)
            revision += 1
            _ = replace(updated)
        } catch APIError.server(status: 404, code: "item_not_found") {
            remove(item.id)
            problem = .itemGone
            // The message above is the only one shown, even if this fails.
            await load(reportingFailedRefresh: false)
        } catch {
            problem = .updateFailed
        }
    }

    /// The item stays in the list until the server confirms.
    func delete(_ item: Item) async {
        guard !updatingIDs.contains(item.id) else { return }
        updatingIDs.insert(item.id)
        defer { updatingIDs.remove(item.id) }
        do {
            try await api.deleteItem(id: item.id)
            remove(item.id)
        } catch {
            problem = .deleteFailed
        }
    }

    private func remove(_ id: String) {
        // A list requested before now may still hold the item.
        revision += 1
        if isAdding {
            removedWhileAdding.insert(id)
        }
        items.removeAll { $0.id == id }
    }

    private func replace(_ item: Item) -> Bool {
        guard let index = items.firstIndex(where: { $0.id == item.id }) else { return false }
        items[index] = item
        return true
    }

    private static func isCancellation(_ error: any Error) -> Bool {
        error is CancellationError || (error as? URLError)?.code == .cancelled
    }
}
