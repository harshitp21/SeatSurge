export class HoldController {
  constructor(holdService) {
    this.holdService = holdService;
  }

  createHold = async (req, res, next) => {
    try {
      const admissionToken = req.get('x-admission-token') || req.body.admissionToken || null;
      const hold = await this.holdService.createHold({
        userId: req.user.id,
        showId: req.params.id,
        seatIds: req.body.seatIds,
        admissionToken,
      });
      res.status(201).json(hold);
    } catch (err) {
      next(err);
    }
  };

  releaseHold = async (req, res, next) => {
    try {
      const result = await this.holdService.releaseHold({
        holdId: req.params.holdId,
        userId: req.user.id,
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };
}
