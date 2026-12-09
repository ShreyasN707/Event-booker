const express = require('express');
const validate = require('../middleware/validate');
const { authenticate } = require('../middleware/auth');
const {
  idempotencyHeaderSchema,
  createBookingSchema,
  listBookingsQuerySchema,
  bookingIdParamsSchema,
} = require('../validators/bookingValidators');
const {
  createBooking,
  listMyBookings,
  cancelBooking,
} = require('../controllers/bookingController');

const router = express.Router();

router.use(authenticate);

router.post(
  '/',
  validate(idempotencyHeaderSchema, 'headers'),
  validate(createBookingSchema, 'body'),
  createBooking
);
router.get('/me', validate(listBookingsQuerySchema, 'query'), listMyBookings);
router.delete('/:id', validate(bookingIdParamsSchema, 'params'), cancelBooking);

module.exports = router;
