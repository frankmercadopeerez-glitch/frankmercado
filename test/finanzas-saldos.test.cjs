const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const html = fs.readFileSync(require.resolve("../finanzas/index.html"), "utf8");
function app(data) {
  const ctx = vm.createContext(data);
  for (const name of ["normalizarCuentaNombre", "calcularSaldoCuentas", "balanceDebt"]) {
    const source = html.match(new RegExp(`^      function ${name}\\([\\s\\S]*?^      }`, "m"));
    assert.ok(source, name);
    vm.runInContext(source[0], ctx);
  }
  return ctx;
}

test("El patrimonio descuenta solo el saldo pendiente, no el monto original negociado", () => {
  const ctx = app({deudas: [
    {saldo: 45000, montoNegociado: 100000},
    {saldo: 0, montoNegociado: 50000},
    {saldo: "5000"},
  ]});
  assert.equal(ctx.balanceDebt(), 50000);
  ctx.deudas[0].saldo -= 20000;
  assert.equal(ctx.balanceDebt(), 30000);
});

test("Mover dinero entre cuenta y bolsillo no altera el total", () => {
  const ctx = app({
    CUENTAS: ["Bancolombia", "Nequi"], BOLSILLOS: ["Bolsillo Viajes"],
    SALDOS_INICIALES: {Bancolombia: 100000},
    transactions: [
      {tipo: "ingreso", cuenta: "Nequi", monto: 50000},
      {tipo: "gasto", cuenta: "Nequi", monto: 60000},
      {tipo: "transferencia", cuenta: "Bancolombia", destino: "Bolsillo Viaje", monto: 30000},
    ],
  });
  const saldos = ctx.calcularSaldoCuentas();
  assert.deepEqual({...saldos}, {Bancolombia: 70000, Nequi: -10000, "Bolsillo Viajes": 30000});
  assert.equal(Object.values(saldos).reduce((a,b)=>a+b), 90000);
});
