# Ticket Booking Backend

A microservices ticket booking backend built with Node.js, Express 5, Mongoose 8, and MongoDB. It consists of three domain services (`auth-service`, `event-service`, `booking-service`) behind an API gateway, each using its own database on a shared MongoDB instance.

## Architecture

```
Client
  |
  v
+-----------------------------------+
|             gateway :8080         |
|  rate-limit, request-id, strip    |
|  x-internal-key, block /internal  |
+----+-------------+-----------+----+
     |             |           |
     v             v           v
+---------+   +---------+   +-------------+
|  auth   |   |  event  |   |   booking   |
|  :4001  |   |  :4002  |   |    :4003    |
+----+----+   +----+----+   +------+------+
     |             ^               |
     |             +--- HTTP ------+ (x-internal-key)
     |             |               |
     v             v               v
  auth_db       event_db       booking_db
  (MongoDB)     (MongoDB)      (MongoDB)
```

## How to Run

1. Copy the example environment file:

```bash
cp .env.example .env
```

2. Start all services and MongoDB:

```bash
docker compose up --build -d
```

3. Seed the admin user:

```bash
docker compose exec auth-service npm run seed:admin
```

The gateway listens on `http://localhost:8080`. Only port 8080 is published.

## API Summary

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/health` | Public | Gateway and service liveness check |
| GET | `/ready` | Public | Service readiness check (MongoDB connected) |
| POST | `/auth/register` | Public | Register a user (`role: user`) and issue tokens |
| POST | `/auth/login` | Public | Authenticate user and issue access and refresh tokens |
| POST | `/auth/refresh` | Public | Rotate refresh token; revokes all tokens on reuse |
| POST | `/auth/logout` | Public | Delete refresh token |
| POST | `/events` | Admin JWT | Create event and generate seats (`A1..Z10`) |
| GET | `/events` | Public | List future events with text search and cursor pagination |
| GET | `/events/:id` | Public | Get event details and `availableSeats` count |
| GET | `/events/:id/seats` | Public | List seat labels and statuses in creation order |
| POST | `/bookings` | User JWT | Create booking (`Idempotency-Key` UUID header required) |
| GET | `/bookings/me` | User JWT | List caller's bookings newest first with cursor pagination |
| DELETE | `/bookings/:id` | User JWT | Cancel booking and release seats |

## How Double Booking Is Prevented

1. **Unique seat index**: `Seat` has a unique compound index on `(eventId, label)`, preventing duplicate seat documents for an event.
2. **Conditional update**: `POST /internal/seats/reserve` executes `Seat.updateMany` matching `{ eventId, label: { $in: seatLabels }, status: 'available' }` and setting `{ status: 'booked', bookingId }`. Because MongoDB updates each document atomically, only one concurrent request can transition a given seat from `available` to `booked`.
3. **Rollback by `bookingId`**: If `modifiedCount` does not equal `seatLabels.length` (meaning at least one requested seat was already booked), the service runs `Seat.updateMany({ bookingId }, { $set: { status: 'available' }, $unset: { bookingId: 1 } })` to release any seats this request acquired and returns `409 Seat not available`.

## How Partial Failures Are Handled

- **Booking state machine**: Bookings move through `pending`, `confirmed`, `failed`, `cancelling`, and `cancelled`. Status transitions use conditional `findOneAndUpdate` filters on the expected current state so concurrent updates do not overwrite each other.
- **Idempotency**:
  - `POST /bookings` requires an `Idempotency-Key` UUID header and enforces a unique index on `(userId, idempotencyKey)`. Duplicate requests return the existing booking.
  - `POST /internal/seats/reserve` returns `200` if all requested seats already carry the same `bookingId`.
  - `POST /internal/seats/release` unsets `bookingId` and sets `available` for matching seats; repeated calls are safe.
- **Timeouts and retries**: `eventClient` uses `fetch` with a 2-second timeout (`AbortSignal.timeout(2000)`) and retries once after 200 ms on network errors or 5xx responses.
- **Reconciliation job**: A `setInterval` job runs every 60 seconds in `booking-service`:
  - `pending` bookings whose `updatedAt` is older than 2 minutes call `releaseSeats` and transition to `failed`.
  - `cancelling` bookings whose `updatedAt` is older than 1 minute call `releaseSeats` and transition to `cancelled`.

## Design Decisions and Trade-offs

- **Database per service**: Each service owns its own MongoDB database (`auth_db`, `event_db`, `booking_db`) and cannot query another service's collections directly. This keeps service boundaries explicit at the cost of cross-service HTTP calls.
- **Synchronous HTTP over message broker**: `booking-service` calls `event-service` synchronously over HTTP instead of introducing Kafka or RabbitMQ, keeping local setup and debugging simple at the cost of coupling availability during booking creation to `event-service` availability.
- **Saga with compensation instead of distributed transactions**: Booking creation creates a `pending` record, reserves seats via HTTP, and confirms or compensates via `releaseSeats`. There are no two-phase commits across databases.
- **`updateMany` with `bookingId` rollback instead of a MongoDB transaction**: Seat reservation uses per-document atomicity plus compensating rollback by `bookingId`. This works on standalone MongoDB instances without requiring a replica set.
- **`setInterval` reconciliation across replicas**: Every reconciliation step checks a time threshold, runs idempotent `releaseSeats`, and performs a conditional status transition, so overlapping runs across multiple replicas remain safe.

## Known Limitations

- No payment processing or payment gateway integration
- No temporary seat holds before booking confirmation
- No email or notification delivery
- No caching layer
- No metrics or Prometheus endpoint

## Running Tests and Load Script

Run unit and concurrency tests inside each package:

```bash
cd services/auth-service && npm test
cd services/event-service && npm test
cd services/booking-service && npm test
cd gateway && npm test
```

Run the k6 load script against a running stack and an existing future event ID:

```bash
EVENT_ID=<event_id> k6 run load/booking.js
```
