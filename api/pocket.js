import { accountHandler } from '../lib/accounts.js';
import { redisStore } from '../lib/redis.js';

const {
  POCKETLINK_SETUP_KEY: setupKey,
  UPSTASH_REDIS_REST_URL = process.env.KV_REST_API_URL,
  UPSTASH_REDIS_REST_TOKEN = process.env.KV_REST_API_TOKEN
} = process.env;

const store = UPSTASH_REDIS_REST_URL && UPSTASH_REDIS_REST_TOKEN
  ? redisStore(UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN)
  : null;

const handler = accountHandler({ store, setupKey, secure: true,
  clientAddress: request => request.headers.get('x-vercel-forwarded-for') });
export { handler as GET, handler as POST, handler as DELETE };
