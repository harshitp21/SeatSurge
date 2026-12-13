import pino from 'pino';
import { env } from '../config/env.js';

// Keep logs disabled or quiet during unit tests unless explicitly overridden.
const level = env.NODE_ENV === 'test' && !process.env.LOG_LEVEL ? 'silent' : env.LOG_LEVEL;

export const logger = pino({
  level,
  redact: {
    paths: ['req.headers.authorization', 'password', 'passwordHash'],
    censor: '[REDACTED]',
  },
});

