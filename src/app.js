import express from 'express';
import { env } from './config/env.js';
import { requestContext } from './middleware/requestContext.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { UserRepository } from './repositories/UserRepository.js';
import { VenueRepository } from './repositories/VenueRepository.js';
import { EventRepository } from './repositories/EventRepository.js';
import { ShowRepository } from './repositories/ShowRepository.js';
import { AuthService } from './services/AuthService.js';
import { AdminService } from './services/AdminService.js';
import { AuthController } from './controllers/AuthController.js';
import { AdminController } from './controllers/AdminController.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createAdminRouter } from './routes/adminRoutes.js';

/**
 * Builds the Express application with constructor-injected dependencies.
 * Accepting overrides makes Supertest integration tests fast and deterministic.
 */
export function createApp(deps = {}) {
  const app = express();
  app.set('trust proxy', true);

  app.use(requestContext);
  app.use(express.json({ limit: '1mb' }));

  const userRepository = deps.userRepository || new UserRepository();
  const venueRepository = deps.venueRepository || new VenueRepository();
  const eventRepository = deps.eventRepository || new EventRepository();
  const showRepository = deps.showRepository || new ShowRepository();

  const authService =
    deps.authService ||
    new AuthService({
      userRepository,
      jwtSecret: env.JWT_SECRET,
      jwtExpiresIn: env.JWT_EXPIRES_IN,
      bcryptRounds: env.BCRYPT_ROUNDS,
    });

  const adminService =
    deps.adminService ||
    new AdminService({
      venueRepository,
      eventRepository,
      showRepository,
    });

  const authController = new AuthController(authService);
  const adminController = new AdminController(adminService);

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok', uptime: process.uptime() });
  });

  app.use('/auth', createAuthRouter(authController));
  app.use('/admin', createAdminRouter(adminController));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

