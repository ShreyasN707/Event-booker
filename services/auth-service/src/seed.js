const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const config = require('./config');
const User = require('./models/User');

async function seedAdmin() {
  if (!config.ADMIN_EMAIL || !config.ADMIN_PASSWORD) {
    console.error('ADMIN_EMAIL and ADMIN_PASSWORD are required');
    process.exit(1);
  }

  await mongoose.connect(config.MONGO_URI);
  await User.init();

  const existing = await User.findOne({ email: config.ADMIN_EMAIL.toLowerCase() });
  if (!existing) {
    const passwordHash = await bcrypt.hash(config.ADMIN_PASSWORD, 10);
    await User.create({
      name: 'Admin',
      email: config.ADMIN_EMAIL.toLowerCase(),
      passwordHash,
      role: 'admin',
    });
  }

  await mongoose.disconnect();
}

seedAdmin().catch((err) => {
  console.error(err);
  process.exit(1);
});
