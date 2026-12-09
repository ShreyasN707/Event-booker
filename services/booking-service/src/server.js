const mongoose = require('mongoose');
const config = require('./config');
const app = require('./app');
const Booking = require('./models/Booking');
const reconcile = require('./jobs/reconcile');

let server;
let timer;

async function start() {
  await mongoose.connect(config.MONGO_URI);
  await Booking.init();
  server = app.listen(config.PORT);
  timer = reconcile.start(app.logger);
}

async function shutdown() {
  if (timer) {
    clearInterval(timer);
  }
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
