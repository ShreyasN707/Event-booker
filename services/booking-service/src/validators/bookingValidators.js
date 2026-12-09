const mongoose = require('mongoose');
const { z } = require('zod');

const hexObjectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');

const idempotencyHeaderSchema = z.object({
  'idempotency-key': z.string().uuid(),
});

const createBookingSchema = z.object({
  eventId: hexObjectId,
  seatLabels: z
    .array(z.string().trim().min(1))
    .min(1)
    .max(6)
    .refine((arr) => new Set(arr).size === arr.length, 'Duplicate seat labels'),
});

const listBookingsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
  cursor: z.string().min(1).optional(),
});

const bookingIdParamsSchema = z.object({
  id: z.string().refine((val) => mongoose.isValidObjectId(val), 'Invalid booking id'),
});

module.exports = {
  idempotencyHeaderSchema,
  createBookingSchema,
  listBookingsQuerySchema,
  bookingIdParamsSchema,
};
