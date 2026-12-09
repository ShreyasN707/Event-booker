const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const pino = require('pino');
const pinoHttp = require('pino-http');
const mongoose = require('mongoose');
const config = require('./config');
const eventRoutes = require('./routes/eventRoutes');
const internalRoutes = require('./routes/internalRoutes');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');

const logger = pino({
  level: config.LOG_LEVEL,
  redact: ['req.headers.authorization', 'req.headers["x-internal-key"]'],
});

const app = express();

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '10kb' }));
app.use(
  pinoHttp({
    logger,
    genReqId: (req, res) => {
      const headerId = req.headers['x-request-id'];
      const id = (Array.isArray(headerId) ? headerId[0] : headerId) || crypto.randomUUID();
      res.setHeader('x-request-id', id);
      return id;
    },
    customProps: (req) => ({
      userId: req.user?.id,
    }),
  })
);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.get('/ready', (_req, res) => {
  if (mongoose.connection.readyState === 1) {
    return res.json({ status: 'ok' });
  }
  return res.status(503).json({ status: 'not ready' });
});

app.use('/events', eventRoutes);
app.use('/internal', internalRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
