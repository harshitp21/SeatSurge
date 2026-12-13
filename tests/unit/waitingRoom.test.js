import crypto from 'node:crypto';
import { ForbiddenError } from '../../src/lib/errors.js';
import { WaitingRoomService } from '../../src/services/WaitingRoomService.js';
import { MockRedis } from '../helpers/mockRedis.js';

describe('WaitingRoomService', () => {
  const showId = crypto.randomUUID();
  const showRepo = { findById: async (id) => (id === showId ? { id: showId } : null) };

  test('FIFO queue ordering, batch admission, and token validation', async () => {
    const redis = new MockRedis();
    const wr = new WaitingRoomService({ showRepository: showRepo, redis });

    await wr.configureWaitingRoom({
      showId,
      enabled: true,
      admitPerSecond: 2,
      tokenTtlSeconds: 60,
    });

    const u1 = await wr.joinQueue({ showId, userId: 'user-1' });
    await new Promise((r) => setTimeout(r, 5));
    const u2 = await wr.joinQueue({ showId, userId: 'user-2' });
    await new Promise((r) => setTimeout(r, 5));
    const u3 = await wr.joinQueue({ showId, userId: 'user-3' });

    expect(u1.position).toBe(1);
    expect(u2.position).toBe(2);
    expect(u3.position).toBe(3);

    // Admit batch of 2 -> user-1 and user-2 get tokens, user-3 moves to position 1
    const admitted = await wr.processAllActiveQueues();
    expect(admitted).toBeUndefined();

    const s1 = await wr.getStatus({ showId, userId: 'user-1' });
    const s2 = await wr.getStatus({ showId, userId: 'user-2' });
    const s3 = await wr.getStatus({ showId, userId: 'user-3' });

    expect(s1.status).toBe('ADMITTED');
    expect(s1.admissionToken).toBeTruthy();
    expect(s2.status).toBe('ADMITTED');
    expect(s3.status).toBe('QUEUED');
    expect(s3.position).toBe(1);

    // Valid token passes assertCanHold, missing/wrong token throws ForbiddenError
    await expect(
      wr.assertCanHold({ showId, userId: 'user-1', admissionToken: s1.admissionToken })
    ).resolves.toBeUndefined();

    await expect(
      wr.assertCanHold({ showId, userId: 'user-3', admissionToken: null })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      wr.assertCanHold({ showId, userId: 'user-1', admissionToken: 'wrong-token' })
    ).rejects.toThrow(ForbiddenError);
  });
});
