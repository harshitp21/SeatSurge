import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';

const uuidParamSchema = z.object({
  id: z.string().uuid(),
});

export function createCatalogRouter(catalogController) {
  const router = Router();

  router.get('/events', catalogController.listEvents);
  router.get('/events/:id', validate(uuidParamSchema, 'params'), catalogController.getEventById);
  router.get('/shows/:id', validate(uuidParamSchema, 'params'), catalogController.getShowById);
  router.get('/shows/:id/seats', validate(uuidParamSchema, 'params'), catalogController.getShowSeats);

  return router;
}

