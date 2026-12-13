export class AdminController {
  constructor(adminService) {
    this.adminService = adminService;
  }

  createVenue = async (req, res, next) => {
    try {
      const venue = await this.adminService.createVenue(req.body);
      res.status(201).json({ venue });
    } catch (err) {
      next(err);
    }
  };

  listVenues = async (_req, res, next) => {
    try {
      const venues = await this.adminService.listVenues();
      res.status(200).json({ venues });
    } catch (err) {
      next(err);
    }
  };

  getVenue = async (req, res, next) => {
    try {
      const venue = await this.adminService.getVenue(req.params.id);
      res.status(200).json({ venue });
    } catch (err) {
      next(err);
    }
  };

  createEvent = async (req, res, next) => {
    try {
      const event = await this.adminService.createEvent(req.body);
      res.status(201).json({ event });
    } catch (err) {
      next(err);
    }
  };

  createShow = async (req, res, next) => {
    try {
      const show = await this.adminService.createShow(req.body);
      res.status(201).json({ show });
    } catch (err) {
      next(err);
    }
  };
}

