import { DatabaseSync } from 'node:sqlite';

export function sqliteStore(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  const get = db.prepare('SELECT value FROM records WHERE id = ?');
  const set = db.prepare('INSERT OR REPLACE INTO records VALUES (?, ?)');
  const del = db.prepare('DELETE FROM records WHERE id = ?');
  const read = key => get.get(key)?.value ?? null;
  return {
    read: () => read('state'),
    file: id => read(id),
    commit(previous, next, file) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const matches = read('state') === previous;
        if (matches) {
          set.run('state', next);
          if (file?.operation === 'put') set.run(file.id, file.data);
          if (file?.operation === 'delete') del.run(file.id);
        }
        db.exec('COMMIT');
        return matches;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close: () => db.close()
  };
}
