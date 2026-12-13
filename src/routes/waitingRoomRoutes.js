import { Router } from 'express';
import { z } from 'zod';
import { ROLES } from '../config/constants.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const showIdParamSchema = z.object({
  id: z.string().uuid(),
});

const configureSchema = z.object({
  enabled: z.boolean(),
  admitPerSecond: z.number().int().min(1).max(5000).optional().default(20),
  tokenTtlSeconds: z.number().int().min(10).max(900).optional().default(120),
});

export function createWaitingRoomRouter(waitingRoomController) {
  const router = Router();

  router.post(
    '/admin/shows/:id/waiting-room',
    authenticate,
    requireRole(ROLES.ADMIN),
    validate(showIdParamSchema, 'params'),
    validate(configureSchema),
    waitingRoomController.configure
  );

  router.post(
    '/shows/:id/queue/join',
    authenticate,
    validate(showIdParamSchema, 'params'),
    waitingRoomController.join
  );

  router.get(
    '/shows/:id/queue/status',
    authenticate,
    validate(showIdParamSchema, 'params'),
    waitingRoomController.status
  );

  return router;
}
