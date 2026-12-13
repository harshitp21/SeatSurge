import { Router } from 'express';
import { z } from 'zod';
import { ROLES, SHOW_STATUS } from '../config/constants.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const categoryRuleSchema = z.object({
  rows: z.array(z.string().trim().min(1).max(10)).min(1),
  category: z.string().trim().min(1).max(50),
  basePrice: z.number().int().nonnegative(),
});

const createVenueSchema = z.object({
  name: z.string().trim().min(2).max(150),
  city: z.string().trim().min(2).max(100),
  rows: z.union([
    z.number().int().min(1).max(50),
    z.array(z.string().trim().min(1).max(10)).min(1).max(50),
  ]),
  seatsPerRow: z.number().int().min(1).max(100),
  categories: z.array(categoryRuleSchema).optional().default([]),
  defaultCategory: z.string().trim().min(1).max(50).optional().default('STANDARD'),
  defaultPrice: z.number().int().nonnegative().optional().default(5000),
});

const createEventSchema = z.object({
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(2000).optional().default(''),
});

const createShowSchema = z.object({
  eventId: z.string().uuid(),
  venueId: z.string().uuid(),
  startsAt: z.string().datetime(),
  saleStartsAt: z.string().datetime(),
  status: z
    .enum([
      SHOW_STATUS.SCHEDULED,
      SHOW_STATUS.ON_SALE,
      SHOW_STATUS.SOLD_OUT,
      SHOW_STATUS.CANCELLED,
      SHOW_STATUS.COMPLETED,
    ])
    .optional()
    .default(SHOW_STATUS.ON_SALE),
});

const uuidParamSchema = z.object({
  id: z.string().uuid(),
});

export function createAdminRouter(adminController) {
  const router = Router();

  router.use(authenticate, requireRole(ROLES.ADMIN));

  router.post('/venues', validate(createVenueSchema), adminController.createVenue);
  router.get('/venues', adminController.listVenues);
  router.get('/venues/:id', validate(uuidParamSchema, 'params'), adminController.getVenue);
  router.post('/events', validate(createEventSchema), adminController.createEvent);
  router.post('/shows', validate(createShowSchema), adminController.createShow);

  return router;
}

