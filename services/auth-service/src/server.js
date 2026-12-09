const mongoose = require('mongoose');
const config = require('./config');
const app = require('./app');
const User = require('./models/User');
const RefreshToken = require('./models/RefreshToken');

let server;

async function start() {
  await mongoose.connect(config.MONGO_URI);
  await Promise.all([User.init(), RefreshToken.init()]);
  server = app.listen(config.PORT);
}

async function shutdown() {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await mongoose.disconnect();
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

start().catch((err) => {
  console.error(err);
  process.exit(1);
});
