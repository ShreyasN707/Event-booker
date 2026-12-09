const mongoose = require('mongoose');

const bookingSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    eventId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    eventDate: {
      type: Date,
      required: true,
    },
    seatLabels: {
      type: [String],
      required: true,
    },
    amountMinor: {
      type: Number,
      required: true,
      min: 0,
    },
    status: {
      type: String,
      enum: ['pending', 'confirmed', 'failed', 'cancelling', 'cancelled'],
      default: 'pending',
    },
    idempotencyKey: {
      type: String,
      required: true,
    },
  },
  { timestamps: true }
);

bookingSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
bookingSchema.index({ userId: 1, createdAt: -1 });
bookingSchema.index({ status: 1, updatedAt: 1 });

module.exports = mongoose.model('Booking', bookingSchema);
