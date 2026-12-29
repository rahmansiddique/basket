import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  addItem,
  ApiError,
  deleteItem,
  listItems,
  setBought,
  type Item,
} from './api'

type LoadState = 'loading' | 'error' | 'ready'

/** A change to the list that the server has confirmed. */
type Change = (items: Item[]) => Item[]

const remove =
  (id: string): Change =>
  (items) =>
    items.filter((item) => item.id !== id)

// The contract says to act on the error code and never display its message.
function errorCode(error: unknown) {
  return error instanceof ApiError ? error.code : undefined
}

export function App() {
  const [loadState, setLoadState] = useState<LoadState>('loading')
  const [items, setItems] = useState<Item[]>([])
  const [attempt, setAttempt] = useState(0)

  const [name, setName] = useState('')
  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState<string>()

  // Rows with a mark or a delete pending, and the last failure on each row.
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  const [rowErrors, setRowErrors] = useState<
    Readonly<Record<string, string | undefined>>
  >({})
  const [itemGone, setItemGone] = useState(false)

  // The changes confirmed since the latest refetch was sent, if it is pending.
  const sinceRefetch = useRef<Change[]>(undefined)

  function apply(change: Change) {
    sinceRefetch.current?.push(change)
    setItems(change)
  }

  // The response may predate changes made while it was pending, so they are
  // applied to it again. This keeps deleted items from coming back.
  async function refetch() {
    const changes: Change[] = []
    sinceRefetch.current = changes
    try {
      const loaded = await listItems()
      // A later refetch replaces this one.
      if (sinceRefetch.current !== changes) return
      setItems(changes.reduce((list, change) => change(list), loaded))
    } catch {
      // The spec keeps the rows as they are and shows no further error.
    }
    if (sinceRefetch.current === changes) sinceRefetch.current = undefined
  }

  useEffect(() => {
    let ignore = false
    setLoadState('loading')
    listItems().then(
      (loaded) => {
        if (ignore) return
        setItems(loaded)
        setLoadState('ready')
      },
      () => {
        if (!ignore) setLoadState('error')
      },
    )
    return () => {
      ignore = true
    }
  }, [attempt])

  async function handleAdd(event: FormEvent) {
    event.preventDefault()
    if (adding) return
    setAdding(true)
    setAddError(undefined)
    try {
      const added = await addItem(name)
      // The list is oldest first, so a new item goes at the end.
      apply((current) =>
        current.some((item) => item.id === added.id)
          ? current
          : [...current, added],
      )
      setName('')
    } catch (error) {
      setAddError(
        errorCode(error) === 'invalid_name'
          ? 'Enter a name of 1 to 100 characters.'
          : 'Could not add the item. Try again.',
      )
    } finally {
      setAdding(false)
    }
  }

  /** Runs one request for a row, which accepts no other until it settles. */
  async function withRow(item: Item, action: () => Promise<void>) {
    if (pending.has(item.id)) return
    setPending((current) => new Set(current).add(item.id))
    setRowErrors((current) => ({ ...current, [item.id]: undefined }))
    try {
      await action()
    } finally {
      setPending((current) => {
        const next = new Set(current)
        next.delete(item.id)
        return next
      })
    }
  }

  function setRowError(id: string, message: string) {
    setRowErrors((current) => ({ ...current, [id]: message }))
  }

  function handleToggle(item: Item) {
    return withRow(item, async () => {
      try {
        const updated = await setBought(item.id, !item.bought)
        apply((current) =>
          current.map((other) => (other.id === item.id ? updated : other)),
        )
      } catch (error) {
        if (errorCode(error) === 'item_not_found') {
          apply(remove(item.id))
          setItemGone(true)
          void refetch()
        } else {
          setRowError(item.id, `Could not update ${item.name}. Try again.`)
        }
      }
    })
  }

  function handleDelete(item: Item) {
    return withRow(item, async () => {
      try {
        await deleteItem(item.id)
        apply(remove(item.id))
      } catch {
        setRowError(item.id, `Could not delete ${item.name}. Try again.`)
      }
    })
  }

  return (
    <main>
      <h1>Basket</h1>

      {loadState === 'loading' && <p role="status">Loading the list...</p>}

      {loadState === 'error' && (
        <div role="alert">
          <p>Could not load the list.</p>
          <button type="button" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}

      {loadState === 'ready' && (
        <>
          {/* No maxLength: it counts UTF-16 units, the API counts code points. */}
          <form onSubmit={handleAdd}>
            <label htmlFor="new-item">Item name</label>
            <div className="add-row">
              <input
                id="new-item"
                type="text"
                autoComplete="off"
                value={name}
                readOnly={adding}
                onChange={(event) => setName(event.target.value)}
              />
              <button type="submit" disabled={adding}>
                {adding ? 'Adding...' : 'Add'}
              </button>
            </div>
            {addError && <p role="alert">{addError}</p>}
          </form>

          {itemGone && <p role="alert">That item is no longer on the list.</p>}

          {items.length === 0 ? (
            <p>The list is empty.</p>
          ) : (
            <ul aria-label="Shopping list">
              {items.map((item) => (
                <li key={item.id}>
                  <label className={item.bought ? 'bought' : undefined}>
                    <input
                      type="checkbox"
                      checked={item.bought}
                      // Not `disabled`, which would drop keyboard focus.
                      aria-disabled={pending.has(item.id)}
                      onChange={() => handleToggle(item)}
                    />
                    <span>{item.name}</span>
                  </label>
                  <button
                    type="button"
                    aria-label={`Delete ${item.name}`}
                    aria-disabled={pending.has(item.id)}
                    onClick={() => handleDelete(item)}
                  >
                    Delete
                  </button>
                  {rowErrors[item.id] && (
                    <p role="alert">{rowErrors[item.id]}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </main>
  )
}
