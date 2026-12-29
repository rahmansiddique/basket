//
//  ContentView.swift
//  Basket
//
//  Created by Inam Ur Rahman on 29/12/2026.
//

import SwiftUI

struct ContentView: View {
    @Bindable var store: ListStore

    var body: some View {
        NavigationStack {
            content
                .navigationTitle("Basket")
        }
        .task { await store.load() }
        .alert(
            "Something went wrong",
            isPresented: Binding(
                get: { store.problem != nil },
                set: { if !$0 { store.problem = nil } }
            ),
            presenting: store.problem
        ) { _ in
            Button("OK", role: .cancel) {}
        } message: { problem in
            Text(problem.message)
        }
    }

    @ViewBuilder
    private var content: some View {
        switch store.phase {
        case .loading:
            ProgressView("Loading list")
        case .failed:
            ContentUnavailableView {
                Label("Couldn't load the list", systemImage: "wifi.exclamationmark")
            } description: {
                Text("Check that the server is running, then try again.")
            } actions: {
                Button("Try Again") {
                    Task { await store.load() }
                }
                .buttonStyle(.borderedProminent)
            }
        case .loaded:
            list
        }
    }

    private var list: some View {
        List(store.items) { item in
            let isPending = store.updatingIDs.contains(item.id)
            ItemRow(item: item, isUpdating: isPending) {
                Task { await store.setBought(!item.bought, for: item) }
            }
            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                if !isPending {
                    // Not the destructive role, which animates the row away
                    // before the server has confirmed.
                    Button("Delete") {
                        Task { await store.delete(item) }
                    }
                    .tint(.red)
                }
            }
        }
        .refreshable { await store.load() }
        .overlay {
            if store.items.isEmpty {
                ContentUnavailableView(
                    "Your list is empty",
                    systemImage: "basket",
                    description: Text("Add an item below.")
                )
                // Lets the pull-to-refresh gesture reach the list underneath.
                .allowsHitTesting(false)
            }
        }
        .safeAreaInset(edge: .bottom) { addBar }
    }

    private var addBar: some View {
        HStack {
            TextField("Item name", text: $store.draft)
                .submitLabel(.done)
                .onSubmit(add)
                .padding(.horizontal)
                .padding(.vertical, 12)
                .glassEffect()
            Button("Add", action: add)
                .buttonStyle(.glassProminent)
                .controlSize(.large)
                .disabled(!store.canAdd)
        }
        .padding()
    }

    private func add() {
        Task { await store.addDraft() }
    }
}

private struct ItemRow: View {
    let item: Item
    let isUpdating: Bool
    let toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            HStack {
                Image(systemName: item.bought ? "checkmark.circle.fill" : "circle")
                    .imageScale(.large)
                    .foregroundStyle(item.bought ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
                Text(item.name)
                    .strikethrough(item.bought)
                    .foregroundStyle(item.bought ? .secondary : .primary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if isUpdating {
                    ProgressView()
                }
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(isUpdating)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(item.name)
        .accessibilityValue(item.bought ? "Bought" : "Not bought")
        .accessibilityHint(item.bought ? "Marks as not bought" : "Marks as bought")
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(.default, toggle)
    }
}

#Preview {
    ContentView(store: ListStore(api: BasketAPI(transport: URLSession.shared)))
}
