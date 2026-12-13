/**
 * Lightweight in-memory Redis double for unit/integration tests when no live Redis is running.
 * Supports string keys with TTL (EX/PX/NX), MGET, DEL, and sorted sets (ZADD/ZRANGE/ZREM/ZRANK).
 */
export class MockRedis {
  constructor() {
    this.store = new Map(); // key -> { value: string, expiresAt: number | null }
    this.zsets = new Map(); // key -> Map<member, score>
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

  async zadd(key, score, member) {
    if (!this.zsets.has(key)) this.zsets.set(key, new Map());
    const zset = this.zsets.get(key);
    const isNew = !zset.has(member);
    if (isNew) {
      zset.set(member, Number(score));
      return 1;
    }
    return 0;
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
}

