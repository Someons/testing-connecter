import { DatabaseSync } from 'node:sqlite';

export function sqliteStore(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS accounts (name TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS limits (id TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL);
  `);
  const get = db.prepare('SELECT value FROM records WHERE id = ?');
  const set = db.prepare('INSERT OR REPLACE INTO records VALUES (?, ?)');
  const del = db.prepare('DELETE FROM records WHERE id = ?');
  const read = key => get.get(key)?.value ?? null;
  const findAccount = db.prepare('SELECT value FROM accounts WHERE name = ?');
  const accountCount = db.prepare('SELECT COUNT(*) AS count FROM accounts');
  const insertAccount = db.prepare('INSERT INTO accounts VALUES (?, ?)');
  const dropExpired = db.prepare('DELETE FROM limits WHERE expires <= ?');
  const increment = db.prepare(`
    INSERT INTO limits VALUES (?, 1, ?)
    ON CONFLICT(id) DO UPDATE SET attempts = attempts + 1
    RETURNING attempts
  `);
  function transaction(run) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = run();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function scopeKeys(stateKey, itemKey) {
    return {
      read: () => read(stateKey),
      file: id => read(itemKey(id)),
      commit: (previous, next, file) => transaction(() => {
        if (read(stateKey) !== previous) return false;
        set.run(stateKey, next);
        if (file?.operation === 'put') set.run(itemKey(file.id), file.data);
        if (file?.operation === 'delete') del.run(itemKey(file.id));
        return true;
      })
    };
  }

  return {
    ...scopeKeys('state', id => id),
    scope: name => scopeKeys('v2:state:' + name, id => 'v2:file:' + name + ':' + id),
    account(name) {
      const raw = findAccount.get(name)?.value;
      return raw ? JSON.parse(raw) : null;
    },
    registerAccount: (name, record, cap) => transaction(() => {
      if (findAccount.get(name)) return 'taken';
      if (accountCount.get().count >= cap) return 'full';
      insertAccount.run(name, JSON.stringify(record));
      return 'created';
    }),
    countAttempt: (key, seconds) => transaction(() => {
      const now = Date.now();
      dropExpired.run(now);
      return increment.get(key, now + seconds * 1000).attempts;
    }),
    close: () => db.close()
  };
}
