import {
  ACQUIRE_HOLD_LUA,
  RELEASE_HOLD_LUA,
  SLIDING_WINDOW_RATE_LIMIT_LUA,
} from '../../src/lib/luaScripts.js';

/**
 * Lightweight in-memory Redis double for unit/integration tests when no live Redis is running.
 * Supports string keys with TTL (EX/PX/NX), MGET, DEL, sorted sets, and Lua scripts used by SeatSurge.
 */
export class MockRedis {
  constructor() {
    this.store = new Map(); // key -> { value: string, expiresAt: number | null }
    this.zsets = new Map(); // key -> Map<member, score>
    this.sets = new Map(); // key -> Set<member>
  }

  #isExpired(entry) {
    return entry.expiresAt !== null && Date.now() >= entry.expiresAt;
  }

  #getEntry(key) {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (this.#isExpired(entry)) {
      this.store.delete(key);
      return null;
    }
    return entry;
  }

  async ping() {
    return 'PONG';
  }

  async get(key) {
    const entry = this.#getEntry(key);
    return entry ? entry.value : null;
  }

  async mget(...keys) {
    const flatKeys = Array.isArray(keys[0]) ? keys[0] : keys;
    return flatKeys.map((key) => {
      const entry = this.#getEntry(key);
      return entry ? entry.value : null;
    });
  }

  async set(key, value, ...args) {
    let ttlMs = null;
    let onlyIfAbsent = false;

    for (let i = 0; i < args.length; i += 1) {
      const token = String(args[i]).toUpperCase();
      if (token === 'EX') {
        ttlMs = Number(args[i + 1]) * 1000;
        i += 1;
      } else if (token === 'PX') {
        ttlMs = Number(args[i + 1]);
        i += 1;
      } else if (token === 'NX') {
        onlyIfAbsent = true;
      }
    }

    if (onlyIfAbsent && this.#getEntry(key) !== null) {
      return null;
    }

    this.store.set(key, {
      value: String(value),
      expiresAt: ttlMs !== null ? Date.now() + ttlMs : null,
    });
    return 'OK';
  }

  async del(...keys) {
    const flatKeys = Array.isArray(keys[0]) ? keys[0] : keys;
    let deleted = 0;
    for (const key of flatKeys) {
      if (this.store.delete(key)) deleted += 1;
      if (this.zsets.delete(key)) deleted += 1;
    }
    return deleted;
  }

  async ttl(key) {
    const entry = this.#getEntry(key);
    if (!entry) return -2;
    if (entry.expiresAt === null) return -1;
    return Math.max(0, Math.ceil((entry.expiresAt - Date.now()) / 1000));
  }

  async expire(key, seconds) {
    const entry = this.#getEntry(key);
    if (!entry) return 0;
    entry.expiresAt = Date.now() + seconds * 1000;
    return 1;
  }

  async zadd(key, ...args) {
    if (!this.zsets.has(key)) this.zsets.set(key, new Map());
    const zset = this.zsets.get(key);

    let onlyIfAbsent = false;
    let idx = 0;
    if (String(args[0]).toUpperCase() === 'NX') {
      onlyIfAbsent = true;
      idx = 1;
    }

    const score = Number(args[idx]);
    const member = String(args[idx + 1]);
    const exists = zset.has(member);

    if (onlyIfAbsent && exists) {
      return 0;
    }

    zset.set(member, score);
    return exists ? 0 : 1;
  }

  async zpopmin(key, count = 1) {
    const zset = this.zsets.get(key);
    if (!zset || zset.size === 0) return [];
    const sorted = [...zset.entries()].sort((a, b) => a[1] - b[1]).slice(0, count);
    const result = [];
    for (const [member, score] of sorted) {
      zset.delete(member);
      result.push(member, String(score));
    }
    return result;
  }

  async sadd(key, ...members) {
    if (!this.sets.has(key)) this.sets.set(key, new Set());
    const set = this.sets.get(key);
    let added = 0;
    for (const m of members) {
      if (!set.has(m)) {
        set.add(m);
        added += 1;
      }
    }
    return added;
  }

  async srem(key, ...members) {
    const set = this.sets.get(key);
    if (!set) return 0;
    let removed = 0;
    for (const m of members) {
      if (set.delete(m)) removed += 1;
    }
    return removed;
  }

  async smembers(key) {
    const set = this.sets.get(key);
    return set ? [...set] : [];
  }

  async zrank(key, member) {
    const zset = this.zsets.get(key);
    if (!zset || !zset.has(member)) return null;
    const sorted = [...zset.entries()].sort((a, b) => a[1] - b[1]);
    return sorted.findIndex(([m]) => m === member);
  }

  async zrange(key, start, stop) {
    const zset = this.zsets.get(key);
    if (!zset) return [];
    const sorted = [...zset.entries()].sort((a, b) => a[1] - b[1]).map(([m]) => m);
    const end = stop < 0 ? sorted.length + stop + 1 : stop + 1;
    return sorted.slice(start, end);
  }

  async zrem(key, ...members) {
    const zset = this.zsets.get(key);
    if (!zset) return 0;
    let count = 0;
    for (const m of members) {
      if (zset.delete(m)) count += 1;
    }
    return count;
  }

  async zcard(key) {
    const zset = this.zsets.get(key);
    return zset ? zset.size : 0;
  }

  /**
   * Simulates atomic single-threaded Redis Lua script execution synchronously
   * (no `await` inside the handler so interleaved promises cannot race).
   */
  async eval(script, numKeys, ...rest) {
    const keys = rest.slice(0, numKeys);
    const argv = rest.slice(numKeys);

    if (script === ACQUIRE_HOLD_LUA) {
      const holdId = argv[0];
      const ttlSeconds = Number(argv[1]);
      const holdPayload = argv[2];
      const seatCount = keys.length - 1;
      const conflicts = [];

      for (let i = 0; i < seatCount; i += 1) {
        if (this.#getEntry(keys[i]) !== null) {
          conflicts.push(argv[3 + i]);
        }
      }

      if (conflicts.length > 0) {
        return [0, conflicts];
      }

      const expiresAt = Date.now() + ttlSeconds * 1000;
      for (let i = 0; i < seatCount; i += 1) {
        this.store.set(keys[i], { value: String(holdId), expiresAt });
      }
      this.store.set(keys[keys.length - 1], { value: String(holdPayload), expiresAt });
      return [1, []];
    }

    if (script === RELEASE_HOLD_LUA) {
      const holdId = argv[0];
      const expectedUserId = argv[1];
      const rawHold = this.#getEntry(keys[0]);
      if (!rawHold) {
        return 0;
      }

      const decoded = JSON.parse(rawHold.value);
      if (expectedUserId !== '' && decoded.userId !== expectedUserId) {
        return -1;
      }

      for (let i = 1; i < keys.length; i += 1) {
        const current = this.#getEntry(keys[i]);
        if (current && current.value === holdId) {
          this.store.delete(keys[i]);
        }
      }
      this.store.delete(keys[0]);
      return 1;
    }

    if (script === SLIDING_WINDOW_RATE_LIMIT_LUA) {
      const key = keys[0];
      const nowMs = Number(argv[0]);
      const windowMs = Number(argv[1]);
      const limit = Number(argv[2]);
      const member = argv[3];
      const windowStart = nowMs - windowMs;

      if (!this.zsets.has(key)) this.zsets.set(key, new Map());
      const zset = this.zsets.get(key);

      for (const [m, score] of zset.entries()) {
        if (score <= windowStart) {
          zset.delete(m);
        }
      }

      const count = zset.size;
      if (count >= limit) {
        const scores = [...zset.values()].sort((a, b) => a - b);
        const retryAfterMs =
          scores.length > 0 ? Math.max(1000, windowMs - (nowMs - scores[0])) : windowMs;
        return [0, count, retryAfterMs];
      }

      zset.set(member, nowMs);
      return [1, count + 1, 0];
    }

    throw new Error('MockRedis: unsupported Lua script');
  }
}

