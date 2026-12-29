import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { connect } from 'node:net';
import { describe, test } from 'node:test';
import { createApp } from '../src/app.js';
import { openStore } from '../src/db.js';

const MISSING_ID = '00000000-0000-4000-8000-000000000000';

/** Starts a server on a free port over a fresh in-memory database. */
async function start(t, options) {
  const store = openStore(':memory:', options);
  const errors = [];
  const server = createApp(store, { logError: (error) => errors.push(error) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  let open = true;
  const closeStore = () => {
    if (open) store.close();
    open = false;
  };
  t.after(() => {
    server.closeAllConnections();
    server.close();
    closeStore();
  });

  const url = `http://127.0.0.1:${port}/v1`;

  async function call(method, path, { body, type = 'application/json' } = {}) {
    const response = await fetch(url + path, {
      method,
      body,
      headers: body !== undefined && type !== null ? { 'Content-Type': type } : {},
    });
    const text = await response.text();
    if (text) assert.equal(response.headers.get('content-type'), 'application/json');
    return {
      status: response.status,
      headers: response.headers,
      body: text ? JSON.parse(text) : undefined,
    };
  }

  return {
    port,
    errors,
    closeStore,
    call,
    list: () => call('GET', '/items'),
    add: (name) => call('POST', '/items', { body: JSON.stringify({ name }) }),
    update: (id, bought) => call('PATCH', `/items/${id}`, { body: JSON.stringify({ bought }) }),
  };
}

function assertError(response, status, code) {
  assert.equal(response.status, status);
  assert.deepEqual(Object.keys(response.body), ['error']);
  assert.equal(response.body.error.code, code);
  assert.equal(typeof response.body.error.message, 'string');
}

function assertItem(item) {
  assert.deepEqual(Object.keys(item).sort(), ['bought', 'createdAt', 'id', 'name']);
  assert.match(item.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(typeof item.name, 'string');
  assert.equal(typeof item.bought, 'boolean');
  assert.match(item.createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
}

// Bodies that every operation with a request body must reject.
function badBodies(field, goodValue, wrongValue) {
  const good = JSON.stringify({ [field]: goodValue });
  return {
    'no body': {},
    'empty body': { body: '' },
    'no Content-Type': { body: Buffer.from(good), type: null },
    'text/plain': { body: good, type: 'text/plain' },
    'form encoded': { body: good, type: 'application/x-www-form-urlencoded' },
    'malformed JSON': { body: `{"${field}":` },
    'invalid UTF-8': { body: Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x7d]) },
    'null': { body: 'null' },
    'array': { body: `[${good}]` },
    'string': { body: '"text"' },
    'number': { body: '1' },
    'missing field': { body: '{}' },
    'unknown field': { body: JSON.stringify({ [field]: goodValue, extra: 1 }) },
    '__proto__ field': { body: `{"__proto__":{},"${field}":${JSON.stringify(goodValue)}}` },
    'null field': { body: JSON.stringify({ [field]: null }) },
    'wrong type': { body: JSON.stringify({ [field]: wrongValue }) },
  };
}

describe('GET /items', () => {
  test('returns an empty array for an empty list', async (t) => {
    const api = await start(t);
    const response = await api.list();
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { items: [] });
  });

  test('returns bought and unbought items', async (t) => {
    const api = await start(t);
    const milk = (await api.add('Milk')).body;
    const bread = (await api.add('Brown bread')).body;
    await api.update(milk.id, true);

    const response = await api.list();
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { items: [{ ...milk, bought: true }, bread] });
    response.body.items.forEach(assertItem);
  });

  test('orders by createdAt ascending, not by insertion', async (t) => {
    const times = ['2026-12-29T09:00:00Z', '2026-12-29T08:00:00Z', '2026-12-29T10:00:00Z'];
    const api = await start(t, { now: () => new Date(times.shift()) });
    for (const name of ['nine', 'eight', 'ten']) await api.add(name);

    const { items } = (await api.list()).body;
    assert.deepEqual(items.map((item) => item.name), ['eight', 'nine', 'ten']);
  });

  test('keeps insertion order for equal createdAt, also after an update', async (t) => {
    const api = await start(t, { now: () => new Date('2026-12-29T08:46:00.999Z') });
    const names = Array.from({ length: 12 }, (_, index) => `item ${index}`);
    const added = [];
    for (const name of names) added.push((await api.add(name)).body);
    await api.update(added[0].id, true);

    const { items } = (await api.list()).body;
    assert.deepEqual(items.map((item) => item.name), names);
  });

  test('returns 500 internal_error on an unexpected failure', async (t) => {
    const api = await start(t);
    api.closeStore();
    assertError(await api.list(), 500, 'internal_error');
    assert.equal(api.errors.length, 1);
  });
});

