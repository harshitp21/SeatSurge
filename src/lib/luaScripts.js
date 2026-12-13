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
