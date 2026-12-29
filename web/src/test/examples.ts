// Copied by hand from the examples in contract/openapi.yaml.

export const milk = {
  id: '3f2b8c1e-7a4d-4e59-9b06-5d1c2a8e7f30',
  name: 'Milk',
  bought: true,
  createdAt: '2026-12-29T08:46:00Z',
}

// Also the `added` and `notBought` examples.
export const brownBread = {
  id: 'a94e6d02-1c5b-4f7a-8e23-60b7d9f1c4a8',
  name: 'Brown bread',
  bought: false,
  createdAt: '2026-12-29T08:47:12Z',
}

export const brownBreadBought = { ...brownBread, bought: true }

export const itemList = { items: [milk, brownBread] }
export const emptyList = { items: [] }

export const newItem = { name: 'Brown bread' }
export const markBought = { bought: true }
export const markNotBought = { bought: false }

export const invalidName = {
  error: {
    code: 'invalid_name',
    message: 'Name must be 1 to 100 characters after trimming',
  },
}

export const invalidId = {
  error: { code: 'invalid_request', message: 'Malformed item ID' },
}

export const itemNotFound = {
  error: { code: 'item_not_found', message: 'Item not found' },
}

export const internalError = {
  error: { code: 'internal_error', message: 'Internal server error' },
}
