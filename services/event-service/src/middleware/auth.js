const jwt = require('jsonwebtoken');
const config = require('../config');
const { AppError } = require('./errorHandler');

function authenticate(req, _res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    throw new AppError(401, 'Missing authorization token');
  }

  const token = header.slice(7);
  const payload = jwt.verify(token, config.JWT_SECRET);
  req.user = { id: payload.sub, role: payload.role };

  if (req.log) {
    req.log = req.log.child({ userId: req.user.id });
  }

  next();
}

function requireRole(role) {
  return (req, _res, next) => {
    if (!req.user || req.user.role !== role) {
      throw new AppError(403, 'Forbidden');
    }
    next();
  };
}

module.exports = { authenticate, requireRole };
