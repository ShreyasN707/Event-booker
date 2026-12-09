const express = require('express');
const validate = require('../middleware/validate');
const requireInternalKey = require('../middleware/internalAuth');
const {
  reserveSeatsSchema,
  releaseSeatsSchema,
} = require('../validators/eventValidators');
const {
  reserveSeats,
  releaseSeats,
} = require('../controllers/internalSeatController');

const router = express.Router();

router.use(requireInternalKey);
router.post('/seats/reserve', validate(reserveSeatsSchema), reserveSeats);
router.post('/seats/release', validate(releaseSeatsSchema), releaseSeats);

module.exports = router;
