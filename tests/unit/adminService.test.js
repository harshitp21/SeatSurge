import { AdminService, buildSeatGrid, indexToRowLabel } from '../../src/services/AdminService.js';
import { NotFoundError, ValidationError } from '../../src/lib/errors.js';

describe('AdminService & seat grid generation', () => {
  test('indexToRowLabel generates Excel-style row labels', () => {
    expect(indexToRowLabel(0)).toBe('A');
    expect(indexToRowLabel(25)).toBe('Z');
    expect(indexToRowLabel(26)).toBe('AA');
  });

  test('buildSeatGrid generates rows x seats with category pricing', () => {
    const seats = buildSeatGrid({
      rows: 3,
      seatsPerRow: 4,
      categories: [{ rows: ['A'], category: 'VIP', basePrice: 12000 }],
      defaultCategory: 'STANDARD',
      defaultPrice: 5000,
    });

    expect(seats).toHaveLength(12);
    expect(seats[0]).toEqual({ rowLabel: 'A', seatNumber: 1, category: 'VIP', basePrice: 12000 });
    expect(seats[4]).toEqual({ rowLabel: 'B', seatNumber: 1, category: 'STANDARD', basePrice: 5000 });
  });

  test('createShow validates event, venue, and sale window ordering', async () => {
    const adminService = new AdminService({
      venueRepository: { findById: async (id) => (id === 'venue-1' ? { id } : null) },
      eventRepository: { findById: async (id) => (id === 'event-1' ? { id } : null) },
      showRepository: { create: async (data) => ({ id: 'show-1', ...data }) },
    });

    await expect(
      adminService.createShow({
        eventId: 'missing-event',
        venueId: 'venue-1',
        startsAt: '2027-01-10T18:00:00.000Z',
        saleStartsAt: '2027-01-01T10:00:00.000Z',
        status: 'ON_SALE',
      })
    ).rejects.toThrow(NotFoundError);

    await expect(
      adminService.createShow({
        eventId: 'event-1',
        venueId: 'venue-1',
        startsAt: '2027-01-01T10:00:00.000Z',
        saleStartsAt: '2027-01-10T18:00:00.000Z',
        status: 'ON_SALE',
      })
    ).rejects.toThrow(ValidationError);

    const show = await adminService.createShow({
      eventId: 'event-1',
      venueId: 'venue-1',
      startsAt: '2027-01-10T18:00:00.000Z',
      saleStartsAt: '2027-01-01T10:00:00.000Z',
      status: 'ON_SALE',
    });

    expect(show.id).toBe('show-1');
    expect(show.status).toBe('ON_SALE');
  });
});

