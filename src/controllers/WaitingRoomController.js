export class WaitingRoomController {
  constructor(waitingRoomService) {
    this.waitingRoomService = waitingRoomService;
  }

  configure = async (req, res, next) => {
    try {
      const result = await this.waitingRoomService.configureWaitingRoom({
        showId: req.params.id,
        enabled: req.body.enabled,
        admitPerSecond: req.body.admitPerSecond,
        tokenTtlSeconds: req.body.tokenTtlSeconds,
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };

  join = async (req, res, next) => {
    try {
      const result = await this.waitingRoomService.joinQueue({
        showId: req.params.id,
        userId: req.user.id,
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };

  status = async (req, res, next) => {
    try {
      const result = await this.waitingRoomService.getStatus({
        showId: req.params.id,
        userId: req.user.id,
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };
}
