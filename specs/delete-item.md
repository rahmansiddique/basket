# Delete an item

Anyone can delete an item from the shared list, on web and iOS. Deletion is
permanent, with no undo. The API is defined in `contract/openapi.yaml`; this
file covers the decisions behind it and how both apps behave.

## API

- `DELETE /v1/items/{id}` returns `204` with no body.
- It returns the same `204` if no item has that ID, whether it was already
  deleted or never existed. Retrying is safe.
- A malformed ID returns `400 invalid_request`. An unexpected failure returns
  `500 internal_error`.
- Any request body is ignored.

## Both apps

Web and iOS behave the same, apart from the control used to delete.

- **Control, web:** a visible Delete button on each row. Its accessible name
  includes the item, such as "Delete Bread".
- **Control, iOS:** swipe left, then tap Delete. Full swipe is off.
- **Confirmation:** none.
- **Pending:** the row stays until the server confirms. While a delete or a
  mark is pending, that row accepts no other action. Other rows still work.
- **Success:** the row disappears, with no message. This includes an item
  that someone else had already deleted.
- **Failure, including no response:** the row stays and can be used again.
  The app shows a message in its existing style:
  - Web: "Could not delete Bread. Try again.", with the item's name.
  - iOS: "Couldn't delete the item. Try again."
- **Stale responses:** a list requested before a delete succeeded must not
  bring the deleted item back.

### Marking an item that someone else deleted

When `PATCH` returns `404 item_not_found`, both apps:

1. Remove the row.
2. Show exactly: "That item is no longer on the list."
3. Refetch the list. If that fails, keep the remaining rows and this message,
   and show no other error.

### Web only

- **Clearing the message:** "That item is no longer on the list." stays until
  the person next adds, marks or deletes an item, and clears when that action
  starts. On iOS it is an alert, closed with OK.
- **Focus after a delete:** when a row disappears after a delete and its
  Delete button had focus, focus moves to the next row's Delete button. If
  there is no next row, it moves to the previous row's, and if the list is now
  empty, to the item name field. If focus was elsewhere, it does not move.

## Not included

Live updates. Other people's deletions appear on the next load or refetch, or
when someone acts on the item.

## Tests

Every behaviour above needs a test. Only these existing tests may change:

1. `api/test/items.test.js`, "unsupported methods get an empty 405 with
   Allow": the item check uses `PUT` instead of `DELETE`, and expects
   `Allow: PATCH, DELETE`. The `DELETE /items` check stays as it is.
2. `web/src/App.test.tsx`, "says when the item was not found": expects the
   behaviour in "Marking an item that someone else deleted" instead of the
   "Reload the page" message and the row remaining.
3. `web/src/App.test.tsx`, the `rowNames()` helper: reads the row's `label`
   instead of the whole row, which now includes the Delete button. Assertions
   that use it stay as they are.

If any other existing test needs to change, stop and report it.
