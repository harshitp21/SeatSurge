import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgres://seatsurge:seatsurge_pass@localhost:5432/seatsurge'),
  PG_POOL_MAX: z.coerce.number().int().positive().default(20),
  PG_IDLE_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  PG_CONNECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  PG_STATEMENT_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),

  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
  REDIS_COMMAND_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),

  JWT_SECRET: z.string().min(16).default('dev-only-secret-change-in-production-1234'),
  JWT_EXPIRES_IN: z.string().min(1).default('1d'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(10),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
  RATE_LIMIT_GLOBAL_IP_MAX: z.coerce.number().int().positive().default(3000),
  RATE_LIMIT_HOLD_USER_MAX: z.coerce.number().int().positive().default(15),
  RATE_LIMIT_HOLD_IP_MAX: z.coerce.number().int().positive().default(40),
  RATE_LIMIT_BOOKING_USER_MAX: z.coerce.number().int().positive().default(10),
  RATE_LIMIT_BOOKING_IP_MAX: z.coerce.number().int().positive().default(30),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

// Fail fast in production if someone left the fallback dev JWT secret in place.
if (
  parsed.data.NODE_ENV === 'production' &&
  parsed.data.JWT_SECRET === 'dev-only-secret-change-in-production-1234'
) {
  console.error('JWT_SECRET must be explicitly set in production');
  process.exit(1);
}

export const env = Object.freeze(parsed.data);