describe('POST /items', () => {
  test('adds an item that is not bought', async (t) => {
    const api = await start(t, { now: () => new Date('2026-12-29T08:47:12.345Z') });
    const response = await api.add('Brown bread');

    assert.equal(response.status, 201);
    assertItem(response.body);
    assert.equal(response.body.name, 'Brown bread');
    assert.equal(response.body.bought, false);
    assert.equal(response.body.createdAt, '2026-12-29T08:47:12Z');
    assert.deepEqual((await api.list()).body.items, [response.body]);
  });

  test('allows duplicate names', async (t) => {
    const api = await start(t);
    const first = (await api.add('Milk')).body;
    const second = (await api.add('Milk')).body;

    assert.notEqual(first.id, second.id);
    assert.equal((await api.list()).body.items.length, 2);
  });

  test('accepts Content-Type parameters and any letter case', async (t) => {
    const api = await start(t);
    for (const type of ['application/json; charset=utf-8', 'Application/JSON']) {
      const response = await api.call('POST', '/items', { body: '{"name":"Milk"}', type });
      assert.equal(response.status, 201, type);
    }
  });

  test('trims leading and trailing whitespace only', async (t) => {
    const api = await start(t);
    const response = await api.add(' \t\n\u00a0\u3000Brown  bread\u2003\r\n ');
    assert.equal(response.body.name, 'Brown  bread');
  });

  test('counts the limit of 100 in code points, after trimming', async (t) => {
    const api = await start(t);
    // One code point each: 1, 2 and 4 bytes of UTF-8.
    for (const character of ['a', 'é', '🥖']) {
      const name = character.repeat(100);
      const accepted = await api.add(`   ${name}   `);
      assert.equal(accepted.status, 201, character);
      assert.equal(accepted.body.name, name);
      assertError(await api.add(character.repeat(101)), 400, 'invalid_name');
    }
    // 51 visible characters, but 102 code points.
    assertError(await api.add('e\u0301'.repeat(51)), 400, 'invalid_name');
    assert.equal((await api.add('a')).status, 201);
  });

  test('returns 400 invalid_name for an empty or blank name', async (t) => {
    const api = await start(t);
    for (const name of ['', '   ', '\t\n', '\u00a0\u3000']) {
      assertError(await api.add(name), 400, 'invalid_name');
    }
    assert.deepEqual((await api.list()).body.items, []);
  });

  test('returns the same name it later lists', async (t) => {
    const api = await start(t);
    const names = ["'); DROP TABLE items; --", 'nul\u0000inside', 'lone \ud800 surrogate'];
    const added = [];
    for (const name of names) added.push((await api.add(name)).body);
    assert.deepEqual((await api.list()).body.items, added);
  });

  for (const [label, options] of Object.entries(badBodies('name', 'Milk', 5))) {
    test(`returns 400 invalid_request: ${label}`, async (t) => {
      const api = await start(t);
      assertError(await api.call('POST', '/items', options), 400, 'invalid_request');
      assert.deepEqual((await api.list()).body.items, []);
    });
  }

  test('reports invalid_request before invalid_name', async (t) => {
    const api = await start(t);
    const response = await api.call('POST', '/items', { body: '{"name":"","extra":1}' });
    assertError(response, 400, 'invalid_request');
  });

  test('returns 500 internal_error on an unexpected failure', async (t) => {
    const api = await start(t);
    api.closeStore();
    assertError(await api.add('Milk'), 500, 'internal_error');
    assert.equal(api.errors.length, 1);
  });

  test('does not treat an aborted upload as a server error', async (t) => {
    const api = await start(t);
    const socket = connect(api.port, '127.0.0.1');
    await once(socket, 'connect');
    socket.write(
      'POST /v1/items HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\n' +
        'Content-Length: 100\r\n\r\n{"name":',
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    socket.destroy();
    await new Promise((resolve) => setTimeout(resolve, 50));

    assert.deepEqual(api.errors, []);
    assert.deepEqual((await api.list()).body.items, []);
  });
});

describe('PATCH /items/{id}', () => {
  test('marks an item bought and not bought, and is safe to retry', async (t) => {
    const api = await start(t);
    const item = (await api.add('Brown bread')).body;
    const other = (await api.add('Milk')).body;

    for (const bought of [true, true, false, false]) {
      const response = await api.update(item.id, bought);
      assert.equal(response.status, 200);
      assert.deepEqual(response.body, { ...item, bought });
      assert.deepEqual((await api.list()).body.items, [{ ...item, bought }, other]);
    }
  });

  test('returns 404 item_not_found for an unknown UUID', async (t) => {
    const api = await start(t);
    await api.add('Milk');
    assertError(await api.update(MISSING_ID, true), 404, 'item_not_found');
  });

  test('returns 400 invalid_request for a malformed ID', async (t) => {
    const api = await start(t);
    const item = (await api.add('Milk')).body;
    const ids = [
      'abc',
      '1',
      item.id.replaceAll('-', ''),
      `${item.id}0`,
      `%20${item.id}`,
      `{${item.id}}`,
      '%zz',
    ];
    for (const id of ids) {
      assertError(await api.update(id, true), 400, 'invalid_request');
    }
    assert.equal((await api.list()).body.items[0].bought, false);
  });

  for (const [label, options] of Object.entries(badBodies('bought', true, 'true'))) {
    test(`returns 400 invalid_request: ${label}`, async (t) => {
      const api = await start(t);
      const item = (await api.add('Milk')).body;
      assertError(await api.call('PATCH', `/items/${item.id}`, options), 400, 'invalid_request');
      // Validation comes before lookup, so a missing item gives 400 too.
      assertError(
        await api.call('PATCH', `/items/${MISSING_ID}`, options),
        400,
        'invalid_request',
      );
      assert.equal((await api.list()).body.items[0].bought, false);
    });
  }

  test('returns 500 internal_error on an unexpected failure', async (t) => {
    const api = await start(t);
    api.closeStore();
    assertError(await api.update(MISSING_ID, true), 500, 'internal_error');
    assert.equal(api.errors.length, 1);
  });
});

describe('DELETE /items/{id}', () => {
  function assertDeleted(response) {
    assert.equal(response.status, 204);
    assert.equal(response.body, undefined);
    assert.equal(response.headers.get('content-type'), null);
    assert.equal(response.headers.get('content-length'), null);
  }

  test('deletes only that item and returns 204 with no body', async (t) => {
    const api = await start(t);
    const milk = (await api.add('Milk')).body;
    const bread = (await api.add('Brown bread')).body;
    // The same name, so deletion must go by ID.
    const moreMilk = (await api.add('Milk')).body;

    assertDeleted(await api.call('DELETE', `/items/${milk.id}`));
    assert.deepEqual((await api.list()).body.items, [bread, moreMilk]);
  });

  test('deletes a bought item', async (t) => {
    const api = await start(t);
    const item = (await api.add('Milk')).body;
    await api.update(item.id, true);

    assertDeleted(await api.call('DELETE', `/items/${item.id}`));
    assert.deepEqual((await api.list()).body.items, []);
  });

  test('is permanent, and safe to retry', async (t) => {
    const api = await start(t);
    const item = (await api.add('Milk')).body;
    const other = (await api.add('Brown bread')).body;

    assertDeleted(await api.call('DELETE', `/items/${item.id}`));
    assertDeleted(await api.call('DELETE', `/items/${item.id}`));
    assertError(await api.update(item.id, true), 404, 'item_not_found');
    assert.deepEqual((await api.list()).body.items, [other]);
  });

  test('returns 204 for an ID that never existed, and changes nothing', async (t) => {
    const api = await start(t);
    const item = (await api.add('Milk')).body;

    assertDeleted(await api.call('DELETE', `/items/${MISSING_ID}`));
    assert.deepEqual((await api.list()).body.items, [item]);
  });

  test('returns 400 invalid_request for a malformed ID', async (t) => {
    const api = await start(t);
    const item = (await api.add('Milk')).body;
    const ids = [
      'abc',
      '1',
      item.id.replaceAll('-', ''),
      `${item.id}0`,
      `%20${item.id}`,
      `{${item.id}}`,
      '%zz',
    ];
    for (const id of ids) {
      assertError(await api.call('DELETE', `/items/${id}`), 400, 'invalid_request');
    }
    assert.deepEqual((await api.list()).body.items, [item]);
  });

  const ignoredBodies = {
    'empty': { body: '' },
    'JSON': { body: `{"id":"${MISSING_ID}","extra":1}` },
    'malformed JSON': { body: '{"id":' },
    'text/plain': { body: 'text', type: 'text/plain' },
    'no Content-Type': { body: Buffer.from([0xff, 0x00]), type: null },
    'large': { body: 'x'.repeat(1_000_000) },
  };
  for (const [label, options] of Object.entries(ignoredBodies)) {
    test(`ignores a request body: ${label}`, async (t) => {
      const api = await start(t);
      const item = (await api.add('Milk')).body;

      assertDeleted(await api.call('DELETE', `/items/${item.id}`, options));
      assert.deepEqual((await api.list()).body.items, []);
      // A malformed ID is still rejected when there is a body.
      assertError(await api.call('DELETE', '/items/abc', options), 400, 'invalid_request');
    });
  }

  test('returns 500 internal_error on an unexpected failure', async (t) => {
    const api = await start(t);
    api.closeStore();
    assertError(await api.call('DELETE', `/items/${MISSING_ID}`), 500, 'internal_error');
    assert.equal(api.errors.length, 1);
  });
});

describe('outside the contract', () => {
  test('unknown paths get an empty 404', async (t) => {
    const api = await start(t);
    for (const path of ['', '/nothing', '/items/', `/items/${MISSING_ID}/x`]) {
      const response = await api.call('GET', path);
      assert.equal(response.status, 404, path);
      assert.equal(response.body, undefined);
    }
    // A path without the /v1 prefix.
    const status = await new Promise((resolve, reject) => {
      request({ port: api.port, host: '127.0.0.1', path: '/items' }, (res) => {
        res.resume();
        resolve(res.statusCode);
      })
        .on('error', reject)
        .end();
    });
    assert.equal(status, 404);
  });

  test('unsupported methods get an empty 405 with Allow', async (t) => {
    const api = await start(t);
    const list = await api.call('DELETE', '/items');
    assert.equal(list.status, 405);
    assert.equal(list.headers.get('allow'), 'GET, POST');
    const item = await api.call('PUT', `/items/${MISSING_ID}`);
    assert.equal(item.status, 405);
    assert.equal(item.headers.get('allow'), 'PATCH, DELETE');
  });
});
