const http = require('http');
const request = require('supertest');

function startStubServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        handler(req, body, res);
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(resolve));
}

describe('gateway', () => {
  let authStub;
  let eventStub;
  let bookingStub;
  let app;

  beforeAll(async () => {
    const echoHandler = (serviceName) => (req, body, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          service: serviceName,
          method: req.method,
          url: req.url,
          headers: req.headers,
          body: body ? JSON.parse(body) : null,
        })
      );
    };

    [authStub, eventStub, bookingStub] = await Promise.all([
      startStubServer(echoHandler('auth')),
      startStubServer(echoHandler('event')),
      startStubServer(echoHandler('booking')),
    ]);

    process.env.PORT = '8080';
    process.env.AUTH_URL = authStub.url;
    process.env.EVENT_URL = eventStub.url;
    process.env.BOOKING_URL = bookingStub.url;
    process.env.TRUST_PROXY = 'false';
    process.env.LOG_LEVEL = 'silent';

    app = require('../src/app');
  });

  afterAll(async () => {
    await Promise.all([
      closeServer(authStub.server),
      closeServer(eventStub.server),
      closeServer(bookingStub.server),
    ]);
  });

  test('routes /auth, /events, and /bookings to right targets with original path preserved', async () => {
    const authRes = await request(app)
      .post('/auth/register')
      .send({ name: 'Test' });
    expect(authRes.status).toBe(200);
    expect(authRes.body.service).toBe('auth');
    expect(authRes.body.url).toBe('/auth/register');
    expect(authRes.body.body).toEqual({ name: 'Test' });

    const eventRes = await request(app).get('/events?limit=5');
    expect(eventRes.status).toBe(200);
    expect(eventRes.body.service).toBe('event');
    expect(eventRes.body.url).toBe('/events?limit=5');

    const bookingRes = await request(app).get('/bookings/me');
    expect(bookingRes.status).toBe(200);
    expect(bookingRes.body.service).toBe('booking');
    expect(bookingRes.body.url).toBe('/bookings/me');
  });

  test('/internal returns 404', async () => {
    const res = await request(app)
      .post('/internal/seats/reserve')
      .send({ bookingId: '123' });

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { message: 'Not found' } });
  });

  test('strips incoming x-internal-key and propagates x-request-id', async () => {
    const res = await request(app)
      .get('/events/123')
      .set('x-internal-key', 'secret-attempt');

    expect(res.status).toBe(200);
    expect(res.body.headers['x-internal-key']).toBeUndefined();
    expect(res.headers['x-request-id']).toEqual(expect.any(String));
    expect(res.body.headers['x-request-id']).toBe(res.headers['x-request-id']);
  });
});
