const mongoose = require('mongoose');
const { z } = require('zod');

const objectIdString = z
  .string()
  .refine((val) => mongoose.isValidObjectId(val), 'Invalid id');

const createEventSchema = z.object({
  title: z.string().trim().min(1).max(200),
  venue: z.string().trim().min(1).max(200),
  date: z.coerce
    .date()
    .refine((d) => !Number.isNaN(d.getTime()) && d > new Date(), {
      message: 'Date must be in the future',
    }),
  priceMinor: z.number().int().min(0),
  totalSeats: z.number().int().min(1).max(260),
});

const listEventsQuerySchema = z.object({
  q: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  cursor: z.string().min(1).optional(),
});

const eventIdParamsSchema = z.object({
  id: objectIdString,
});

const reserveSeatsSchema = z.object({
  bookingId: objectIdString,
  eventId: objectIdString,
  seatLabels: z
    .array(z.string().trim().min(1))
    .min(1)
    .refine((arr) => new Set(arr).size === arr.length, 'Duplicate seat labels'),
});

const releaseSeatsSchema = z.object({
  bookingId: objectIdString,
});

module.exports = {
  createEventSchema,
  listEventsQuerySchema,
  eventIdParamsSchema,
  reserveSeatsSchema,
  releaseSeatsSchema,
};
