import express from 'express';
import { env } from './config/env.js';
import { pool as defaultPool } from './lib/db.js';
import { getRedis } from './lib/redis.js';
import { getQueues } from './lib/queues.js';
import { MetricsCollector } from './lib/metrics.js';
import { createRequestContext } from './middleware/requestContext.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { UserRepository } from './repositories/UserRepository.js';
import { VenueRepository } from './repositories/VenueRepository.js';
import { EventRepository } from './repositories/EventRepository.js';
import { ShowRepository } from './repositories/ShowRepository.js';
import { BookingRepository } from './repositories/BookingRepository.js';
import { AuthService } from './services/AuthService.js';
import { AdminService } from './services/AdminService.js';
import { CatalogService } from './services/CatalogService.js';
import { HoldService } from './services/HoldService.js';
import { BookingService } from './services/BookingService.js';
import { WaitingRoomService } from './services/WaitingRoomService.js';
import { AuthController } from './controllers/AuthController.js';
import { AdminController } from './controllers/AdminController.js';
import { CatalogController } from './controllers/CatalogController.js';
import { HoldController } from './controllers/HoldController.js';
import { BookingController } from './controllers/BookingController.js';
import { WaitingRoomController } from './controllers/WaitingRoomController.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createAdminRouter } from './routes/adminRoutes.js';
import { createCatalogRouter } from './routes/catalogRoutes.js';
import { createHoldRouter } from './routes/holdRoutes.js';
import { createBookingRouter } from './routes/bookingRoutes.js';
import { createWaitingRoomRouter } from './routes/waitingRoomRoutes.js';

/**
 * Builds the Express application with constructor-injected dependencies.
 * Accepting overrides makes Supertest integration tests fast and deterministic.
 */
export function createApp(deps = {}) {
  const app = express();
  app.set('trust proxy', true);

  const metrics = deps.metrics || new MetricsCollector();
  const isShuttingDown = deps.isShuttingDown || (() => false);
  const dbPool = deps.dbPool || defaultPool;

  app.use(createRequestContext(metrics));
  app.use(express.json({ limit: '1mb' }));

  const redisClient = deps.redis || getRedis();
  const userRepository = deps.userRepository || new UserRepository();
  const venueRepository = deps.venueRepository || new VenueRepository();
  const eventRepository = deps.eventRepository || new EventRepository();
  const showRepository = deps.showRepository || new ShowRepository();
  const bookingRepository = deps.bookingRepository || new BookingRepository();

  const authService =
    deps.authService ||
    new AuthService({
      userRepository,
      jwtSecret: env.JWT_SECRET,
      jwtExpiresIn: env.JWT_EXPIRES_IN,
      bcryptRounds: env.BCRYPT_ROUNDS,
    });

  const catalogService =
    deps.catalogService ||
    new CatalogService({
      eventRepository,
      showRepository,
      venueRepository,
      bookingRepository,
      redis: redisClient,
    });

  const adminService =
    deps.adminService ||
    new AdminService({
      venueRepository,
      eventRepository,
      showRepository,
      catalogService,
    });

  const waitingRoomService =
    deps.waitingRoomService ||
    new WaitingRoomService({
      showRepository,
      redis: redisClient,
    });

  const holdService =
    deps.holdService ||
    new HoldService({
      showRepository,
      venueRepository,
      bookingRepository,
      redis: redisClient,
      metrics,
      waitingRoomService,
    });

  const paymentQueue = deps.paymentQueue || {
    add: (...args) => getQueues().paymentQueue.add(...args),
  };

  const bookingService =
    deps.bookingService ||
    new BookingService({
      bookingRepository,
      showRepository,
      holdService,
      catalogService,
      paymentQueue,
      eventBus: deps.eventBus || null,
    });

  const rateLimitEnabled = deps.rateLimitEnabled ?? env.NODE_ENV !== 'test';
  const limits = {
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    globalIpMax: env.RATE_LIMIT_GLOBAL_IP_MAX,
    holdUserMax: env.RATE_LIMIT_HOLD_USER_MAX,
    holdIpMax: env.RATE_LIMIT_HOLD_IP_MAX,
    bookingUserMax: env.RATE_LIMIT_BOOKING_USER_MAX,
    bookingIpMax: env.RATE_LIMIT_BOOKING_IP_MAX,
    ...(deps.rateLimits || {}),
  };

  const globalRateLimiter = createRateLimiter({
    redis: redisClient,
    bucket: 'global',
    windowMs: limits.windowMs,
    ipLimit: limits.globalIpMax,
    enabled: rateLimitEnabled,
  });

  const holdRateLimiter = createRateLimiter({
    redis: redisClient,
    bucket: 'holds',
    windowMs: limits.windowMs,
    ipLimit: limits.holdIpMax,
    userLimit: limits.holdUserMax,
    enabled: rateLimitEnabled,
  });

  const bookingRateLimiter = createRateLimiter({
    redis: redisClient,
    bucket: 'bookings',
    windowMs: limits.windowMs,
    ipLimit: limits.bookingIpMax,
    userLimit: limits.bookingUserMax,
    enabled: rateLimitEnabled,
  });

  const authController = new AuthController(authService);
  const adminController = new AdminController(adminService);
  const catalogController = new CatalogController(catalogService);
  const holdController = new HoldController(holdService);
  const bookingController = new BookingController(bookingService);
  const waitingRoomController = new WaitingRoomController(waitingRoomService);

  app.get('/health', (_req, res) => {
    if (isShuttingDown()) {
      return res.status(503).json({ status: 'shutting_down' });
    }
    return res.status(200).json({
      status: 'ok',
      instanceId: process.env.INSTANCE_ID || 'local',
      uptime: process.uptime(),
    });
  });

  app.get('/ready', async (_req, res) => {
    if (isShuttingDown()) {
      return res.status(503).json({ status: 'shutting_down' });
    }

    const checks = { postgres: 'down', redis: 'down' };
    try {
      await dbPool.query('SELECT 1');
      checks.postgres = 'up';
    } catch {
      checks.postgres = 'down';
    }

    try {
      const pong = await redisClient.ping();
      checks.redis = pong === 'PONG' ? 'up' : 'down';
    } catch {
      checks.redis = 'down';
    }

    const ready = checks.postgres === 'up' && checks.redis === 'up';
    return res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'not_ready',
      checks,
    });
  });

  app.get('/metrics', (req, res) => {
    if (req.query.format === 'prometheus' || req.accepts(['json', 'text/plain']) === 'text/plain') {
      res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
      return res.status(200).send(metrics.toPrometheusText());
    }
    return res.status(200).json(metrics.snapshot());
  });

  app.use(globalRateLimiter);
  app.use('/auth', createAuthRouter(authController));
  app.use('/admin', createAdminRouter(adminController));
  app.use('/', createCatalogRouter(catalogController));
  app.use('/', createHoldRouter(holdController, { holdRateLimiter }));
  app.use('/', createBookingRouter(bookingController, { redis: redisClient, bookingRateLimiter }));
  app.use('/', createWaitingRoomRouter(waitingRoomController));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

