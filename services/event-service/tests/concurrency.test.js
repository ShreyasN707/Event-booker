const request = require('supertest');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

process.env.PORT = '4002';
process.env.MONGO_URI = 'mongodb://127.0.0.1:27017/event_concurrency_test';
process.env.JWT_SECRET = 'test-jwt-secret-key-at-least-32-characters';
process.env.INTERNAL_API_KEY = 'test-internal-api-key-1234';
process.env.LOG_LEVEL = 'silent';

const app = require('../src/app');
const Event = require('../src/models/Event');
const Seat = require('../src/models/Seat');

let mongoServer;

function signAdminToken() {
  const sub = new mongoose.Types.ObjectId().toString();
  return jwt.sign({ sub, role: 'admin' }, process.env.JWT_SECRET, {
    expiresIn: '15m',
  });
}

async function createEvent(totalSeats = 10) {
  const res = await request(app)
    .post('/events')
    .set('Authorization', `Bearer ${signAdminToken()}`)
    .send({
      title: 'Concurrency Event',
      venue: 'Main Hall',
      date: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      priceMinor: 10000,
      totalSeats,
    });
  return res.body._id;
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  await Promise.all([Event.init(), Seat.init()]);
});

afterEach(async () => {
  await Promise.all([Event.deleteMany({}), Seat.deleteMany({})]);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('event-service concurrency', () => {
  test('50 parallel reserve requests for the same seat yield one 200 and 49 409s', async () => {
    const eventId = await createEvent(5);
    const bookingIds = Array.from({ length: 50 }, () =>
      new mongoose.Types.ObjectId().toString()
    );

    const responses = await Promise.all(
      bookingIds.map((bookingId) =>
        request(app)
          .post('/internal/seats/reserve')
          .set('x-internal-key', process.env.INTERNAL_API_KEY)
          .send({ bookingId, eventId, seatLabels: ['A1'] })
      )
    );

    const okCount = responses.filter((r) => r.status === 200).length;
    const conflictCount = responses.filter((r) => r.status === 409).length;

    expect(okCount).toBe(1);
    expect(conflictCount).toBe(49);

    const bookedSeats = await Seat.find({ eventId, status: 'booked' }).lean();
    expect(bookedSeats).toHaveLength(1);
    expect(bookedSeats[0].label).toBe('A1');
  });

  test('20 parallel overlapping multi-seat requests preserve seat ownership invariant', async () => {
    const eventId = await createEvent(6);
    const seatSets = [
      ['A1', 'A2'],
      ['A2', 'A3'],
      ['A3', 'A4'],
      ['A4', 'A5'],
      ['A5', 'A6'],
    ];

    const requests = Array.from({ length: 20 }, (_, i) => ({
      bookingId: new mongoose.Types.ObjectId().toString(),
      seatLabels: seatSets[i % seatSets.length],
    }));

    const responses = await Promise.all(
      requests.map((item) =>
        request(app)
          .post('/internal/seats/reserve')
          .set('x-internal-key', process.env.INTERNAL_API_KEY)
          .send({
            bookingId: item.bookingId,
            eventId,
            seatLabels: item.seatLabels,
          })
          .then((res) => ({ ...item, status: res.status }))
      )
    );

    const succeeded = responses.filter((r) => r.status === 200);
    const conflicted = responses.filter((r) => r.status === 409);

    expect(succeeded.length + conflicted.length).toBe(20);
    expect(succeeded.length).toBeGreaterThanOrEqual(1);

    const successMap = new Map(succeeded.map((r) => [r.bookingId, r.seatLabels]));
    const conflictIds = new Set(conflicted.map((r) => r.bookingId));

    const bookedSeats = await Seat.find({ eventId, status: 'booked' }).lean();

    const seatsByBooking = new Map();
    for (const seat of bookedSeats) {
      expect(seat.bookingId).toBeDefined();
      const idStr = seat.bookingId.toString();
      expect(conflictIds.has(idStr)).toBe(false);
      expect(successMap.has(idStr)).toBe(true);
      const list = seatsByBooking.get(idStr) || [];
      list.push(seat.label);
      seatsByBooking.set(idStr, list);
    }

    for (const [bookingId, expectedLabels] of successMap.entries()) {
      const actualLabels = (seatsByBooking.get(bookingId) || []).sort();
      expect(actualLabels).toEqual([...expectedLabels].sort());
    }
  });
});
