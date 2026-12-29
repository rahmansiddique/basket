import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import * as examples from './test/examples'

const fakeFetch = vi.fn<typeof fetch>()

beforeEach(() => {
  // Any request a test did not queue fails.
  fakeFetch.mockReset().mockRejectedValue(new Error('Unexpected request'))
  vi.stubGlobal('fetch', fakeFetch)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function respond(status: number, body: unknown) {
  fakeFetch.mockResolvedValueOnce(json(status, body))
}

/** Queues a response that the test sends when it chooses. */
function respondLater() {
  let send!: (status: number, body: unknown) => void
  fakeFetch.mockReturnValueOnce(
    new Promise((resolve) => {
      send = (status, body) => resolve(json(status, body))
    }),
  )
  return send
}

function sentRequest(index: number) {
  const [url, init] = fakeFetch.mock.calls[index]
  return {
    url,
    method: init?.method ?? 'GET',
    contentType: new Headers(init?.headers).get('Content-Type'),
    body: init?.body ? JSON.parse(init.body as string) : undefined,
  }
}

async function renderWith(list: unknown) {
  respond(200, list)
  render(<App />)
  await screen.findByRole('textbox', { name: 'Item name' })
  return userEvent.setup()
}

const nameInput = () => screen.getByRole('textbox', { name: 'Item name' })
const addButton = () => screen.getByRole('button', { name: /^Add/ })
const checkbox = (name: string) =>
  screen.getByRole<HTMLInputElement>('checkbox', { name })
const rowNames = () =>
  within(screen.getByRole('list', { name: 'Shopping list' }))
    .getAllByRole('listitem')
    .map((row) => row.querySelector('label')?.textContent)

describe('loading the list', () => {
  it('shows a loading state until the list arrives', async () => {
    const send = respondLater()
    render(<App />)

    expect(screen.getByRole('status').textContent).toBe('Loading the list...')
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByText('The list is empty.')).toBeNull()

    send(200, examples.itemList)
    await screen.findByRole('list', { name: 'Shopping list' })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('shows the items in the order received, with their bought state', async () => {
    await renderWith(examples.itemList)

    expect(sentRequest(0)).toMatchObject({ url: '/v1/items', method: 'GET' })
    expect(rowNames()).toEqual(['Milk', 'Brown bread'])
    expect(checkbox('Milk').checked).toBe(true)
    expect(checkbox('Brown bread').checked).toBe(false)
  })

  it('shows an empty state', async () => {
    await renderWith(examples.emptyList)

    expect(screen.getByText('The list is empty.')).toBeTruthy()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('ignores unknown fields in the response', async () => {
    await renderWith({
      items: [{ ...examples.milk, note: 'new' }],
      total: 1,
    })

    expect(rowNames()).toEqual(['Milk'])
  })

  it('shows an error without the server message, and can try again', async () => {
    respond(500, examples.internalError)
    render(<App />)
    const user = userEvent.setup()

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Could not load the list.')
    expect(screen.queryByText('Internal server error')).toBeNull()
    expect(screen.queryByText('The list is empty.')).toBeNull()

    respond(200, examples.itemList)
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    await screen.findByRole('list', { name: 'Shopping list' })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows an error when the request itself fails', async () => {
    fakeFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    render(<App />)

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Could not load the list.')
  })
})

describe('adding an item', () => {
  it('sends the name and adds the returned item', async () => {
    const user = await renderWith(examples.emptyList)
    respond(201, examples.brownBread)

    await user.type(nameInput(), examples.newItem.name)
    await user.click(addButton())

    await screen.findByRole('checkbox', { name: 'Brown bread' })
    expect(sentRequest(1)).toEqual({
      url: '/v1/items',
      method: 'POST',
      contentType: 'application/json',
      body: examples.newItem,
    })
    expect(checkbox('Brown bread').checked).toBe(false)
    expect((nameInput() as HTMLInputElement).value).toBe('')
    expect(screen.queryByText('The list is empty.')).toBeNull()
  })

  it('puts the new item at the end', async () => {
    const user = await renderWith({ items: [examples.milk] })
    respond(201, examples.brownBread)

    await user.type(nameInput(), 'Brown bread{Enter}')

    await screen.findByRole('checkbox', { name: 'Brown bread' })
    expect(rowNames()).toEqual(['Milk', 'Brown bread'])
  })

  it('cannot be submitted twice while the request is pending', async () => {
    const user = await renderWith(examples.emptyList)
    const send = respondLater()

    await user.type(nameInput(), 'Brown bread{Enter}')
    await user.type(nameInput(), '{Enter}')

    expect((addButton() as HTMLButtonElement).disabled).toBe(true)
    expect(fakeFetch).toHaveBeenCalledTimes(2)

    send(201, examples.brownBread)
    await screen.findByRole('checkbox', { name: 'Brown bread' })
    expect((addButton() as HTMLButtonElement).disabled).toBe(false)
  })

  it('reports an invalid name and keeps what was typed', async () => {
    const user = await renderWith(examples.emptyList)
    respond(400, examples.invalidName)

    await user.type(nameInput(), '   {Enter}')

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Enter a name of 1 to 100 characters.')
    // The server does the trimming and decides what is valid.
    expect(sentRequest(1).body).toEqual({ name: '   ' })
    expect((nameInput() as HTMLInputElement).value).toBe('   ')
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('reports a server error, then clears it on a successful retry', async () => {
    const user = await renderWith(examples.emptyList)
    respond(500, examples.internalError)

    await user.type(nameInput(), 'Brown bread{Enter}')

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Could not add the item. Try again.')

    respond(201, examples.brownBread)
    await user.click(addButton())

    await screen.findByRole('checkbox', { name: 'Brown bread' })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('marking an item', () => {
  it('marks an item bought, then not bought', async () => {
    const user = await renderWith(examples.itemList)
    const url = `/v1/items/${examples.brownBread.id}`

    respond(200, examples.brownBreadBought)
    await user.click(checkbox('Brown bread'))

    await vi.waitFor(() => expect(checkbox('Brown bread').checked).toBe(true))
    expect(sentRequest(1)).toEqual({
      url,
      method: 'PATCH',
      contentType: 'application/json',
      body: examples.markBought,
    })

    respond(200, examples.brownBread)
    await user.click(checkbox('Brown bread'))

    await vi.waitFor(() => expect(checkbox('Brown bread').checked).toBe(false))
    expect(sentRequest(2)).toEqual({
      url,
      method: 'PATCH',
      contentType: 'application/json',
      body: examples.markNotBought,
    })
    expect(checkbox('Milk').checked).toBe(true)
    expect(rowNames()).toEqual(['Milk', 'Brown bread'])
  })

  it('ignores further clicks while the request is pending', async () => {
    const user = await renderWith(examples.itemList)
    const send = respondLater()

    await user.click(checkbox('Brown bread'))
    await user.click(checkbox('Brown bread'))

    expect(checkbox('Brown bread').getAttribute('aria-disabled')).toBe('true')
    expect(checkbox('Brown bread').checked).toBe(false)
    expect(fakeFetch).toHaveBeenCalledTimes(2)

    send(200, examples.brownBreadBought)
    await vi.waitFor(() => expect(checkbox('Brown bread').checked).toBe(true))
    expect(checkbox('Brown bread').getAttribute('aria-disabled')).toBe('false')
  })

  it('leaves the item unchanged when the update fails', async () => {
    const user = await renderWith(examples.itemList)
    respond(500, examples.internalError)

    await user.click(checkbox('Brown bread'))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Could not update Brown bread. Try again.')
    expect(checkbox('Brown bread').checked).toBe(false)
  })

  it('says when the item was not found', async () => {
    const user = await renderWith(examples.itemList)
    respond(404, examples.itemNotFound)
    const sendList = respondLater()

    await user.click(checkbox('Brown bread'))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('That item is no longer on the list.')
    // The row goes before the refetch answers.
    expect(itemNames()).toEqual(['Milk'])
    expect(sentRequest(2)).toMatchObject({ url: '/v1/items', method: 'GET' })

    sendList(200, { items: [examples.milk, eggs] })
    await screen.findByRole('checkbox', { name: 'Eggs' })
    expect(itemNames()).toEqual(['Milk', 'Eggs'])
    expect(screen.getByRole('alert').textContent).toBe(
      'That item is no longer on the list.',
    )
  })
})

// Made up, for lists that differ from the contract's examples.
const eggs = {
  id: '0d9b7f4e-2a61-4c38-b5e9-8f13c6a2d470',
  name: 'Eggs',
  bought: false,
  createdAt: '2026-12-29T08:50:00Z',
}

/** Item names only, leaving out each row's Delete button and messages. */
const itemNames = () =>
  screen
    .queryAllByRole('checkbox')
    .map((box) => box.closest('label')?.textContent)

const deleteButton = (name: string) =>
  screen.getByRole('button', { name: `Delete ${name}` })

function respondDeleted() {
  fakeFetch.mockResolvedValueOnce(new Response(null, { status: 204 }))
}

function deleteLater() {
  let send!: () => void
  fakeFetch.mockReturnValueOnce(
    new Promise((resolve) => {
      send = () => resolve(new Response(null, { status: 204 }))
    }),
  )
  return send
}

const isDisabled = (element: HTMLElement) =>
  element.getAttribute('aria-disabled') === 'true'

describe('deleting an item', () => {
  it('has a visible Delete button on each row, named after the item', async () => {
    await renderWith(examples.itemList)

    expect(deleteButton('Milk').textContent).toBe('Delete')
    expect(deleteButton('Brown bread').textContent).toBe('Delete')
  })

  it('removes the row with no confirmation and no message', async () => {
    const user = await renderWith(examples.itemList)
    respondDeleted()

    await user.click(deleteButton('Brown bread'))

    await vi.waitFor(() => expect(itemNames()).toEqual(['Milk']))
    expect(sentRequest(1)).toEqual({
      url: `/v1/items/${examples.brownBread.id}`,
      method: 'DELETE',
      contentType: null,
      body: undefined,
    })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
    expect(fakeFetch).toHaveBeenCalledTimes(2)
  })

  it('shows the empty state after the last item is deleted', async () => {
    const user = await renderWith({ items: [examples.milk] })
    respondDeleted()

    await user.click(deleteButton('Milk'))

    expect(await screen.findByText('The list is empty.')).toBeTruthy()
  })

  it('keeps the row, locked, while pending', async () => {
    const user = await renderWith(examples.itemList)
    const send = deleteLater()

    await user.click(deleteButton('Brown bread'))
    await user.click(deleteButton('Brown bread'))
    await user.click(checkbox('Brown bread'))

    expect(itemNames()).toEqual(['Milk', 'Brown bread'])
    expect(isDisabled(deleteButton('Brown bread'))).toBe(true)
    expect(isDisabled(checkbox('Brown bread'))).toBe(true)
    expect(checkbox('Brown bread').checked).toBe(false)
    expect(fakeFetch).toHaveBeenCalledTimes(2)

    send()
    await vi.waitFor(() => expect(itemNames()).toEqual(['Milk']))
  })

  it('cannot delete a row while a mark is pending', async () => {
    const user = await renderWith(examples.itemList)
    const send = respondLater()

    await user.click(checkbox('Brown bread'))
    await user.click(deleteButton('Brown bread'))

    expect(isDisabled(deleteButton('Brown bread'))).toBe(true)
    expect(fakeFetch).toHaveBeenCalledTimes(2)

    send(200, examples.brownBreadBought)
    await vi.waitFor(() =>
      expect(isDisabled(deleteButton('Brown bread'))).toBe(false),
    )
  })

  it('leaves other rows usable while pending', async () => {
    const user = await renderWith(examples.itemList)
    const send = deleteLater()
    respond(200, { ...examples.milk, bought: false })

    await user.click(deleteButton('Brown bread'))
    expect(isDisabled(deleteButton('Milk'))).toBe(false)
    await user.click(checkbox('Milk'))

    await vi.waitFor(() => expect(checkbox('Milk').checked).toBe(false))
    respondDeleted()
    await user.click(deleteButton('Milk'))
    await vi.waitFor(() => expect(itemNames()).toEqual(['Brown bread']))

    send()
    await screen.findByText('The list is empty.')
  })

  it.each([
    ['500', () => respond(500, examples.internalError)],
    ['400', () => respond(400, examples.invalidId)],
    [
      'no response',
      () => fakeFetch.mockRejectedValueOnce(new TypeError('Failed to fetch')),
    ],
  ])('keeps a usable row after a failure (%s)', async (_, fail) => {
    const user = await renderWith(examples.itemList)
    fail()

    await user.click(deleteButton('Brown bread'))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Could not delete Brown bread. Try again.')
    expect(itemNames()).toEqual(['Milk', 'Brown bread'])
    expect(isDisabled(deleteButton('Brown bread'))).toBe(false)
    expect(isDisabled(checkbox('Brown bread'))).toBe(false)

    respondDeleted()
    await user.click(deleteButton('Brown bread'))

    await vi.waitFor(() => expect(itemNames()).toEqual(['Milk']))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('marking an item that someone else deleted', () => {
  /** Marks Brown bread, gets a 404, and leaves the refetch unanswered. */
  async function markDeleted(list: unknown = examples.itemList) {
    const user = await renderWith(list)
    respond(404, examples.itemNotFound)
    const sendList = respondLater()
    await user.click(checkbox('Brown bread'))
    await screen.findByText('That item is no longer on the list.')
    return { user, sendList }
  }

  it.each([
    [
      'a server error',
      () => respond(500, examples.internalError),
    ],
    [
      'no response',
      () => fakeFetch.mockRejectedValueOnce(new TypeError('Failed to fetch')),
    ],
  ])('keeps the other rows if the refetch gets %s', async (_, fail) => {
    const user = await renderWith(examples.itemList)
    respond(404, examples.itemNotFound)
    fail()

    await user.click(checkbox('Brown bread'))
    await screen.findByText('That item is no longer on the list.')
    await vi.waitFor(() => expect(fakeFetch).toHaveBeenCalledTimes(3))
    // Let the failure be handled.
    await new Promise((resolve) => setTimeout(resolve))

    expect(itemNames()).toEqual(['Milk'])
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual([
      'That item is no longer on the list.',
    ])
  })

  it('does not bring back an item deleted while the list was pending', async () => {
    const { user, sendList } = await markDeleted()
    respondDeleted()
    await user.click(deleteButton('Milk'))
    await screen.findByText('The list is empty.')

    sendList(200, { items: [examples.milk, eggs] })

    await screen.findByRole('checkbox', { name: 'Eggs' })
    expect(itemNames()).toEqual(['Eggs'])
  })

  it('keeps additions and marks made while the list was pending', async () => {
    const { user, sendList } = await markDeleted()
    respond(201, eggs)
    await user.type(nameInput(), 'Eggs{Enter}')
    await screen.findByRole('checkbox', { name: 'Eggs' })
    respond(200, { ...examples.milk, bought: false })
    await user.click(checkbox('Milk'))
    await vi.waitFor(() => expect(checkbox('Milk').checked).toBe(false))

    // Sent before either change, with one more item from someone else.
    const jam = { ...eggs, id: '6c1e5a90-3b7d-4f24-9a8c-d2e0b4f71a35', name: 'Jam' }
    sendList(200, { items: [examples.milk, jam] })

    await screen.findByRole('checkbox', { name: 'Jam' })
    expect(itemNames()).toEqual(['Milk', 'Jam', 'Eggs'])
    expect(checkbox('Milk').checked).toBe(false)
  })

  it('ignores a list that a later refetch replaced', async () => {
    const { user, sendList } = await markDeleted({
      items: [examples.milk, examples.brownBread, eggs],
    })
    respond(404, examples.itemNotFound)
    const sendLater = respondLater()
    await user.click(checkbox('Eggs'))
    await vi.waitFor(() => expect(fakeFetch).toHaveBeenCalledTimes(5))

    sendLater(200, { items: [] })
    await screen.findByText('The list is empty.')
    sendList(200, { items: [examples.milk, eggs] })
    await new Promise((resolve) => setTimeout(resolve))

    expect(itemNames()).toEqual([])
  })
})

describe('an add that answers after its item is gone', () => {
  /** Adds Eggs, unanswered, then gets it in a refetched list. */
  async function addSlowly() {
    const user = await renderWith(examples.itemList)
    const sendAdded = respondLater()
    await user.type(nameInput(), 'Eggs{Enter}')
    respond(404, examples.itemNotFound)
    respond(200, { items: [examples.milk, eggs] })
    await user.click(checkbox('Brown bread'))
    await screen.findByRole('checkbox', { name: 'Eggs' })
    return { user, sendAdded }
  }

  const addSettled = () =>
    vi.waitFor(() => expect(addButton().textContent).toBe('Add'))

  it('does not bring back an item the person deleted', async () => {
    const { user, sendAdded } = await addSlowly()
    respondDeleted()
    await user.click(deleteButton('Eggs'))
    await vi.waitFor(() => expect(itemNames()).toEqual(['Milk']))

    sendAdded(201, eggs)
    await addSettled()

    expect(itemNames()).toEqual(['Milk'])
  })

  it('does not bring back an item found to be deleted by a mark', async () => {
    const { user, sendAdded } = await addSlowly()
    respond(404, examples.itemNotFound)
    respond(200, { items: [examples.milk] })
    await user.click(checkbox('Eggs'))
    await vi.waitFor(() => expect(itemNames()).toEqual(['Milk']))

    sendAdded(201, eggs)
    await addSettled()

    expect(itemNames()).toEqual(['Milk'])
  })
})

const threeItems = { items: [examples.milk, examples.brownBread, eggs] }

describe('clearing the message about a deleted item', () => {
  const message = () =>
    screen.queryByText('That item is no longer on the list.')

  /** Leaves Milk and Eggs on the list, with the message showing. */
  async function showMessage() {
    const user = await renderWith(threeItems)
    respond(404, examples.itemNotFound)
    respond(200, { items: [examples.milk, eggs] })
    await user.click(checkbox('Brown bread'))
    await screen.findByText('That item is no longer on the list.')
    return user
  }

  it('clears when an add starts', async () => {
    const user = await showMessage()
    const send = respondLater()

    await user.type(nameInput(), 'Brown bread')
    // Typing is not yet an add.
    expect(message()).not.toBeNull()
    await user.click(addButton())

    expect(message()).toBeNull()
    send(201, examples.brownBread)
    await screen.findByRole('checkbox', { name: 'Brown bread' })
    expect(message()).toBeNull()
  })

  it('clears when a mark starts', async () => {
    const user = await showMessage()
    const send = respondLater()

    await user.click(checkbox('Milk'))

    expect(message()).toBeNull()
    send(200, { ...examples.milk, bought: false })
    await vi.waitFor(() => expect(checkbox('Milk').checked).toBe(false))
    expect(message()).toBeNull()
  })

  it('clears when a delete starts', async () => {
    const user = await showMessage()
    const send = deleteLater()

    await user.click(deleteButton('Milk'))

    expect(message()).toBeNull()
    send()
    await vi.waitFor(() => expect(itemNames()).toEqual(['Eggs']))
    expect(message()).toBeNull()
  })

  it('appears again if another marked item is gone', async () => {
    const user = await showMessage()
    const send = respondLater()
    respond(200, { items: [eggs] })

    await user.click(checkbox('Milk'))
    expect(message()).toBeNull()
    send(404, examples.itemNotFound)

    await screen.findByText('That item is no longer on the list.')
    expect(itemNames()).toEqual(['Eggs'])
  })

  it('stays when a click on a pending row is ignored', async () => {
    const user = await renderWith(threeItems)
    deleteLater()
    respond(404, examples.itemNotFound)
    respond(200, { items: [examples.milk, eggs] })

    await user.click(deleteButton('Milk'))
    await user.click(checkbox('Brown bread'))
    await screen.findByText('That item is no longer on the list.')
    await user.click(deleteButton('Milk'))

    expect(message()).not.toBeNull()
  })
})

describe('focus after a delete', () => {
  /** Clicks a row's Delete button, which focuses it. */
  async function startDelete(name: string, list: unknown = threeItems) {
    const user = await renderWith(list)
    const send = deleteLater()
    await user.click(deleteButton(name))
    expect(document.activeElement).toBe(deleteButton(name))
    return { user, send }
  }

  const gone = (name: string) =>
    vi.waitFor(() =>
      expect(screen.queryByRole('checkbox', { name })).toBeNull(),
    )

  it.each([
    ['Milk', 'Brown bread'],
    ['Brown bread', 'Eggs'],
  ])('moves from %s to the next row', async (deleted, next) => {
    const { send } = await startDelete(deleted)

    send()
    await gone(deleted)

    expect(document.activeElement).toBe(deleteButton(next))
  })

  it('moves to the previous row from the last one', async () => {
    const { send } = await startDelete('Eggs')

    send()
    await gone('Eggs')

    expect(document.activeElement).toBe(deleteButton('Brown bread'))
  })

  it('moves to the name field when the list becomes empty', async () => {
    const { send } = await startDelete('Milk', { items: [examples.milk] })

    send()
    await gone('Milk')

    expect(document.activeElement).toBe(nameInput())
  })

  it.each([
    ['the name field', () => nameInput()],
    ['another Delete button', () => deleteButton('Eggs')],
    ['the same row’s checkbox', () => checkbox('Milk')],
  ])('does not move when it was on %s', async (_, elsewhere) => {
    const { send } = await startDelete('Milk')
    elsewhere().focus()
    const focused = document.activeElement

    send()
    await gone('Milk')

    // The checkbox leaves with its row, so focus is lost rather than moved.
    expect(document.activeElement).toBe(
      focused?.isConnected ? focused : document.body,
    )
  })

  const jam = {
    ...eggs,
    id: '6c1e5a90-3b7d-4f24-9a8c-d2e0b4f71a35',
    name: 'Jam',
  }

  it.each([
    ['the only row', examples.itemList, 'Milk', [jam]],
    ['the last row', threeItems, 'Eggs', [examples.milk, jam]],
  ])(
    'moves to a row the refetch added when it drops %s',
    async (_, list, deleted, refetched) => {
      const user = await renderWith(list)
      respond(404, examples.itemNotFound)
      const sendList = respondLater()
      await user.click(checkbox('Brown bread'))
      await screen.findByText('That item is no longer on the list.')
      const send = deleteLater()
      await user.click(deleteButton(deleted))

      sendList(200, { items: refetched })
      await gone(deleted)

      expect(document.activeElement).toBe(deleteButton('Jam'))
      send()
    },
  )

  it('moves when a refetch drops the row before the delete answers', async () => {
    const user = await renderWith(threeItems)
    respond(404, examples.itemNotFound)
    const sendList = respondLater()
    await user.click(checkbox('Brown bread'))
    await screen.findByText('That item is no longer on the list.')
    const send = deleteLater()
    await user.click(deleteButton('Milk'))

    sendList(200, { items: [eggs] })
    await gone('Milk')

    expect(document.activeElement).toBe(deleteButton('Eggs'))
    send()
  })
})
