import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { ROLES } from '../config/constants.js';
import { ConflictError, NotFoundError, UnauthorizedError } from '../lib/errors.js';

export class AuthService {
  constructor({ userRepository, jwtSecret, jwtExpiresIn, bcryptRounds }) {
    this.userRepository = userRepository;
    this.jwtSecret = jwtSecret;
    this.jwtExpiresIn = jwtExpiresIn;
    this.bcryptRounds = bcryptRounds;
  }

  async register({ name, email, password }) {
    const normalizedEmail = email.trim().toLowerCase();
    const existing = await this.userRepository.findByEmail(normalizedEmail);
    if (existing) {
      throw new ConflictError('Email is already registered');
    }

    const passwordHash = await bcrypt.hash(password, this.bcryptRounds);
    // Public registration always creates standard USER accounts; ADMINs are seeded/promoted.
    const user = await this.userRepository.create({
      name: name.trim(),
      email: normalizedEmail,
      passwordHash,
      role: ROLES.USER,
    });

    const token = this.#signToken(user);
    return { user, token };
  }

  async login({ email, password }) {
    const normalizedEmail = email.trim().toLowerCase();
    const userRecord = await this.userRepository.findByEmail(normalizedEmail);
    if (!userRecord) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const isMatch = await bcrypt.compare(password, userRecord.passwordHash);
    if (!isMatch) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const user = {
      id: userRecord.id,
      name: userRecord.name,
      email: userRecord.email,
      role: userRecord.role,
      createdAt: userRecord.createdAt,
    };

    const token = this.#signToken(user);
    return { user, token };
  }

  async getProfile(userId) {
    const user = await this.userRepository.findById(userId);
    if (!user) {
      throw new NotFoundError('User not found');
    }
    return user;
  }

  #signToken(user) {
    return jwt.sign(
      {
        email: user.email,
        role: user.role,
      },
      this.jwtSecret,
      {
        subject: user.id,
        expiresIn: this.jwtExpiresIn,
      }
    );
  }
}

