const express = require('express');
const validate = require('../middleware/validate');
const { authenticate, requireRole } = require('../middleware/auth');
const {
  createEventSchema,
  listEventsQuerySchema,
  eventIdParamsSchema,
} = require('../validators/eventValidators');
const {
  createEvent,
  listEvents,
  getEvent,
  getEventSeats,
} = require('../controllers/eventController');

const router = express.Router();

router.post(
  '/',
  authenticate,
  requireRole('admin'),
  validate(createEventSchema),
  createEvent
);
router.get('/', validate(listEventsQuerySchema, 'query'), listEvents);
router.get('/:id', validate(eventIdParamsSchema, 'params'), getEvent);
router.get('/:id/seats', validate(eventIdParamsSchema, 'params'), getEventSeats);

module.exports = router;
