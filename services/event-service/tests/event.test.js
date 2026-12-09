const request = require('supertest');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

process.env.PORT = '4002';
process.env.MONGO_URI = 'mongodb://127.0.0.1:27017/event_test';
process.env.JWT_SECRET = 'test-jwt-secret-key-at-least-32-characters';
process.env.INTERNAL_API_KEY = 'test-internal-api-key-1234';
process.env.LOG_LEVEL = 'silent';

const app = require('../src/app');
const Event = require('../src/models/Event');
const Seat = require('../src/models/Seat');

let mongoServer;

function signToken(role = 'user') {
  const sub = new mongoose.Types.ObjectId().toString();
  return jwt.sign({ sub, role }, process.env.JWT_SECRET, { expiresIn: '15m' });
}

function futureDate(hoursAhead = 24) {
  return new Date(Date.now() + hoursAhead * 60 * 60 * 1000).toISOString();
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

describe('event-service', () => {
  test('admin can create event and seats are generated correctly', async () => {
    const adminToken = signToken('admin');
    const res = await request(app)
      .post('/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Rock Concert',
        venue: 'City Arena',
        date: futureDate(48),
        priceMinor: 150000,
        totalSeats: 15,
      });

    expect(res.status).toBe(201);
    expect(res.body.title).toBe('Rock Concert');
    expect(res.body.totalSeats).toBe(15);

    const seatsRes = await request(app).get(`/events/${res.body._id}/seats`);
    expect(seatsRes.status).toBe(200);
    expect(seatsRes.body).toHaveLength(15);
    expect(seatsRes.body.map((s) => s.label)).toEqual([
      'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10',
      'B1', 'B2', 'B3', 'B4', 'B5',
    ]);
    expect(seatsRes.body.every((s) => s.status === 'available')).toBe(true);

    const detailRes = await request(app).get(`/events/${res.body._id}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.availableSeats).toBe(15);
  });

  test('non-admin user gets 403 on event creation', async () => {
    const userToken = signToken('user');
    const res = await request(app)
      .post('/events')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        title: 'Jazz Night',
        venue: 'Blue Hall',
        date: futureDate(24),
        priceMinor: 50000,
        totalSeats: 20,
      });

    expect(res.status).toBe(403);
  });

  test('validation failures return 400', async () => {
    const adminToken = signToken('admin');

    const pastRes = await request(app)
      .post('/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Past Event',
        venue: 'Hall',
        date: new Date(Date.now() - 3600 * 1000).toISOString(),
        priceMinor: 1000,
        totalSeats: 10,
      });
    expect(pastRes.status).toBe(400);

    const seatsRes = await request(app)
      .post('/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Too Many Seats',
        venue: 'Stadium',
        date: futureDate(24),
        priceMinor: 1000,
        totalSeats: 261,
      });
    expect(seatsRes.status).toBe(400);

    const badIdRes = await request(app).get('/events/not-an-id');
    expect(badIdRes.status).toBe(400);
  });

  test('cursor pagination across at least 3 pages has no duplicates or gaps', async () => {
    const adminId = new mongoose.Types.ObjectId();
    const baseTime = Date.now() + 24 * 60 * 60 * 1000;

    await Event.insertMany([
      { title: 'E1', venue: 'V', date: new Date(baseTime + 1000), priceMinor: 100, totalSeats: 5, createdBy: adminId },
      { title: 'E2', venue: 'V', date: new Date(baseTime + 2000), priceMinor: 100, totalSeats: 5, createdBy: adminId },
      { title: 'E3', venue: 'V', date: new Date(baseTime + 2000), priceMinor: 100, totalSeats: 5, createdBy: adminId },
      { title: 'E4', venue: 'V', date: new Date(baseTime + 3000), priceMinor: 100, totalSeats: 5, createdBy: adminId },
      { title: 'E5', venue: 'V', date: new Date(baseTime + 4000), priceMinor: 100, totalSeats: 5, createdBy: adminId },
      { title: 'E6', venue: 'V', date: new Date(baseTime + 5000), priceMinor: 100, totalSeats: 5, createdBy: adminId },
      { title: 'E7', venue: 'V', date: new Date(baseTime + 6000), priceMinor: 100, totalSeats: 5, createdBy: adminId },
    ]);

    const pages = [];
    let cursor = null;

    do {
      const query = cursor ? `?limit=3&cursor=${encodeURIComponent(cursor)}` : '?limit=3';
      const res = await request(app).get(`/events${query}`);
      expect(res.status).toBe(200);
      pages.push(res.body.items);
      cursor = res.body.nextCursor;
    } while (cursor !== null);

    expect(pages).toHaveLength(3);
    expect(pages.map((p) => p.length)).toEqual([3, 3, 1]);

    const allIds = pages.flat().map((item) => item._id);
    expect(new Set(allIds).size).toBe(7);
  });

  test('internal routes reject missing or wrong x-internal-key', async () => {
    const payload = {
      bookingId: new mongoose.Types.ObjectId().toString(),
      eventId: new mongoose.Types.ObjectId().toString(),
      seatLabels: ['A1'],
    };

    const missing = await request(app).post('/internal/seats/reserve').send(payload);
    expect(missing.status).toBe(401);

    const wrong = await request(app)
      .post('/internal/seats/reserve')
      .set('x-internal-key', 'wrong-key-1234567890')
      .send(payload);
    expect(wrong.status).toBe(401);
  });

  test('reserve success, idempotent retry, unknown label 400, and safe double release', async () => {
    const adminToken = signToken('admin');
    const createRes = await request(app)
      .post('/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Comedy Show',
        venue: 'Club',
        date: futureDate(24),
        priceMinor: 25000,
        totalSeats: 10,
      });

    const eventId = createRes.body._id;
    const bookingId = new mongoose.Types.ObjectId().toString();

    const unknownRes = await request(app)
      .post('/internal/seats/reserve')
      .set('x-internal-key', process.env.INTERNAL_API_KEY)
      .send({ bookingId, eventId, seatLabels: ['Z9'] });
    expect(unknownRes.status).toBe(400);

    const firstReserve = await request(app)
      .post('/internal/seats/reserve')
      .set('x-internal-key', process.env.INTERNAL_API_KEY)
      .send({ bookingId, eventId, seatLabels: ['A1', 'A2'] });
    expect(firstReserve.status).toBe(200);
    expect(firstReserve.body).toEqual({ reserved: true });

    const retryReserve = await request(app)
      .post('/internal/seats/reserve')
      .set('x-internal-key', process.env.INTERNAL_API_KEY)
      .send({ bookingId, eventId, seatLabels: ['A1', 'A2'] });
    expect(retryReserve.status).toBe(200);
    expect(retryReserve.body).toEqual({ reserved: true });

    const bookedSeats = await Seat.find({ eventId, status: 'booked' }).lean();
    expect(bookedSeats).toHaveLength(2);

    const firstRelease = await request(app)
      .post('/internal/seats/release')
      .set('x-internal-key', process.env.INTERNAL_API_KEY)
      .send({ bookingId });
    expect(firstRelease.status).toBe(200);
    expect(firstRelease.body).toEqual({ released: 2 });

    const secondRelease = await request(app)
      .post('/internal/seats/release')
      .set('x-internal-key', process.env.INTERNAL_API_KEY)
      .send({ bookingId });
    expect(secondRelease.status).toBe(200);
    expect(secondRelease.body).toEqual({ released: 0 });
  });
});
