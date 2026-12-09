const { ZodError } = require('zod');

class AppError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function notFoundHandler(_req, res) {
  res.status(404).json({ error: { message: 'Not found' } });
}

function errorHandler(err, req, res, _next) {
  if (err instanceof AppError) {
    const error = { message: err.message };
    if (err.details) {
      error.details = err.details;
    }
    return res.status(err.status).json({ error });
  }

  if (err instanceof ZodError || err.name === 'ZodError') {
    const details = err.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    return res.status(400).json({
      error: { message: 'Validation failed', details },
    });
  }

  if (err.code === 11000) {
    return res.status(409).json({ error: { message: 'Resource already exists' } });
  }

  if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
    return res.status(401).json({ error: { message: 'Invalid or expired token' } });
  }

  if (req.log) {
    req.log.error({ err }, 'Unhandled error');
  }

  return res.status(500).json({ error: { message: 'Internal server error' } });
}

module.exports = { AppError, notFoundHandler, errorHandler };
