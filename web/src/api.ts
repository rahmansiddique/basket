// Client for contract/openapi.yaml. Paths are relative so that the dev server
// can proxy /v1 to the API.

export interface Item {
  id: string
  name: string
  bought: boolean
  createdAt: string
}

export type ErrorCode =
  | 'invalid_request'
  | 'invalid_name'
  | 'item_not_found'
  | 'internal_error'

export class ApiError extends Error {
  /** Undefined if the response did not carry the contract's error body. */
  readonly code: ErrorCode | undefined

  constructor(status: number, code: ErrorCode | undefined) {
    super(`Request failed with status ${status}`)
    this.code = code
  }
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(`/v1${path}`, init)
  if (!response.ok) {
    const body = await response.json().catch(() => undefined)
    throw new ApiError(response.status, body?.error?.code)
  }
  return response
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await send(path, init)
  return (await response.json()) as T
}

function withJson(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }
}

export async function listItems(): Promise<Item[]> {
  const list = await request<{ items: Item[] }>('/items')
  return list.items
}

export function addItem(name: string): Promise<Item> {
  return request<Item>('/items', withJson('POST', { name }))
}

const itemPath = (id: string) => `/items/${encodeURIComponent(id)}`

export function setBought(id: string, bought: boolean): Promise<Item> {
  return request<Item>(itemPath(id), withJson('PATCH', { bought }))
}

/** Succeeds with no body, also when no item has the ID. */
export async function deleteItem(id: string): Promise<void> {
  await send(itemPath(id), { method: 'DELETE' })
}
