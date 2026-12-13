import { AuthService } from '../../src/services/AuthService.js';
import { ConflictError, UnauthorizedError } from '../../src/lib/errors.js';

function createInMemoryUserRepo() {
  const users = [];
  let seq = 1;

  return {
    async create({ name, email, passwordHash, role }) {
      const user = {
        id: `00000000-0000-4000-8000-00000000000${seq++}`,
        name,
        email,
        passwordHash,
        role,
        createdAt: new Date().toISOString(),
      };
      users.push(user);
      return { id: user.id, name: user.name, email: user.email, role: user.role, createdAt: user.createdAt };
    },
    async findByEmail(email) {
      return users.find((u) => u.email === email) || null;
    },
    async findById(id) {
      const u = users.find((user) => user.id === id);
      if (!u) return null;
      return { id: u.id, name: u.name, email: u.email, role: u.role, createdAt: u.createdAt };
    },
  };
}

describe('AuthService', () => {
  test('registers a new USER, hashes password, and issues JWT', async () => {
    const repo = createInMemoryUserRepo();
    const authService = new AuthService({
      userRepository: repo,
      jwtSecret: 'test-secret-minimum-16-chars',
      jwtExpiresIn: '1h',
      bcryptRounds: 4,
    });

    const result = await authService.register({
      name: 'Alice',
      email: 'Alice@Example.com',
      password: 'Password123!',
    });

    expect(result.user.email).toBe('alice@example.com');
    expect(result.user.role).toBe('USER');
    expect(result.user.passwordHash).toBeUndefined();
    expect(typeof result.token).toBe('string');

    const stored = await repo.findByEmail('alice@example.com');
    expect(stored.passwordHash).not.toBe('Password123!');
  });

  test('rejects duplicate email registration with ConflictError', async () => {
    const repo = createInMemoryUserRepo();
    const authService = new AuthService({
      userRepository: repo,
      jwtSecret: 'test-secret-minimum-16-chars',
      jwtExpiresIn: '1h',
      bcryptRounds: 4,
    });

    await authService.register({
      name: 'Alice',
      email: 'alice@example.com',
      password: 'Password123!',
    });

    await expect(
      authService.register({
        name: 'Alice Two',
        email: 'ALICE@example.com',
        password: 'Password123!',
      })
    ).rejects.toThrow(ConflictError);
  });

  test('logs in valid user and rejects bad password with UnauthorizedError', async () => {
    const repo = createInMemoryUserRepo();
    const authService = new AuthService({
      userRepository: repo,
      jwtSecret: 'test-secret-minimum-16-chars',
      jwtExpiresIn: '1h',
      bcryptRounds: 4,
    });

    await authService.register({
      name: 'Bob',
      email: 'bob@example.com',
      password: 'Password123!',
    });

    const loginResult = await authService.login({
      email: 'bob@example.com',
      password: 'Password123!',
    });
    expect(loginResult.user.email).toBe('bob@example.com');
    expect(typeof loginResult.token).toBe('string');

    await expect(
      authService.login({
        email: 'bob@example.com',
        password: 'WrongPassword!',
      })
    ).rejects.toThrow(UnauthorizedError);
  });
});

