import { useEffect, useState, type FormEvent } from 'react'
import { addItem, ApiError, listItems, setBought, type Item } from './api'

type LoadState = 'loading' | 'error' | 'ready'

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

  const [updating, setUpdating] = useState<ReadonlySet<string>>(new Set())
  const [updateErrors, setUpdateErrors] = useState<
    Readonly<Record<string, string | undefined>>
  >({})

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
      setItems((current) => [...current, added])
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

  async function handleToggle(item: Item) {
    if (updating.has(item.id)) return
    setUpdating((current) => new Set(current).add(item.id))
    setUpdateErrors((current) => ({ ...current, [item.id]: undefined }))
    try {
      const updated = await setBought(item.id, !item.bought)
      setItems((current) =>
        current.map((other) => (other.id === item.id ? updated : other)),
      )
    } catch (error) {
      setUpdateErrors((current) => ({
        ...current,
        [item.id]:
          errorCode(error) === 'item_not_found'
            ? `${item.name} was not found. Reload the page to see the current list.`
            : `Could not update ${item.name}. Try again.`,
      }))
    } finally {
      setUpdating((current) => {
        const next = new Set(current)
        next.delete(item.id)
        return next
      })
    }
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
                      aria-disabled={updating.has(item.id)}
                      onChange={() => handleToggle(item)}
                    />
                    <span>{item.name}</span>
                  </label>
                  {updateErrors[item.id] && (
                    <p role="alert">{updateErrors[item.id]}</p>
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
