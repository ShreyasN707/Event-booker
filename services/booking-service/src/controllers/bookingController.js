const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const eventClient = require('../clients/eventClient');
const { AppError } = require('../middleware/errorHandler');

function encodeCursor(item) {
  const payload = {
    createdAt: item.createdAt.toISOString(),
    id: item._id.toString(),
  };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeCursor(cursor) {
  let parsed;
  try {
    const json = Buffer.from(cursor, 'base64url').toString('utf8');
    parsed = JSON.parse(json);
  } catch {
    throw new AppError(400, 'Invalid cursor');
  }

  if (
    !parsed ||
    typeof parsed.createdAt !== 'string' ||
    typeof parsed.id !== 'string' ||
    !mongoose.isValidObjectId(parsed.id)
  ) {
    throw new AppError(400, 'Invalid cursor');
  }

  const createdAt = new Date(parsed.createdAt);
  if (Number.isNaN(createdAt.getTime())) {
    throw new AppError(400, 'Invalid cursor');
  }

  return { createdAt, id: new mongoose.Types.ObjectId(parsed.id) };
}

async function createBooking(req, res) {
  const idempotencyKey = req.validated.headers['idempotency-key'];
  const { eventId, seatLabels } = req.validated.body;
  const userId = req.user.id;

  const existing = await Booking.findOne({ userId, idempotencyKey }).lean();
  if (existing) {
    return res.status(200).json(existing);
  }

  const eventRes = await eventClient.getEvent(eventId, req.id);
  if (eventRes.status === 404) {
    throw new AppError(404, 'Event not found');
  }
  if (eventRes.status >= 400) {
    throw new AppError(
      eventRes.status,
      eventRes.body?.error?.message || 'Invalid event'
    );
  }

  const eventDate = new Date(eventRes.body.date);
  if (Number.isNaN(eventDate.getTime()) || eventDate <= new Date()) {
    throw new AppError(400, 'Event date has passed');
  }

  let booking;
  try {
    booking = await Booking.create({
      userId,
      eventId,
      eventDate,
      seatLabels,
      amountMinor: eventRes.body.priceMinor * seatLabels.length,
      status: 'pending',
      idempotencyKey,
    });
  } catch (err) {
    if (err.code === 11000) {
      const duplicate = await Booking.findOne({ userId, idempotencyKey }).lean();
      if (duplicate) {
        return res.status(200).json(duplicate);
      }
    }
    throw err;
  }

  const reserveRes = await eventClient.reserveSeats(
    booking._id.toString(),
    eventId,
    seatLabels,
    req.id
  );

  if (reserveRes.status === 200) {
    const confirmed = await Booking.findOneAndUpdate(
      { _id: booking._id, status: 'pending' },
      { $set: { status: 'confirmed' } },
      { new: true }
    ).lean();

    if (!confirmed) {
      try {
        await eventClient.releaseSeats(booking._id.toString(), req.id);
      } catch {
      }
      throw new AppError(503, 'Booking could not be confirmed');
    }

    return res.status(201).json(confirmed);
  }

  await Booking.findOneAndUpdate(
    { _id: booking._id, status: 'pending' },
    { $set: { status: 'failed' } }
  );

  if (reserveRes.status === 409) {
    throw new AppError(409, 'Seat not available');
  }

  throw new AppError(
    reserveRes.status,
    reserveRes.body?.error?.message || 'Seat reservation failed'
  );
}

async function listMyBookings(req, res) {
  const { limit, cursor } = req.validated.query;
  const conditions = [{ userId: req.user.id }];

  if (cursor) {
    const cursorPos = decodeCursor(cursor);
    conditions.push({
      $or: [
        { createdAt: { $lt: cursorPos.createdAt } },
        { createdAt: cursorPos.createdAt, _id: { $lt: cursorPos.id } },
      ],
    });
  }

  const filter = conditions.length === 1 ? conditions[0] : { $and: conditions };
  const rows = await Booking.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean();

  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor = hasMore ? encodeCursor(items[items.length - 1]) : null;

  res.json({ items, nextCursor });
}

async function cancelBooking(req, res) {
  const { id } = req.validated.params;
  const booking = await Booking.findOne({ _id: id, userId: req.user.id }).lean();

  if (!booking) {
    throw new AppError(404, 'Booking not found');
  }

  if (booking.status === 'cancelled') {
    return res.status(200).json(booking);
  }

  if (booking.status !== 'confirmed' && booking.status !== 'cancelling') {
    throw new AppError(409, 'Booking cannot be cancelled');
  }

  if (new Date(booking.eventDate) <= new Date()) {
    throw new AppError(409, 'Event date has passed');
  }

  const cancelling = await Booking.findOneAndUpdate(
    {
      _id: id,
      userId: req.user.id,
      status: { $in: ['confirmed', 'cancelling'] },
    },
    { $set: { status: 'cancelling' } },
    { new: true }
  ).lean();

  if (!cancelling) {
    const latest = await Booking.findOne({ _id: id, userId: req.user.id }).lean();
    if (latest && latest.status === 'cancelled') {
      return res.status(200).json(latest);
    }
    throw new AppError(409, 'Booking cannot be cancelled');
  }

  try {
    await eventClient.releaseSeats(id, req.id);
  } catch {
    return res.status(202).json(cancelling);
  }

  const cancelled = await Booking.findOneAndUpdate(
    { _id: id, status: 'cancelling' },
    { $set: { status: 'cancelled' } },
    { new: true }
  ).lean();

  return res.status(200).json(cancelled || cancelling);
}

module.exports = {
  createBooking,
  listMyBookings,
  cancelBooking,
};
