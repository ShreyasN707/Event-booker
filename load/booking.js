import http from 'k6/http';
import { check } from 'k6';
import crypto from 'k6/crypto';

export const options = {
  vus: 20,
  iterations: 100,
};

function randomUuid() {
  const bytes = new Uint8Array(crypto.randomBytes(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function setup() {
  const baseUrl = __ENV.BASE_URL || 'http://127.0.0.1:8080';
  const email = __ENV.TEST_EMAIL || 'loadtest@example.com';
  const password = __ENV.TEST_PASSWORD || 'password123';
  const eventId = __ENV.EVENT_ID;

  if (!eventId) {
    throw new Error('EVENT_ID environment variable is required');
  }

  const headers = { 'Content-Type': 'application/json' };
  let res = http.post(
    `${baseUrl}/auth/login`,
    JSON.stringify({ email, password }),
    { headers }
  );

  if (res.status !== 200) {
    res = http.post(
      `${baseUrl}/auth/register`,
      JSON.stringify({ name: 'Load Test User', email, password }),
      { headers }
    );
  }

  const body = res.json();
  return {
    baseUrl,
    token: body.accessToken,
    eventId,
  };
}

const seats = ['A1', 'A2', 'A3', 'A4', 'A5'];

export default function (data) {
  const seat = seats[Math.floor(Math.random() * seats.length)];
  const res = http.post(
    `${data.baseUrl}/bookings`,
    JSON.stringify({
      eventId: data.eventId,
      seatLabels: [seat],
    }),
    {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${data.token}`,
        'Idempotency-Key': randomUuid(),
      },
    }
  );

  check(res, {
    'status is 201 or 409': (r) => r.status === 201 || r.status === 409,
  });
}
