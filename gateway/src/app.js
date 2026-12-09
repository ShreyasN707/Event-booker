const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const pino = require('pino');
const pinoHttp = require('pino-http');
const rateLimit = require('express-rate-limit');
const { createProxyMiddleware } = require('http-proxy-middleware');
const config = require('./config');

const logger = pino({
  level: config.LOG_LEVEL,
  redact: ['req.headers.authorization', 'req.headers["x-internal-key"]'],
});

function parseTrustProxy(value) {
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  const num = Number(value);
  return Number.isNaN(num) ? value : num;
}

function makeProxy(target) {
  return createProxyMiddleware({
    target,
    changeOrigin: true,
    pathRewrite: (_path, req) => req.originalUrl,
    on: {
      proxyReq: (proxyReq, req) => {
        proxyReq.removeHeader('x-internal-key');
        if (req.id) {
          proxyReq.setHeader('x-request-id', req.id);
        }
      },
      error: (err, req, res) => {
        if (req.log) {
          req.log.error({ err }, 'Proxy error');
        }
        if (!res.headersSent) {
          res.status(502).json({ error: { message: 'Bad gateway' } });
        }
      },
    },
  });
}

const app = express();

app.set('trust proxy', parseTrustProxy(config.TRUST_PROXY));

app.use(helmet());
app.use(cors());
app.use(
  pinoHttp({
    logger,
    genReqId: (req, res) => {
      const headerId = req.headers['x-request-id'];
      const id = (Array.isArray(headerId) ? headerId[0] : headerId) || crypto.randomUUID();
      req.headers['x-request-id'] = id;
      res.setHeader('x-request-id', id);
      return id;
    },
  })
);

app.use((req, _res, next) => {
  delete req.headers['x-internal-key'];
  next();
});

const overallLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { message: 'Too many requests' } },
});

const authStrictLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { message: 'Too many requests' } },
});

const bookingCreateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { message: 'Too many requests' } },
});

app.use(overallLimiter);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.use('/internal', (_req, res) => {
  res.status(404).json({ error: { message: 'Not found' } });
});

app.post('/auth/login', authStrictLimiter);
app.post('/auth/register', authStrictLimiter);
app.post('/bookings', bookingCreateLimiter);

app.use('/auth', makeProxy(config.AUTH_URL));
app.use('/events', makeProxy(config.EVENT_URL));
app.use('/bookings', makeProxy(config.BOOKING_URL));

app.use((_req, res) => {
  res.status(404).json({ error: { message: 'Not found' } });
});

module.exports = app;
