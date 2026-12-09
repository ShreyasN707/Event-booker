const config = require('./config');
const app = require('./app');

const server = app.listen(config.PORT);

async function shutdown() {
  await new Promise((resolve) => server.close(resolve));
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
