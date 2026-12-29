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
    .map((row) => row.textContent)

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

    await user.click(checkbox('Brown bread'))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(
      'Brown bread was not found. Reload the page to see the current list.',
    )
    expect(checkbox('Brown bread').checked).toBe(false)
  })
})
