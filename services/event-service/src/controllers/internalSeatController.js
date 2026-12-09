const Event = require('../models/Event');
const Seat = require('../models/Seat');
const { AppError } = require('../middleware/errorHandler');

async function reserveSeats(req, res) {
  const { bookingId, eventId, seatLabels } = req.validated.body;

  const eventExists = await Event.exists({ _id: eventId });
  if (!eventExists) {
    throw new AppError(404, 'Event not found');
  }

  const seatCount = await Seat.countDocuments({
    eventId,
    label: { $in: seatLabels },
  });
  if (seatCount !== seatLabels.length) {
    throw new AppError(400, 'Unknown seat label');
  }

  const alreadyReserved = await Seat.countDocuments({
    eventId,
    label: { $in: seatLabels },
    bookingId,
  });
  if (alreadyReserved === seatLabels.length) {
    return res.json({ reserved: true });
  }

  const result = await Seat.updateMany(
    {
      eventId,
      label: { $in: seatLabels },
      status: 'available',
    },
    {
      $set: { status: 'booked', bookingId },
    }
  );

  if (result.modifiedCount !== seatLabels.length) {
    await Seat.updateMany(
      { bookingId },
      {
        $set: { status: 'available' },
        $unset: { bookingId: 1 },
      }
    );
    return res.status(409).json({ error: { message: 'Seat not available' } });
  }

  return res.json({ reserved: true });
}

async function releaseSeats(req, res) {
  const { bookingId } = req.validated.body;

  const result = await Seat.updateMany(
    { bookingId },
    {
      $set: { status: 'available' },
      $unset: { bookingId: 1 },
    }
  );

  res.json({ released: result.modifiedCount });
}

module.exports = { reserveSeats, releaseSeats };
