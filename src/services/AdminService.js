import { NotFoundError, ValidationError } from '../lib/errors.js';

/**
 * Converts a 0-based row index into an alphabetic label (0 -> A, 25 -> Z, 26 -> AA).
 */
export function indexToRowLabel(index) {
  let n = index;
  let label = '';
  while (n >= 0) {
    label = String.fromCharCode((n % 26) + 65) + label;
    n = Math.floor(n / 26) - 1;
  }
  return label;
}

/**
 * Builds the flat seat array for a venue from a compact grid definition.
 */
export function buildSeatGrid({
  rows,
  seatsPerRow,
  categories = [],
  defaultCategory = 'STANDARD',
  defaultPrice = 5000,
}) {
  const rowLabels = Array.isArray(rows)
    ? rows.map((r) => r.trim().toUpperCase())
    : Array.from({ length: rows }, (_, i) => indexToRowLabel(i));

  const uniqueRows = new Set(rowLabels);
  if (uniqueRows.size !== rowLabels.length) {
    throw new ValidationError('Row labels must be unique');
  }

  const categoryByRow = new Map();
  for (const rule of categories) {
    for (const rowLabel of rule.rows) {
      categoryByRow.set(rowLabel.trim().toUpperCase(), {
        category: rule.category,
        basePrice: rule.basePrice,
      });
    }
  }

  const seats = [];
  for (const rowLabel of rowLabels) {
    const pricing = categoryByRow.get(rowLabel) || {
      category: defaultCategory,
      basePrice: defaultPrice,
    };

    for (let seatNumber = 1; seatNumber <= seatsPerRow; seatNumber += 1) {
      seats.push({
        rowLabel,
        seatNumber,
        category: pricing.category,
        basePrice: pricing.basePrice,
      });
    }
  }

  return seats;
}

export class AdminService {
  constructor({ venueRepository, eventRepository, showRepository, catalogService = null }) {
    this.venueRepository = venueRepository;
    this.eventRepository = eventRepository;
    this.showRepository = showRepository;
    this.catalogService = catalogService;
  }

  async createVenue({ name, city, rows, seatsPerRow, categories, defaultCategory, defaultPrice }) {
    const seats = buildSeatGrid({
      rows,
      seatsPerRow,
      categories,
      defaultCategory,
      defaultPrice,
    });

    return this.venueRepository.createWithSeats(
      { name: name.trim(), city: city.trim() },
      seats
    );
  }

  async listVenues() {
    return this.venueRepository.list();
  }

  async getVenue(venueId) {
    const venue = await this.venueRepository.findById(venueId);
    if (!venue) {
      throw new NotFoundError('Venue not found');
    }
    const seats = await this.venueRepository.findSeatsByVenueId(venueId);
    return { ...venue, seats };
  }

  async createEvent({ title, description = '' }) {
    const event = await this.eventRepository.create({
      title: title.trim(),
      description: description.trim(),
    });
    if (this.catalogService) {
      await this.catalogService.invalidateEventsList();
    }
    return event;
  }

  async createShow({ eventId, venueId, startsAt, saleStartsAt, status }) {
    const [event, venue] = await Promise.all([
      this.eventRepository.findById(eventId),
      this.venueRepository.findById(venueId),
    ]);

    if (!event) {
      throw new NotFoundError('Event not found');
    }
    if (!venue) {
      throw new NotFoundError('Venue not found');
    }

    const startsAtDate = new Date(startsAt);
    const saleStartsAtDate = new Date(saleStartsAt);
    if (saleStartsAtDate > startsAtDate) {
      throw new ValidationError('saleStartsAt must be before or equal to startsAt');
    }

    const show = await this.showRepository.create({
      eventId,
      venueId,
      startsAt: startsAtDate.toISOString(),
      saleStartsAt: saleStartsAtDate.toISOString(),
      status,
    });
    if (this.catalogService) {
      await this.catalogService.invalidateEvent(eventId);
    }
    return show;
  }
}

