const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "../finanzas/index.html"), "utf8");
for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
  new vm.Script(script);
}

function extract(name) {
  const definition = html.match(new RegExp(`^      function ${name}\\([\\s\\S]*?^      }`, "m"));
  assert.ok(definition, `No se encontró ${name}`);
  return definition[0];
}

const tx = (fecha, tipo, categoria, monto) => ({ fecha, tipo, categoria, monto });
const transactions = [
  tx("2026-11-21", "gasto", "Gasolina", 80000),
  tx("2026-12-01", "ingreso", "Producido Carro", 810000),
  tx("2026-12-03", "gasto", "Cuota de Vehiculo", 400000),
  tx("2026-12-07", "gasto", "Gastos del Carro", "860000"),
  tx("2026-12-14", "gasto", "Gasolina", 50000),
  tx("2026-12-14", "gasto", "Transporte", 90000),
  tx("2026-12-14", "ingreso", "Gasolina", 5000),
  tx("2026-12-14", "transferencia", "Gasolina", 10000),
];
const filtros = [];
const ctx = vm.createContext({
  transactions,
  pagosRecurrentes: [], pagosChecks: [], patrimonioHistorial: [],
  presupuestos: {}, presupuestosQuincenal: {},
  empresaProyectos: [], empresaMovimientos: [], notas: [],
  prepararMovimientosFiltrados: (tipo, filtro, label, historico) => {
    assert.equal(historico, true);
    filtros.push(transactions.filter((t) => (!tipo || t.tipo === tipo) && filtro(t)));
  },
});
const names = [
  "normalizarCategoriaNombre", "rubroMovimientoCarro", "resumenVacioCarro",
  "acumularMovimientoCarro", "egresosResumenCarro", "resumirMovimientosCarro",
  "irAMovimientosCarro", "agregarSeccionesCSVCompletas",
];
vm.runInContext(names.map(extract).join("\n"), ctx);
const resumen = ctx.resumirMovimientosCarro(transactions);
assert.equal(resumen.ingresos, 810000);
assert.equal(resumen.gasolina, 130000);
assert.equal(resumen.cantidad, 5);
assert.equal(ctx.egresosResumenCarro(resumen), 1390000);
assert.equal(resumen.ingresos - ctx.egresosResumenCarro(resumen), -580000);

for (const seccion of ["ingresos", "gastos", "todos"]) ctx.irAMovimientosCarro(seccion);
assert.deepEqual(filtros, [[transactions[1]], [transactions[0], ...transactions.slice(2, 5)], transactions.slice(0, 5)]);

const rows = [];
ctx.agregarSeccionesCSVCompletas(rows);
const carSection = rows.findIndex((row) => row[1] === "INGRESOS MENSUALES DEL CARRO");
assert.ok(carSection >= 0);
assert.equal(rows[carSection + 1].at(-1), "Gasolina");
assert.deepEqual([...rows[carSection + 2]], ["2026-11", 0, 0, 0, 80000, -80000, 1, 80000]);
assert.deepEqual([...rows[carSection + 3]], ["2026-12", 810000, 860000, 400000, 1310000, -500000, 4, 50000]);
console.log("Resumen histórico, filtros y CSV del carro verificados.");
