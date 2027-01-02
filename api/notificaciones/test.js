const { getFirestore, requireUser } = require("../_lib/firebase-admin");
const { getWebPush } = require("../_lib/web-push");

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método no permitido." });
  }

  try {
    const user = await requireUser(req);
    const db = getFirestore();
    const hash = req.body?.device;
    if (typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash)) {
      return res.status(400).json({ error: "Dispositivo no válido." });
    }
    const device = await db.collection("notificaciones_dispositivos_frank").doc(user.uid + "_" + hash).get();
    const active = device.exists && device.data().uid === user.uid && !!device.data().subscription?.endpoint;
    if (req.body.checkOnly === true) return res.status(200).json({ active });
    if (!active) {
      return res.status(404).json({ error: "No hay un teléfono suscrito para esta cuenta." });
    }

    const payload = JSON.stringify({
      title: "Notificaciones activadas",
      body: "Te avisaré a las 8:00 a. m. de Colombia: una semana antes, un día antes y el día del pago.",
      url: "/finanzas/?tab=pagos",
      tag: "finanzas-prueba",
    });
    const webpush = getWebPush();
    try {
      await webpush.sendNotification(device.data().subscription, payload, { TTL: 60, timeout: 10000 });
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) await device.ref.delete();
      return res.status(503).json({ error: "No se pudo enviar la prueba a este dispositivo." });
    }
    return res.status(200).json({ sent: 1 });
  } catch (error) {
    if (error.statusCode === 401) return res.status(401).json({ error: "Vuelve a iniciar sesión." });
    console.error("payment-notification-test", error.code || "unavailable");
    return res.status(503).json({ error: "No se pudo verificar este teléfono." });
  }
};
