const crypto = require('crypto');
const config = require('../config');
const { AppError } = require('./errorHandler');

function requireInternalKey(req, _res, next) {
  const header = req.headers['x-internal-key'];
  if (typeof header !== 'string') {
    throw new AppError(401, 'Unauthorized');
  }

  const provided = Buffer.from(header, 'utf8');
  const expected = Buffer.from(config.INTERNAL_API_KEY, 'utf8');

  if (
    provided.length !== expected.length ||
    !crypto.timingSafeEqual(provided, expected)
  ) {
    throw new AppError(401, 'Unauthorized');
  }

  next();
}

module.exports = requireInternalKey;
