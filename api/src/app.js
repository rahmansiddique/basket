import { createServer } from 'node:http';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_NAME_CODE_POINTS = 100;

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const invalidRequest = (message) => new ApiError(400, 'invalid_request', message);

/** Reads a JSON object body that has exactly one field, of the given type. */
async function readField(req, field, type) {
  const mediaType = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json') {
    throw invalidRequest('Content-Type must be application/json');
  }

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);

  let body;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw invalidRequest('Body is not valid JSON');
  }

  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw invalidRequest('Body must be a JSON object');
  }
  const unknown = Object.keys(body).find((key) => key !== field);
  if (unknown !== undefined) throw invalidRequest(`Unknown field: ${unknown}`);
  if (!Object.hasOwn(body, field)) throw invalidRequest(`Missing required field: ${field}`);
  if (typeof body[field] !== type) throw invalidRequest(`Field must be a ${type}: ${field}`);
  return body[field];
}

async function listItems(req, store) {
  return [200, { items: store.list() }];
}

async function addItem(req, store) {
  const name = (await readField(req, 'name', 'string')).trim();
  // Spreading a string yields code points, not UTF-16 units.
  if (name === '' || [...name].length > MAX_NAME_CODE_POINTS) {
    throw new ApiError(400, 'invalid_name', 'Name must be 1 to 100 characters after trimming');
  }
  return [201, store.add(name)];
}

/** Decodes the ID segment of a path and checks that it is a UUID. */
function parseId(segment) {
  let id;
  try {
    id = decodeURIComponent(segment);
  } catch {
    throw invalidRequest('Malformed item ID');
  }
  if (!UUID.test(id)) throw invalidRequest('Malformed item ID');
  return id;
}

async function updateItem(req, store, segment) {
  const id = parseId(segment);
  const bought = await readField(req, 'bought', 'boolean');
  const item = store.setBought(id, bought);
  if (!item) throw new ApiError(404, 'item_not_found', 'Item not found');
  return [200, item];
}

// The request body is never read: the contract says to ignore it.
async function deleteItem(req, store, segment) {
  store.remove(parseId(segment));
  return [204];
}

const ROUTES = [
  { path: /^\/v1\/items$/, methods: { GET: listItems, POST: addItem } },
  { path: /^\/v1\/items\/([^/]+)$/, methods: { PATCH: updateItem, DELETE: deleteItem } },
];

function send(res, status, body, headers = {}) {
  if (body === undefined) {
    // A 204 must not carry Content-Length (RFC 9110, section 8.6).
    const length = status === 204 ? {} : { 'Content-Length': 0 };
    res.writeHead(status, { ...headers, ...length }).end();
    return;
  }
  const json = JSON.stringify(body);
  res
    .writeHead(status, {
      ...headers,
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(json),
    })
    .end(json);
}

export function createApp(store, { logError = console.error } = {}) {
  return createServer(async (req, res) => {
    try {
      const path = req.url.split('?')[0];
      const route = ROUTES.find((candidate) => candidate.path.test(path));
      // The contract says nothing about other paths or methods, so these
      // responses carry no body and no error code.
      if (!route) return send(res, 404);
      if (!Object.hasOwn(route.methods, req.method)) {
        return send(res, 405, undefined, { Allow: Object.keys(route.methods).join(', ') });
      }

      const [, ...params] = route.path.exec(path);
      const [status, body] = await route.methods[req.method](req, store, ...params);
      send(res, status, body);
    } catch (error) {
      // The client went away mid-request: nothing to answer or report.
      if (req.destroyed && !req.complete) return;

      if (error instanceof ApiError) {
        send(res, error.status, { error: { code: error.code, message: error.message } });
      } else {
        logError(error);
        send(res, 500, { error: { code: 'internal_error', message: 'Internal server error' } });
      }
    }
  });
}
