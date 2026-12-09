const crypto = require('crypto');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

process.env.PORT = '4003';
process.env.MONGO_URI = 'mongodb://127.0.0.1:27017/booking_test';
process.env.JWT_SECRET = 'test-jwt-secret-key-at-least-32-characters';
process.env.INTERNAL_API_KEY = 'test-internal-api-key-1234';
process.env.EVENT_SERVICE_URL = 'http://127.0.0.1:4002';
process.env.LOG_LEVEL = 'silent';

jest.mock('../src/clients/eventClient');

const eventClient = require('../src/clients/eventClient');
const app = require('../src/app');
const Booking = require('../src/models/Booking');
const { AppError } = require('../src/middleware/errorHandler');
const reconcile = require('../src/jobs/reconcile');

let mongoServer;

function signToken(userId, role = 'user') {
  return jwt.sign({ sub: userId, role }, process.env.JWT_SECRET, {
    expiresIn: '15m',
  });
}

function futureDate(hoursAhead = 24) {
  return new Date(Date.now() + hoursAhead * 60 * 60 * 1000).toISOString();
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  await Booking.init();
});

beforeEach(() => {
  jest.clearAllMocks();
});

afterEach(async () => {
  await Booking.deleteMany({});
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('booking-service', () => {
  test('happy path creates confirmed booking', async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const eventId = new mongoose.Types.ObjectId().toString();
    const token = signToken(userId);
    const idempotencyKey = crypto.randomUUID();

    eventClient.getEvent.mockResolvedValue({
      status: 200,
      body: { _id: eventId, date: futureDate(), priceMinor: 50000 },
    });
    eventClient.reserveSeats.mockResolvedValue({
      status: 200,
      body: { reserved: true },
    });

    const res = await request(app)
      .post('/bookings')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', idempotencyKey)
      .send({ eventId, seatLabels: ['A1', 'A2'] });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe('confirmed');
    expect(res.body.amountMinor).toBe(100000);
    expect(res.body.seatLabels).toEqual(['A1', 'A2']);
    expect(eventClient.reserveSeats).toHaveBeenCalledTimes(1);
  });

  test('409 from event service marks booking as failed', async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const eventId = new mongoose.Types.ObjectId().toString();
    const token = signToken(userId);

    eventClient.getEvent.mockResolvedValue({
      status: 200,
      body: { _id: eventId, date: futureDate(), priceMinor: 25000 },
    });
    eventClient.reserveSeats.mockResolvedValue({
      status: 409,
      body: { error: { message: 'Seat not available' } },
    });

    const res = await request(app)
      .post('/bookings')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ eventId, seatLabels: ['A1'] });

    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe('Seat not available');

    const saved = await Booking.findOne({ userId }).lean();
    expect(saved.status).toBe('failed');
  });

  test('same Idempotency-Key returns existing booking without second reserve call', async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const eventId = new mongoose.Types.ObjectId().toString();
    const token = signToken(userId);
    const key = crypto.randomUUID();

    eventClient.getEvent.mockResolvedValue({
      status: 200,
      body: { _id: eventId, date: futureDate(), priceMinor: 10000 },
    });
    eventClient.reserveSeats.mockResolvedValue({
      status: 200,
      body: { reserved: true },
    });

    const first = await request(app)
      .post('/bookings')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send({ eventId, seatLabels: ['B1'] });

    const second = await request(app)
      .post('/bookings')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send({ eventId, seatLabels: ['B1'] });

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body._id).toBe(first.body._id);
    expect(eventClient.reserveSeats).toHaveBeenCalledTimes(1);
  });

  test('two parallel requests with the same Idempotency-Key create one booking', async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const eventId = new mongoose.Types.ObjectId().toString();
    const token = signToken(userId);
    const key = crypto.randomUUID();

    eventClient.getEvent.mockResolvedValue({
      status: 200,
      body: { _id: eventId, date: futureDate(), priceMinor: 10000 },
    });
    eventClient.reserveSeats.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ status: 200, body: { reserved: true } }), 30)
        )
    );

    const [res1, res2] = await Promise.all([
      request(app)
        .post('/bookings')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', key)
        .send({ eventId, seatLabels: ['C1'] }),
      request(app)
        .post('/bookings')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', key)
        .send({ eventId, seatLabels: ['C1'] }),
    ]);

    expect([res1.status, res2.status].sort()).toEqual([200, 201]);
    expect(res1.body._id).toBe(res2.body._id);

    const count = await Booking.countDocuments({ userId, idempotencyKey: key });
    expect(count).toBe(1);
  });

  test('deleting another user booking returns 404', async () => {
    const ownerId = new mongoose.Types.ObjectId();
    const otherId = new mongoose.Types.ObjectId().toString();
    const booking = await Booking.create({
      userId: ownerId,
      eventId: new mongoose.Types.ObjectId(),
      eventDate: new Date(Date.now() + 86400000),
      seatLabels: ['A1'],
      amountMinor: 10000,
      status: 'confirmed',
      idempotencyKey: crypto.randomUUID(),
    });

    const res = await request(app)
      .delete(`/bookings/${booking._id.toString()}`)
      .set('Authorization', `Bearer ${signToken(otherId)}`);

    expect(res.status).toBe(404);
  });

  test('cancel flow succeeds and second cancel is idempotent', async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const booking = await Booking.create({
      userId,
      eventId: new mongoose.Types.ObjectId(),
      eventDate: new Date(Date.now() + 86400000),
      seatLabels: ['A1'],
      amountMinor: 10000,
      status: 'confirmed',
      idempotencyKey: crypto.randomUUID(),
    });

    eventClient.releaseSeats.mockResolvedValue({
      status: 200,
      body: { released: 1 },
    });

    const first = await request(app)
      .delete(`/bookings/${booking._id.toString()}`)
      .set('Authorization', `Bearer ${signToken(userId)}`);

    expect(first.status).toBe(200);
    expect(first.body.status).toBe('cancelled');
    expect(eventClient.releaseSeats).toHaveBeenCalledTimes(1);

    const second = await request(app)
      .delete(`/bookings/${booking._id.toString()}`)
      .set('Authorization', `Bearer ${signToken(userId)}`);

    expect(second.status).toBe(200);
    expect(second.body.status).toBe('cancelled');
    expect(eventClient.releaseSeats).toHaveBeenCalledTimes(1);
  });

  test('unreachable event service leaves booking pending and returns 503', async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const eventId = new mongoose.Types.ObjectId().toString();

    eventClient.getEvent.mockResolvedValue({
      status: 200,
      body: { _id: eventId, date: futureDate(), priceMinor: 10000 },
    });
    eventClient.reserveSeats.mockRejectedValue(
      new AppError(503, 'Event service unavailable')
    );

    const res = await request(app)
      .post('/bookings')
      .set('Authorization', `Bearer ${signToken(userId)}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ eventId, seatLabels: ['D1'] });

    expect(res.status).toBe(503);

    const saved = await Booking.findOne({ userId }).lean();
    expect(saved.status).toBe('pending');
  });

  test('reconcile turns stale pending into failed and stale cancelling into cancelled', async () => {
    const userId = new mongoose.Types.ObjectId();
    const eventId = new mongoose.Types.ObjectId();
    const future = new Date(Date.now() + 86400000);
    const threeMinutesAgo = new Date(Date.now() - 3 * 60 * 1000);
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);

    const pendingDoc = {
      _id: new mongoose.Types.ObjectId(),
      userId,
      eventId,
      eventDate: future,
      seatLabels: ['A1'],
      amountMinor: 10000,
      status: 'pending',
      idempotencyKey: crypto.randomUUID(),
      createdAt: threeMinutesAgo,
      updatedAt: threeMinutesAgo,
    };

    const cancellingDoc = {
      _id: new mongoose.Types.ObjectId(),
      userId,
      eventId,
      eventDate: future,
      seatLabels: ['A2'],
      amountMinor: 10000,
      status: 'cancelling',
      idempotencyKey: crypto.randomUUID(),
      createdAt: twoMinutesAgo,
      updatedAt: twoMinutesAgo,
    };

    await Booking.collection.insertMany([pendingDoc, cancellingDoc]);

    eventClient.releaseSeats.mockResolvedValue({
      status: 200,
      body: { released: 1 },
    });

    await reconcile.run();

    expect(eventClient.releaseSeats).toHaveBeenCalledTimes(2);
    expect(eventClient.releaseSeats).toHaveBeenCalledWith(pendingDoc._id.toString());
    expect(eventClient.releaseSeats).toHaveBeenCalledWith(cancellingDoc._id.toString());

    const updatedPending = await Booking.findById(pendingDoc._id).lean();
    const updatedCancelling = await Booking.findById(cancellingDoc._id).lean();

    expect(updatedPending.status).toBe('failed');
    expect(updatedCancelling.status).toBe('cancelled');
  });

  test('GET /bookings/me supports cursor pagination newest first', async () => {
    const userId = new mongoose.Types.ObjectId();
    const eventId = new mongoose.Types.ObjectId();
    const future = new Date(Date.now() + 86400000);
    const base = Date.now() - 10000;

    await Booking.collection.insertMany([
      {
        _id: new mongoose.Types.ObjectId(),
        userId,
        eventId,
        eventDate: future,
        seatLabels: ['A1'],
        amountMinor: 100,
        status: 'confirmed',
        idempotencyKey: crypto.randomUUID(),
        createdAt: new Date(base + 1000),
        updatedAt: new Date(base + 1000),
      },
      {
        _id: new mongoose.Types.ObjectId(),
        userId,
        eventId,
        eventDate: future,
        seatLabels: ['A2'],
        amountMinor: 100,
        status: 'confirmed',
        idempotencyKey: crypto.randomUUID(),
        createdAt: new Date(base + 2000),
        updatedAt: new Date(base + 2000),
      },
      {
        _id: new mongoose.Types.ObjectId(),
        userId,
        eventId,
        eventDate: future,
        seatLabels: ['A3'],
        amountMinor: 100,
        status: 'confirmed',
        idempotencyKey: crypto.randomUUID(),
        createdAt: new Date(base + 3000),
        updatedAt: new Date(base + 3000),
      },
    ]);

    const token = signToken(userId.toString());
    const p1 = await request(app)
      .get('/bookings/me?limit=2')
      .set('Authorization', `Bearer ${token}`);
    expect(p1.status).toBe(200);
    expect(p1.body.items).toHaveLength(2);
    expect(p1.body.items.map((b) => b.seatLabels[0])).toEqual(['A3', 'A2']);
    expect(p1.body.nextCursor).toEqual(expect.any(String));

    const p2 = await request(app)
      .get(`/bookings/me?limit=2&cursor=${encodeURIComponent(p1.body.nextCursor)}`)
      .set('Authorization', `Bearer ${token}`);
    expect(p2.status).toBe(200);
    expect(p2.body.items).toHaveLength(1);
    expect(p2.body.items[0].seatLabels).toEqual(['A1']);
    expect(p2.body.nextCursor).toBeNull();
  });
});
