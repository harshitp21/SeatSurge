import { Router } from 'express';
import { z } from 'zod';
import { MAX_SEATS_PER_HOLD } from '../config/constants.js';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const showIdParamSchema = z.object({
  id: z.string().uuid(),
});

const holdIdParamSchema = z.object({
  holdId: z.string().uuid(),
});

const createHoldBodySchema = z.object({
  seatIds: z
    .array(z.string().uuid())
    .min(1)
    .max(MAX_SEATS_PER_HOLD)
    .refine((ids) => new Set(ids).size === ids.length, {
      message: 'Duplicate seatIds are not allowed',
    }),
  admissionToken: z.string().min(1).optional(),
});

export function createHoldRouter(holdController, { holdRateLimiter = null } = {}) {
  const router = Router();
  const middlewares = [authenticate];
  if (holdRateLimiter) {
    middlewares.push(holdRateLimiter);
  }

  router.post(
    '/shows/:id/holds',
    ...middlewares,
    validate(showIdParamSchema, 'params'),
    validate(createHoldBodySchema),
    holdController.createHold
  );

  router.delete(
    '/holds/:holdId',
    authenticate,
    validate(holdIdParamSchema, 'params'),
    holdController.releaseHold
  );

  return router;
}
