require('dotenv').config({ quiet: true });
const { z } = require('zod');

const envSchema = z.object({
  PORT: z.coerce.number().int().positive(),
  MONGO_URI: z.string().min(1),
  JWT_SECRET: z.string().min(32),
  INTERNAL_API_KEY: z.string().min(16),
  ACCESS_TOKEN_TTL: z.string().min(1).default('15m'),
  REFRESH_TOKEN_DAYS: z.coerce.number().int().positive().default(7),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(8).optional(),
  LOG_LEVEL: z.string().default('info'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

module.exports = parsed.data;
