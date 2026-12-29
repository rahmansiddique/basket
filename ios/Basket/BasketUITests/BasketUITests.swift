//
//  BasketUITests.swift
//  BasketUITests
//
//  Created by Inam Ur Rahman on 29/12/2026.
//

import Testing
import XCUIAutomation

/// The swipe control. The app runs against its fake network layer.
///
/// Each test quits the app when it ends, because launching over a running copy
/// is unreliable.
@MainActor
@Suite(.serialized)
struct DeleteControlUITests {
    let app = XCUIApplication()

    // A row is one button nested in another in the element tree.
    private var row: XCUIElement { app.buttons["Brown bread"].firstMatch }
    private var milk: XCUIElement { app.buttons["Milk"].firstMatch }
    private var deleteButton: XCUIElement { app.buttons["Delete"].firstMatch }

    private func launch(writes: String) {
        app.launchEnvironment["BASKET_UI_TEST"] = writes
        app.launch()
        #expect(row.waitForExistence(timeout: 10))
    }

    @Test func swipingLeftThenTappingDeleteRemovesTheRowWithoutAsking() {
        launch(writes: "succeed")
        defer { app.terminate() }
        #expect(!deleteButton.exists)

        row.swipeLeft()
        #expect(deleteButton.waitForExistence(timeout: 5))
        #expect(row.exists)
        deleteButton.tap()

        #expect(row.waitForNonExistence(timeout: 5))
        #expect(milk.exists)
        #expect(!app.alerts.firstMatch.exists)
    }

    @Test func aFullSwipeDoesNotDelete() {
        launch(writes: "succeed")
        defer { app.terminate() }

        // From one edge of the screen to the other.
        let start = row.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5))
        let end = app.coordinate(withNormalizedOffset: .zero)
            .withOffset(CGVector(dx: 1, dy: row.frame.midY))
        start.press(forDuration: 0.05, thenDragTo: end)

        #expect(deleteButton.waitForExistence(timeout: 5))
        #expect(!row.waitForNonExistence(timeout: 2))
    }

    @Test func aFailedDeleteKeepsTheRowUsableAndSaysSo() {
        launch(writes: "fail")
        defer { app.terminate() }

        row.swipeLeft()
        deleteButton.tap()

        let alert = app.alerts.firstMatch
        #expect(alert.waitForExistence(timeout: 5))
        #expect(alert.staticTexts["Couldn't delete the item. Try again."].exists)
        alert.buttons["OK"].tap()
        #expect(row.exists)
        row.swipeLeft()
        #expect(deleteButton.waitForExistence(timeout: 5))
    }

    @Test func aPendingDeleteKeepsTheRowAndOffersNoOtherAction() {
        launch(writes: "hang")
        defer { app.terminate() }

        row.swipeLeft()
        deleteButton.tap()

        #expect(!row.waitForNonExistence(timeout: 2))
        #expect(deleteButton.waitForNonExistence(timeout: 5))
        row.swipeLeft()
        #expect(!deleteButton.waitForExistence(timeout: 2))

        // Other rows still work.
        milk.swipeLeft()
        #expect(deleteButton.waitForExistence(timeout: 5))
    }

    @Test func aPendingMarkOffersNoDelete() {
        launch(writes: "hang")
        defer { app.terminate() }

        row.tap()
        row.swipeLeft()

        #expect(!deleteButton.waitForExistence(timeout: 2))
    }
}
