const { onSchedule } = require("firebase-functions/v2/scheduler");
const admin = require("firebase-admin");
const { cleanupExpiredRooms } = require("./cleanup");

admin.initializeApp();

// Deletes rooms (and their questions / feedback / presence) one day
// after they end. Requires the Blaze plan.
exports.cleanupExpiredRooms = onSchedule("every 60 minutes", async () => {
  await cleanupExpiredRooms();
});
