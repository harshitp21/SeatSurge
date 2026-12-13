/**
 * Atomic Redis Lua scripts for seat locking, compare-and-delete release,
 * and sliding-window rate limiting.
 */

export const ACQUIRE_HOLD_LUA = `
local holdId = ARGV[1]
local ttl = tonumber(ARGV[2])
local holdPayload = ARGV[3]
local seatCount = #KEYS - 1
local conflicts = {}

for i = 1, seatCount do
  if redis.call('EXISTS', KEYS[i]) == 1 then
    table.insert(conflicts, ARGV[3 + i])
  end
end

if #conflicts > 0 then
  return { 0, conflicts }
end

for i = 1, seatCount do
  redis.call('SET', KEYS[i], holdId, 'EX', ttl, 'NX')
end

redis.call('SET', KEYS[#KEYS], holdPayload, 'EX', ttl)
return { 1, {} }
`;

export const RELEASE_HOLD_LUA = `
local holdId = ARGV[1]
local expectedUserId = ARGV[2]
local rawHold = redis.call('GET', KEYS[1])

if not rawHold then
  return 0
end

local decoded = cjson.decode(rawHold)
if expectedUserId ~= '' and decoded.userId ~= expectedUserId then
  return -1
end

for i = 2, #KEYS do
  local current = redis.call('GET', KEYS[i])
  if current == holdId then
    redis.call('DEL', KEYS[i])
  end
end

redis.call('DEL', KEYS[1])
return 1
`;

export const SLIDING_WINDOW_RATE_LIMIT_LUA = `
local nowMs = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
local windowStart = nowMs - windowMs

redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, windowStart)
local count = redis.call('ZCARD', KEYS[1])

if count >= limit then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  local retryAfterMs = windowMs
  if oldest[2] then
    retryAfterMs = math.max(1000, windowMs - (nowMs - tonumber(oldest[2])))
  end
  return { 0, count, retryAfterMs }
end

redis.call('ZADD', KEYS[1], nowMs, member)
redis.call('PEXPIRE', KEYS[1], windowMs)
return { 1, count + 1, 0 }
`;
