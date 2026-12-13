export class BookingController {
  constructor(bookingService) {
    this.bookingService = bookingService;
  }

  createBooking = async (req, res, next) => {
    try {
      const result = await this.bookingService.initiateCheckout({
        userId: req.user.id,
        holdId: req.body.holdId,
        idempotencyKey: req.idempotencyKey,
      });
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  };

  getBooking = async (req, res, next) => {
    try {
      const booking = await this.bookingService.getBookingById({
        bookingId: req.params.id,
        userId: req.user.id,
        role: req.user.role,
      });
      res.status(200).json({ booking });
    } catch (err) {
      next(err);
    }
  };

  listBookings = async (req, res, next) => {
    try {
      const bookings = await this.bookingService.listUserBookings(req.user.id);
      res.status(200).json({ bookings });
    } catch (err) {
      next(err);
    }
  };

  cancelBooking = async (req, res, next) => {
    try {
      const result = await this.bookingService.cancelBooking({
        bookingId: req.params.id,
        userId: req.user.id,
        role: req.user.role,
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };
}
