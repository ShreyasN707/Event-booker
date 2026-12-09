const mongoose = require('mongoose');
const Event = require('../models/Event');
const Seat = require('../models/Seat');
const { AppError } = require('../middleware/errorHandler');

function generateSeatLabels(totalSeats) {
  const labels = [];
  for (let i = 0; i < totalSeats; i += 1) {
    const row = String.fromCharCode(65 + Math.floor(i / 10));
    const col = (i % 10) + 1;
    labels.push(`${row}${col}`);
  }
  return labels;
}

function encodeCursor(item) {
  const payload = {
    date: item.date.toISOString(),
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
    typeof parsed.date !== 'string' ||
    typeof parsed.id !== 'string' ||
    !mongoose.isValidObjectId(parsed.id)
  ) {
    throw new AppError(400, 'Invalid cursor');
  }

  const date = new Date(parsed.date);
  if (Number.isNaN(date.getTime())) {
    throw new AppError(400, 'Invalid cursor');
  }

  return { date, id: new mongoose.Types.ObjectId(parsed.id) };
}

async function createEvent(req, res) {
  const { title, venue, date, priceMinor, totalSeats } = req.validated.body;

  const event = await Event.create({
    title,
    venue,
    date,
    priceMinor,
    totalSeats,
    createdBy: req.user.id,
  });

  const labels = generateSeatLabels(totalSeats);
  const seats = labels.map((label) => ({
    eventId: event._id,
    label,
  }));

  try {
    await Seat.insertMany(seats);
  } catch (err) {
    await Seat.deleteMany({ eventId: event._id });
    await Event.deleteOne({ _id: event._id });
    throw err;
  }

  res.status(201).json(event);
}

async function listEvents(req, res) {
  const { q, limit, cursor } = req.validated.query;
  const conditions = [{ date: { $gt: new Date() } }];

  if (q) {
    conditions.push({ $text: { $search: q } });
  }

  if (cursor) {
    const cursorPos = decodeCursor(cursor);
    conditions.push({
      $or: [
        { date: { $gt: cursorPos.date } },
        { date: cursorPos.date, _id: { $gt: cursorPos.id } },
      ],
    });
  }

  const filter = conditions.length === 1 ? conditions[0] : { $and: conditions };
  const rows = await Event.find(filter)
    .sort({ date: 1, _id: 1 })
    .limit(limit + 1)
    .lean();

  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor = hasMore ? encodeCursor(items[items.length - 1]) : null;

  res.json({ items, nextCursor });
}

async function getEvent(req, res) {
  const { id } = req.validated.params;
  const event = await Event.findById(id).lean();
  if (!event) {
    throw new AppError(404, 'Event not found');
  }

  const availableSeats = await Seat.countDocuments({
    eventId: id,
    status: 'available',
  });

  res.json({ ...event, availableSeats });
}

async function getEventSeats(req, res) {
  const { id } = req.validated.params;
  const exists = await Event.exists({ _id: id });
  if (!exists) {
    throw new AppError(404, 'Event not found');
  }

  const seats = await Seat.find({ eventId: id })
    .select('label status -_id')
    .sort({ _id: 1 })
    .lean();

  res.json(seats);
}

module.exports = {
  createEvent,
  listEvents,
  getEvent,
  getEventSeats,
};
