import SwiftUI
import Testing
import UIKit
@testable import Basket

/// What VoiceOver is given for each row, read from the real view.
///
/// SwiftUI builds this only while an accessibility client is active, and UI
/// tests cannot read a row's actions. So these tests switch on the simulator's
/// accessibility automation with a private function. It is test code only.
@MainActor
@Suite(.serialized)
struct VoiceOverTests {
    @Test func deleteIsAnActionOnEachRowAndDeletes() async throws {
        try await withRows(writes: .succeed) { store, rows in
            let bread = try #require(rows()["Brown bread"])
            let actions = bread.accessibilityCustomActions ?? []
            #expect(actions.map(\.name) == ["Delete"])
            #expect(rows()["Milk"]?.accessibilityCustomActions?.map(\.name) == ["Delete"])

            let delete = try #require(actions.first)
            if let handler = delete.actionHandler {
                _ = handler(delete)
            } else {
                _ = (delete.target as? NSObject)?.perform(delete.selector, with: delete)
            }

            try await wait { store.items.map(\.name) == ["Milk"] }
        }
    }

    @Test func aPendingRowOffersNoDeleteAction() async throws {
        try await withRows(writes: .hang) { store, rows in
            let bread = try #require(store.items.last)
            let delete = Task { await store.delete(bread) }
            defer { delete.cancel() }

            try await wait {
                rows()["Brown bread"]?.accessibilityCustomActions?.isEmpty ?? true
            }
            #expect(rows()["Brown bread"] != nil)
            #expect(rows()["Milk"]?.accessibilityCustomActions?.map(\.name) == ["Delete"])
        }
    }

    private typealias Rows = @MainActor () -> [String: NSObject]

    /// Shows the list in a window and passes on its accessibility elements,
    /// keyed by label.
    private func withRows(
        writes: UITestTransport.Writes,
        _ body: (ListStore, Rows) async throws -> Void
    ) async throws {
        let library = dlopen("/usr/lib/libAccessibility.dylib", RTLD_NOW)
        typealias Getter = @convention(c) () -> Int32
        typealias Setter = @convention(c) (Int32) -> Void
        let isEnabled = unsafeBitCast(
            try #require(dlsym(library, "_AXSAutomationEnabled")), to: Getter.self
        )
        let setEnabled = unsafeBitCast(
            try #require(dlsym(library, "_AXSSetAutomationEnabled")), to: Setter.self
        )
        let wasEnabled = isEnabled()
        setEnabled(1)
        defer { setEnabled(wasEnabled) }

        let store = ListStore(api: BasketAPI(transport: UITestTransport(writes: writes)))
        await store.load()
        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: ContentView(store: store))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }

        let rows: Rows = {
            var found: [String: NSObject] = [:]
            @MainActor func walk(_ object: NSObject) {
                if object.isAccessibilityElement, let label = object.accessibilityLabel {
                    found[label] = object
                }
                var children = object.accessibilityElements as? [NSObject] ?? []
                if children.isEmpty, let view = object as? UIView {
                    children = view.subviews
                }
                children.forEach(walk)
            }
            walk(window)
            return found
        }
        try await wait { rows()["Brown bread"] != nil && rows()["Milk"] != nil }
        try await body(store, rows)
    }

    /// Waits up to five seconds for the view to catch up.
    private func wait(until condition: () -> Bool) async throws {
        for _ in 0..<100 where !condition() {
            try await Task.sleep(for: .milliseconds(50))
        }
        try #require(condition())
    }
}
