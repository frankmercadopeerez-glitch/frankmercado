function colombiaDateParts(now = new Date()) {
  const values = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type) => values.find((value) => value.type === type).value;
  return { year: Number(part("year")), month: Number(part("month")), day: Number(part("day")) };
}

function isoDate({ year, month, day }) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function addMonths(date, months) {
  const first = new Date(Date.UTC(date.year, date.month - 1 + months, 1));
  return { year: first.getUTCFullYear(), month: first.getUTCMonth() + 1, day: 1 };
}

function daysBetween(from, to) {
  return Math.round((Date.UTC(to.year, to.month - 1, to.day) - Date.UTC(from.year, from.month - 1, from.day)) / 86400000);
}

function dueDate(month, configuredDay) {
  const lastDay = new Date(Date.UTC(month.year, month.month, 0)).getUTCDate();
  return { ...month, day: Math.min(Math.max(1, Number(configuredDay)), lastDay) };
}

function copySubscription(data) {
  const subscription = data.subscription || {};
  return { endpoint: subscription.endpoint, keys: subscription.keys };
}

// Colombia has one civil time zone. Never put payment data into the queue.
async function dispatch(message, { now, enqueue, deliver }) {
  const day = isoDate(colombiaDateParts(now));
  if (message?.day && message.day !== day) return;
  const at = Date.parse(day + "T08:00:00-05:00");
  if (+now < at) {
    return enqueue({ day }, {
      delaySeconds: Math.ceil((at - now) / 1000),
      retentionSeconds: 10800,
      idempotencyKey: "frank-pagos-" + day,
    });
  }
  if (+now < at + 3600000) return deliver(day);
}

async function sendReminders(day, db, webpush) {
  const today = colombiaDateParts(new Date(day + "T12:00:00-05:00"));
  const devices = (await db.collection("notificaciones_dispositivos_frank").get()).docs;
  if (!devices.length) return 0;
  const [payments, checks] = await Promise.all([
    db.collection("pagos_recurrentes_frank").get(),
    db.collection("pagos_checks_frank").where("mes", "in",
      [day.slice(0, 7), isoDate(addMonths(today, 1)).slice(0, 7)]).get(),
  ]);
  const paid = new Set();
  for (const doc of checks.docs) {
    const c = doc.data();
    if (c.pagado !== false) paid.add(`${c.pagoId}:${c.mes}:${Number(c.diaPago)}`);
  }
  let failed = false, sent = 0;
  const expired = new Set();
  for (const doc of payments.docs) {
    const payment = doc.data();
    if (payment.activo === false || payment.recordatorioActivo === false || !Array.isArray(payment.diasPago)) continue;
    for (const configuredDay of new Set(payment.diasPago.map(Number))) {
      if (!Number.isInteger(configuredDay) || configuredDay < 1 || configuredDay > 31) continue;
      for (const offset of [0, 1]) {
        const due = dueDate(addMonths(today, offset), configuredDay);
        const daysUntil = daysBetween(today, due);
        if (![0, 1, 7].includes(daysUntil)) continue;
        const month = isoDate(due).slice(0, 7);
        if (paid.has(`${doc.id}:${month}:${configuredDay}`)) continue;
        const when = daysUntil === 0 ? "vence hoy" : daysUntil === 1 ? "vence mañana" : "vence en una semana";
        const amount = (payment.moneda === "USD" ? "US$ " : "$ ") + Number(payment.monto || 0).toLocaleString("es-CO");
        const key = `${doc.id}-${month}-${configuredDay}`;
        const payload = JSON.stringify({
          title: "Pago pendiente",
          body: `${payment.nombre || "Pago recurrente"} · ${amount} ${when}.`,
          url: "/finanzas/?tab=pagos&mes=" + month,
          tag: "pago-" + key,
        });
        for (const device of devices) {
          if (expired.has(device.id)) continue;
          const record = db.collection("notificaciones_envios_frank").doc(day + "_" + key + "_" + device.id);
          const claimed = await db.runTransaction(async tx => {
            const last = (await tx.get(record)).data();
            if (last?.sentAt) return false;
            if (last?.until > Date.now()) throw Error("delivery busy");
            tx.set(record, { until: Date.now() + 45000 });
            return true;
          });
          if (!claimed) continue;
          try {
            await webpush.sendNotification(copySubscription(device.data()), payload, {
              TTL: 14400, urgency: "high", timeout: 10000,
            });
          } catch (error) {
            if ([404, 410].includes(error.statusCode)) {
              expired.add(device.id);
              await device.ref.delete();
            } else failed = true;
            await record.delete();
            continue;
          }
          await record.set({ sentAt: new Date().toISOString(), dueDate: isoDate(due), daysUntil });
          sent++;
        }
      }
    }
  }
  if (failed) throw Error("delivery pending");
  return sent;
}

module.exports = { dispatch, sendReminders };
