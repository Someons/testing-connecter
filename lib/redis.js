const STATE = 'pocketlink:v1:state';
const fileKey = id => 'pocketlink:v1:file:' + id;
const ACCOUNTS = 'pocketlink:v2:accounts';
const register = `
if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 1 then return 'taken' end
if redis.call('HLEN', KEYS[1]) >= tonumber(ARGV[3]) then return 'full' end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
return 'created'
`;
const count = `
local attempts = redis.call('INCR', KEYS[1])
if attempts == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return attempts
`;

// The state comparison and the file mutation run as one Redis operation.
const commit = `
local previous = redis.call('GET', KEYS[1]) or ''
if previous ~= ARGV[1] then return 0 end
if ARGV[3] == 'put' then
  redis.call('MSET', KEYS[1], ARGV[2], KEYS[2], ARGV[4])
else
  redis.call('SET', KEYS[1], ARGV[2])
  if ARGV[3] == 'delete' then redis.call('DEL', KEYS[2]) end
end
return 1
`;

export function redisStore(url, token) {
  async function command(...args) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(8000)
    });
    const payload = await response.json();
    if (!response.ok || payload.error) throw new Error('Redis request failed');
    return payload.result;
  }

  function scopeKeys(stateKey, itemKey) {
    return {
      read: () => command('GET', stateKey),
      file: id => command('GET', itemKey(id)),
      async commit(previous, next, file) {
        const keys = file ? [stateKey, itemKey(file.id)] : [stateKey];
        return (await command('EVAL', commit, keys.length, ...keys, previous ?? '', next,
          file?.operation ?? '', file?.data ?? '')) === 1;
      }
    };
  }

  return {
    ...scopeKeys(STATE, fileKey),
    scope: name => scopeKeys('pocketlink:v2:state:' + name, id => 'pocketlink:v2:file:' + name + ':' + id),
    async account(name) {
      const raw = await command('HGET', ACCOUNTS, name);
      return raw ? JSON.parse(raw) : null;
    },
    registerAccount: (name, record, cap) => command('EVAL', register, 1, ACCOUNTS, name, JSON.stringify(record), cap),
    countAttempt: (key, seconds) => command('EVAL', count, 1, 'pocketlink:v2:rate:' + key, seconds)
  };
}
