export class CatalogController {
  constructor(catalogService) {
    this.catalogService = catalogService;
  }

  #shouldBypassCache(req) {
    return req.query.noCache === '1' || req.query.noCache === 'true' || req.get('x-bypass-cache') === 'true';
  }

  listEvents = async (req, res, next) => {
    try {
      const events = await this.catalogService.listEvents({
        bypassCache: this.#shouldBypassCache(req),
      });
      res.status(200).json({ events });
    } catch (err) {
      next(err);
    }
  };

  getEventById = async (req, res, next) => {
    try {
      const event = await this.catalogService.getEventById(req.params.id, {
        bypassCache: this.#shouldBypassCache(req),
      });
      res.status(200).json({ event });
    } catch (err) {
      next(err);
    }
  };

  getShowById = async (req, res, next) => {
    try {
      const show = await this.catalogService.getShowById(req.params.id, {
        bypassCache: this.#shouldBypassCache(req),
      });
      res.status(200).json({ show });
    } catch (err) {
      next(err);
    }
  };

  getShowSeats = async (req, res, next) => {
    try {
      const seatMap = await this.catalogService.getShowSeats(req.params.id, {
        bypassCache: this.#shouldBypassCache(req),
      });
      res.status(200).json(seatMap);
    } catch (err) {
      next(err);
    }
  };
}

