const { getFirestore } = require("../_lib/firebase-admin");
const { getWebPush } = require("../_lib/web-push");
const { QueueClient } = require("@vercel/queue");
const { dispatch, sendReminders } = require("../_lib/payment-reminders");

const queue = new QueueClient();
module.exports = queue.handleNodeCallback(async (message, meta) => {
  if (meta.topicName !== "frank-pagos" || process.env.VERCEL_ENV !== "production") return;
  await dispatch(message, {
    now: new Date(),
    enqueue: (body, options) => queue.send("frank-pagos", body, options),
    deliver: async day => {
      const sent = await sendReminders(day, getFirestore(), getWebPush());
      console.log("frank-pagos", { day, sent });
    },
  });
}, {
  retry: (_, meta) => meta.deliveryCount >= 8 ? { acknowledge: true } : { afterSeconds: 60 },
});
