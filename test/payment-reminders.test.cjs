const { test } = require("node:test");
const assert = require("node:assert/strict");
const { dispatch, sendReminders } = require("../api/_lib/payment-reminders");

function setup(days, checks = []) {
  const logs = new Map(), notifications = [];
  const doc = (id, data) => ({id, data: () => data});
  const collections = {
    pagos_recurrentes_frank: [
      doc("wifi", { nombre: "WiFi", diasPago: days, monto: 22000 }),
      doc("muted", { recordatorioActivo: false, diasPago: days }),
      doc("off", { activo: false, diasPago: days }),
    ],
    pagos_checks_frank: checks.map(c => doc("paid", { pagoId:"wifi", ...c })),
    notificaciones_dispositivos_frank: [doc("phone", { subscription: { endpoint:"phone" } })],
  };
  const db = {
    collection(name) {
      return {
        where() { return this; },
        get: async () => ({docs:collections[name]}),
        doc(id) { return {
          id, set: async data => logs.set(id,data), delete:async () => logs.delete(id),
        }; },
      };
    },
    runTransaction: fn => fn({
      get: async ref => doc(ref.id,logs.get(ref.id)),
      set: (ref,value) => logs.set(ref.id,value),
    }),
  };
  const push = {sendNotification: async (device, data) => notifications.push(JSON.parse(data))};
  return { db, push, notifications, collections, send: day => sendReminders(day, db, push) };
}

test("Programar la cola para las 8 en Colombia sin ejecutar trabajos de ayer", async () => {
  const jobs = [], sends = [];
  const run = (date, message) => dispatch(message,{
    now:new Date(date), enqueue:(data,opts)=>jobs.push({data,opts}), deliver:day=>sends.push(day),
  });
  await run("2027-02-02T12:43:00Z",{});
  assert.equal(jobs[0].opts.delaySeconds,1020);
  assert.equal(sends.length,0);
  await run("2027-02-02T13:00:00Z",jobs[0].data);
  await run("2027-02-03T13:00:00Z",jobs[0].data);
  assert.deepEqual(sends,["2027-02-02"]);
});

test("Solo 7/1/0, sin duplicados, omite pagados y respeta el interruptor",async()=>{
  const mock = setup([13,14,15,20,"20",0,32,21], [{diaPago:21,mes:"2026-10",pagado:true}]);
  assert.equal(await mock.send("2026-10-13"),3);
  assert.equal(await mock.send("2026-10-13"),0);
  assert.match(mock.notifications[0].body,/vence hoy/);
  assert.match(mock.notifications[1].body,/vence mañana/);
  assert.match(mock.notifications[2].body,/vence en una semana/);
  assert.equal(await mock.send("2026-10-14"),2);
});
test("Respeta febrero, el día configurado y el siguiente año",async()=>{
  const mock=setup([31],[{diaPago:31,mes:"2027-02",pagado:true}]);
  assert.equal(await mock.send("2027-02-21"),0);
  assert.equal(await mock.send("2028-02-22"),1);
  const other=setup([1]);
  assert.equal(await other.send("2027-12-25"),1);
  assert.match(other.notifications[0].url,/mes=2028-01/);
});
test("Si falla un segundo teléfono, no repite el primero",async()=>{
  const mock=setup([10]);
  mock.collections.notificaciones_dispositivos_frank.push({id:"tablet",data:()=>({subscription:{endpoint:"tablet"}})});
  const original=mock.push.sendNotification;
  mock.push.sendNotification=async (device,payload)=>{
    if(device.endpoint==="tablet")throw Error("503");
    return original(device,payload);
  };
  await assert.rejects(mock.send("2027-02-10"),/pending/);
  mock.push.sendNotification=original;
  assert.equal(await mock.send("2027-02-10"),1);
  assert.equal(mock.notifications.length,2);
});
