const Booking = require('../models/Booking');
const eventClient = require('../clients/eventClient');

let running = false;

async function run(logger) {
  if (running) {
    return;
  }
  running = true;

  try {
    const pendingCutoff = new Date(Date.now() - 2 * 60 * 1000);
    const stalePending = await Booking.find({
      status: 'pending',
      updatedAt: { $lt: pendingCutoff },
    }).lean();

    for (const booking of stalePending) {
      try {
        await eventClient.releaseSeats(booking._id.toString());
        await Booking.findOneAndUpdate(
          { _id: booking._id, status: 'pending' },
          { $set: { status: 'failed' } }
        );
      } catch (err) {
        if (logger) {
          logger.error(
            { err, bookingId: booking._id.toString() },
            'Pending reconciliation failed'
          );
        }
      }
    }

    const cancellingCutoff = new Date(Date.now() - 1 * 60 * 1000);
    const staleCancelling = await Booking.find({
      status: 'cancelling',
      updatedAt: { $lt: cancellingCutoff },
    }).lean();

    for (const booking of staleCancelling) {
      try {
        await eventClient.releaseSeats(booking._id.toString());
        await Booking.findOneAndUpdate(
          { _id: booking._id, status: 'cancelling' },
          { $set: { status: 'cancelled' } }
        );
      } catch (err) {
        if (logger) {
          logger.error(
            { err, bookingId: booking._id.toString() },
            'Cancelling reconciliation failed'
          );
        }
      }
    }
  } finally {
    running = false;
  }
}

function start(logger) {
  return setInterval(() => {
    run(logger).catch((err) => {
      if (logger) {
        logger.error({ err }, 'Reconcile run failed');
      }
    });
  }, 60 * 1000);
}

module.exports = { run, start };
