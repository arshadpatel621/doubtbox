/**
 * Deletes expired DoubtBox rooms and their data.
 *
 * Called by the scheduled function in index.js (runs in the Firebase
 * Functions runtime with the Admin SDK, which bypasses security rules).
 */
const admin = require("firebase-admin");

const db = admin.firestore();
const BATCH_SIZE = 300;
// Keep a room for a day after it ends so the teacher can still export
// the report, then clean it up.
const GRACE_MS = 24 * 60 * 60 * 1000;

async function deleteQueryBatch(query) {
  // Delete in batches; loop because Firestore has no cascade delete.
  for (;;) {
    const snapshot = await query.limit(BATCH_SIZE).get();
    if (snapshot.empty) return;
    const batch = db.batch();
    snapshot.docs.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
    if (snapshot.size < BATCH_SIZE) return;
  }
}

async function cleanupExpiredRooms(nowMs) {
  const cutoff = nowMs || Date.now();
  // endTime is an epoch-ms number on every room (old and new schema).
  const expired = await db.collection("classes")
    .where("endTime", "<=", cutoff - GRACE_MS)
    .limit(20)
    .get();

  for (const room of expired.docs) {
    const classId = room.id;
    await deleteQueryBatch(db.collection("questions").where("classId", "==", classId));
    await deleteQueryBatch(db.collection("feedback").where("classId", "==", classId));
    await deleteQueryBatch(db.collection("students").where("classId", "==", classId));
    await room.ref.delete();
  }

  console.log("Cleaned up " + expired.size + " expired room(s).");
  return expired.size;
}

module.exports = { cleanupExpiredRooms, deleteQueryBatch };
