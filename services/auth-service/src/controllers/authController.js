const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../config');
const User = require('../models/User');
const RefreshToken = require('../models/RefreshToken');
const { AppError } = require('../middleware/errorHandler');

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function formatUser(user) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
  };
}

async function issueTokens(user) {
  const accessToken = jwt.sign(
    { sub: user._id.toString(), role: user.role },
    config.JWT_SECRET,
    { expiresIn: config.ACCESS_TOKEN_TTL }
  );
  const refreshToken = crypto.randomBytes(40).toString('hex');
  const expiresAt = new Date(
    Date.now() + config.REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000
  );

  await RefreshToken.create({
    userId: user._id,
    tokenHash: hashToken(refreshToken),
    expiresAt,
  });

  return { accessToken, refreshToken };
}

async function register(req, res) {
  const { name, email, password } = req.validated.body;
  const passwordHash = await bcrypt.hash(password, 10);
  const user = await User.create({
    name,
    email,
    passwordHash,
    role: 'user',
  });

  req.userId = user._id.toString();
  const tokens = await issueTokens(user);
  res.status(201).json({
    user: formatUser(user),
    ...tokens,
  });
}

async function login(req, res) {
  const { email, password } = req.validated.body;
  const user = await User.findOne({ email });

  if (!user) {
    throw new AppError(401, 'Invalid credentials');
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    throw new AppError(401, 'Invalid credentials');
  }

  req.userId = user._id.toString();
  const tokens = await issueTokens(user);
  res.json({
    user: formatUser(user),
    ...tokens,
  });
}

async function refresh(req, res) {
  const { refreshToken } = req.validated.body;
  const tokenHash = hashToken(refreshToken);
  const existing = await RefreshToken.findOne({ tokenHash });

  if (!existing) {
    throw new AppError(401, 'Invalid refresh token');
  }

  if (existing.used) {
    await RefreshToken.deleteMany({ userId: existing.userId });
    throw new AppError(401, 'Invalid refresh token');
  }

  if (existing.expiresAt <= new Date()) {
    throw new AppError(401, 'Refresh token expired');
  }

  const marked = await RefreshToken.findOneAndUpdate(
    { _id: existing._id, used: false },
    { $set: { used: true } }
  );

  if (!marked) {
    await RefreshToken.deleteMany({ userId: existing.userId });
    throw new AppError(401, 'Invalid refresh token');
  }

  const user = await User.findById(existing.userId);
  if (!user) {
    throw new AppError(401, 'Invalid refresh token');
  }

  req.userId = user._id.toString();
  const tokens = await issueTokens(user);
  res.json(tokens);
}

async function logout(req, res) {
  const { refreshToken } = req.validated.body;
  await RefreshToken.deleteOne({ tokenHash: hashToken(refreshToken) });
  res.status(204).send();
}

module.exports = { register, login, refresh, logout };
