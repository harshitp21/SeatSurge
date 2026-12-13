import { pool, closePool } from '../src/lib/db.js';

const EXPECTED_SEATS = Number(process.env.EXPECTED_SEATS || 100);
const WAIT_TIMEOUT_MS = Number(process.env.WAIT_TIMEOUT_MS || 20000);

async function verify() {
  const { rows: shows } = await pool.query(
    `SELECT id FROM shows ORDER BY created_at DESC LIMIT 1`
  );
  if (shows.length === 0) {
    throw new Error('No show found in database');
  }
  const showId = process.env.SHOW_ID || shows[0].id;

  // Wait briefly for any in-flight BullMQ payment jobs to finish draining
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const { rows: pending } = await pool.query(
      `SELECT COUNT(*)::int AS count FROM bookings WHERE show_id = $1 AND status = 'PENDING'`,
      [showId]
    );
    if (pending[0].count === 0) break;
    await new Promise((r) => setTimeout(r, 500));
  }

  const [{ rows: bookedRows }, { rows: dupRows }, { rows: pendingRows }, { rows: confirmedRows }] =
    await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS count FROM booking_seats WHERE show_id = $1`, [showId]),
      pool.query(
        `SELECT seat_id, COUNT(*)::int AS count
         FROM booking_seats
         WHERE show_id = $1
         GROUP BY seat_id
         HAVING COUNT(*) > 1`,
        [showId]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS count FROM bookings WHERE show_id = $1 AND status = 'PENDING'`,
        [showId]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS count FROM bookings WHERE show_id = $1 AND status = 'CONFIRMED'`,
        [showId]
      ),
    ]);

  const summary = {
    showId,
    bookedSeats: bookedRows[0].count,
    expectedSeats: EXPECTED_SEATS,
    duplicateSeats: dupRows.length,
    pendingBookings: pendingRows[0].count,
    confirmedBookings: confirmedRows[0].count,
  };

  console.log('Flash-sale Postgres verification:', JSON.stringify(summary, null, 2));

  if (summary.duplicateSeats !== 0) {
    throw new Error(`Double-booking detected: ${summary.duplicateSeats} duplicate seats`);
  }
  if (summary.pendingBookings !== 0) {
    throw new Error(`Bookings stuck in PENDING: ${summary.pendingBookings}`);
  }
  if (summary.bookedSeats !== EXPECTED_SEATS) {
    throw new Error(`Expected ${EXPECTED_SEATS} booked seats, found ${summary.bookedSeats}`);
  }

  console.log('VERIFICATION PASSED: 0 duplicates, 0 stuck PENDING, exact seat count booked.');
}

verify()
  .then(() => closePool())
  .catch(async (err) => {
    console.error('VERIFICATION FAILED:', err.message);
    await closePool();
    process.exit(1);
  });
