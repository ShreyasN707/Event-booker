require('dotenv').config({ quiet: true });
const { z } = require('zod');

const envSchema = z.object({
  PORT: z.coerce.number().int().positive(),
  AUTH_URL: z.string().url(),
  EVENT_URL: z.string().url(),
  BOOKING_URL: z.string().url(),
  TRUST_PROXY: z.string().default('false'),
  LOG_LEVEL: z.string().default('info'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

module.exports = parsed.data;
