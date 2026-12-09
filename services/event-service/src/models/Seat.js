const mongoose = require('mongoose');

const seatSchema = new mongoose.Schema(
  {
    eventId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
    },
    label: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: ['available', 'booked'],
      default: 'available',
    },
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
    },
  },
  { timestamps: true }
);

seatSchema.index({ eventId: 1, label: 1 }, { unique: true });
seatSchema.index({ bookingId: 1 });
seatSchema.index({ eventId: 1, status: 1 });

module.exports = mongoose.model('Seat', seatSchema);
