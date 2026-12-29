import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

// `seq` records the order items were added, which breaks `createdAt` ties.
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS items (
    seq        INTEGER PRIMARY KEY AUTOINCREMENT,
    id         TEXT    NOT NULL UNIQUE,
    name       TEXT    NOT NULL,
    bought     INTEGER NOT NULL DEFAULT 0 CHECK (bought IN (0, 1)),
    created_at TEXT    NOT NULL
  ) STRICT
`;

const COLUMNS = 'id, name, bought, created_at AS createdAt';

const toItem = (row) => ({
  id: row.id,
  name: row.name,
  bought: row.bought === 1,
  createdAt: row.createdAt,
});

export function openStore(path, { now = () => new Date() } = {}) {
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);

  const list = db.prepare(`SELECT ${COLUMNS} FROM items ORDER BY created_at, seq`);
  const insert = db.prepare(
    `INSERT INTO items (id, name, created_at) VALUES (?, ?, ?) RETURNING ${COLUMNS}`,
  );
  const update = db.prepare(`UPDATE items SET bought = ? WHERE id = ? RETURNING ${COLUMNS}`);

  const remove = db.prepare('DELETE FROM items WHERE id = ?');

  return {
    list:() => list.all().map(toItem),

    add(name) {
      // The contract wants whole seconds: 2026-12-29T08:46:00Z
      const createdAt = `${now().toISOString().slice(0, 19)}Z`;
      return toItem(insert.get(randomUUID(), name, createdAt));
    },

    /** Returns the updated item, or null if no item has this ID. */
    setBought(id, bought) {
      const row = update.get(bought ? 1 : 0, id);
      return row ? toItem(row) : null;
    },

    /** Deletes the item with this ID, if there is one. */
    remove(id) {
      remove.run(id);
    },

    close: () => db.close(),
  };
}
