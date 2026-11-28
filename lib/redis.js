const STATE = 'pocketlink:v1:state';
const fileKey = id => 'pocketlink:v1:file:' + id;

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

  return {
    read: () => command('GET', STATE),
    file: id => command('GET', fileKey(id)),
    async commit(previous, next, file) {
      const keys = file ? [STATE, fileKey(file.id)] : [STATE];
      return (await command('EVAL', commit, keys.length, ...keys, previous ?? '', next,
        file?.operation ?? '', file?.data ?? '')) === 1;
    }
  };
}
