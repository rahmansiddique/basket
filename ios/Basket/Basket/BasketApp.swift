//
//  BasketApp.swift
//  Basket
//
//  Created by Inam Ur Rahman on 29/12/2026.
//

import SwiftUI

@main
struct BasketApp: App {
    @State private var store = ListStore(api: BasketAPI(transport: Self.transport))

    private static var transport: any HTTPTransport {
        #if DEBUG
        if let fake = UITestTransport.fromEnvironment {
            return fake
        }
        #endif
        return URLSession.shared
    }

    var body: some Scene {
        WindowGroup {
            ContentView(store: store)
        }
    }
}
