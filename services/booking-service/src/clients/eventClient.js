const config = require('../config');
const { AppError } = require('../middleware/errorHandler');

async function requestWithRetry(url, options) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(2000),
      });

      if (res.status >= 500) {
        if (attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 200));
          continue;
        }
        throw new AppError(503, 'Event service unavailable');
      }

      const text = await res.text();
      const body = text ? JSON.parse(text) : null;
      return { status: res.status, body };
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        continue;
      }
      throw new AppError(503, 'Event service unavailable');
    }
  }

  throw new AppError(503, 'Event service unavailable');
}

function buildHeaders(requestId, hasBody) {
  const headers = {
    'x-internal-key': config.INTERNAL_API_KEY,
  };
  if (requestId) {
    headers['x-request-id'] = requestId;
  }
  if (hasBody) {
    headers['content-type'] = 'application/json';
  }
  return headers;
}

async function getEvent(id, requestId) {
  return requestWithRetry(`${config.EVENT_SERVICE_URL}/events/${id}`, {
    method: 'GET',
    headers: buildHeaders(requestId, false),
  });
}

async function reserveSeats(bookingId, eventId, seatLabels, requestId) {
  return requestWithRetry(`${config.EVENT_SERVICE_URL}/internal/seats/reserve`, {
    method: 'POST',
    headers: buildHeaders(requestId, true),
    body: JSON.stringify({ bookingId, eventId, seatLabels }),
  });
}

async function releaseSeats(bookingId, requestId) {
  return requestWithRetry(`${config.EVENT_SERVICE_URL}/internal/seats/release`, {
    method: 'POST',
    headers: buildHeaders(requestId, true),
    body: JSON.stringify({ bookingId }),
  });
}

module.exports = {
  getEvent,
  reserveSeats,
  releaseSeats,
};
