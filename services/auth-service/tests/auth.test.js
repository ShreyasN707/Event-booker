const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

process.env.PORT = '4001';
process.env.MONGO_URI = 'mongodb://127.0.0.1:27017/auth_test';
process.env.JWT_SECRET = 'test-jwt-secret-key-at-least-32-characters';
process.env.INTERNAL_API_KEY = 'test-internal-api-key-1234';
process.env.ACCESS_TOKEN_TTL = '15m';
process.env.REFRESH_TOKEN_DAYS = '7';
process.env.LOG_LEVEL = 'silent';

const app = require('../src/app');
const User = require('../src/models/User');
const RefreshToken = require('../src/models/RefreshToken');

let mongoServer;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  await Promise.all([User.init(), RefreshToken.init()]);
});

afterEach(async () => {
  await Promise.all([User.deleteMany({}), RefreshToken.deleteMany({})]);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('auth-service', () => {
  test('register creates user and returns tokens', async () => {
    const res = await request(app)
      .post('/auth/register')
      .send({ name: 'Alice', email: 'alice@example.com', password: 'password123' });

    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({
      name: 'Alice',
      email: 'alice@example.com',
      role: 'user',
    });
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.accessToken).toEqual(expect.any(String));
    expect(res.body.refreshToken).toEqual(expect.any(String));
    expect(res.headers['x-request-id']).toEqual(expect.any(String));
  });

  test('duplicate email returns 409', async () => {
    await request(app)
      .post('/auth/register')
      .send({ name: 'Alice', email: 'alice@example.com', password: 'password123' });

    const res = await request(app)
      .post('/auth/register')
      .send({ name: 'Alice 2', email: 'alice@example.com', password: 'password123' });

    expect(res.status).toBe(409);
    expect(res.body.error.message).toEqual(expect.any(String));
  });

  test('login succeeds with valid credentials and fails with same message for wrong email or password', async () => {
    await request(app)
      .post('/auth/register')
      .send({ name: 'Bob', email: 'bob@example.com', password: 'password123' });

    const ok = await request(app)
      .post('/auth/login')
      .send({ email: 'bob@example.com', password: 'password123' });

    expect(ok.status).toBe(200);
    expect(ok.body.accessToken).toEqual(expect.any(String));
    expect(ok.body.refreshToken).toEqual(expect.any(String));

    const wrongEmail = await request(app)
      .post('/auth/login')
      .send({ email: 'nobody@example.com', password: 'password123' });

    const wrongPass = await request(app)
      .post('/auth/login')
      .send({ email: 'bob@example.com', password: 'wrongpassword' });

    expect(wrongEmail.status).toBe(401);
    expect(wrongPass.status).toBe(401);
    expect(wrongEmail.body.error.message).toBe(wrongPass.body.error.message);
  });

  test('refresh rotates token and reusing an old token revokes all tokens for the user', async () => {
    const reg = await request(app)
      .post('/auth/register')
      .send({ name: 'Carol', email: 'carol@example.com', password: 'password123' });

    const firstRefresh = reg.body.refreshToken;

    const rotated = await request(app)
      .post('/auth/refresh')
      .send({ refreshToken: firstRefresh });

    expect(rotated.status).toBe(200);
    expect(rotated.body.accessToken).toEqual(expect.any(String));
    expect(rotated.body.refreshToken).toEqual(expect.any(String));
    expect(rotated.body.refreshToken).not.toBe(firstRefresh);

    const reuse = await request(app)
      .post('/auth/refresh')
      .send({ refreshToken: firstRefresh });

    expect(reuse.status).toBe(401);

    const afterTheft = await request(app)
      .post('/auth/refresh')
      .send({ refreshToken: rotated.body.refreshToken });

    expect(afterTheft.status).toBe(401);
  });

  test('logout deletes refresh token and returns 204', async () => {
    const reg = await request(app)
      .post('/auth/register')
      .send({ name: 'Dan', email: 'dan@example.com', password: 'password123' });

    const out = await request(app)
      .post('/auth/logout')
      .send({ refreshToken: reg.body.refreshToken });

    expect(out.status).toBe(204);

    const retry = await request(app)
      .post('/auth/refresh')
      .send({ refreshToken: reg.body.refreshToken });

    expect(retry.status).toBe(401);
  });
});
