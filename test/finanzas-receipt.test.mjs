import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseReceipt as read} from '../finanzas/receipt.mjs'

test('Total COP: formatos de facturas y errores de lectura',()=>{
  for(const [line,value] of [
    ['Total:29500',29500],['T0TAL $45.5OO',45500],['TOTAL COP38,500.00',38500],
    ['T O T A L 1 780 000,00',1780000],['Total a pagar\n$\n110.700',110700],
    ['SUB TOTAL $ 21.000 IVA $ 3.990 Total $24.990 Cambio 10',24990],
    ['Total IVA incluido $ 11.900\nEFECTIVO 20.000\nCambio 8.100',11900],
    ['Subtotal $10.000\nIVA 1900\nValor pagado $11,900.00',11900],
    ['Total 35.000\nTotal a pagar: $ 33.000\nRecibido en efectivo $50.000',33000],
    ['Monto: 35000.00',35000],['Total $ 20.010,60',20011],
  ]) assert.equal(read('Factura de venta\n'+line).amount,value,line)
})

test('No confundir con datos personales, referencias ni importes en otra moneda',()=>{
  for(const text of ['Nequi\nNúmero Nequi 301 234 5600\nReferencia M1234567',
    'Factura\nNIT 900.222.111-0\nTotal IVA $ 45.600\nSubtotal $65.000',
    'Nequi\nCuánto\n3112223333','Total USD 25.00','Subtotal 2.000\nIVA $ 380\nCambio $ 620',
    'Nequi\nCuánto\nFecha 18/02/2026 15:45','']) assert.equal(read(text).amount,null,text)
  const r=read('Factura\nTotal $20.000\nTotal $40.000')
  assert.equal(r.amount,null)
  assert.deepEqual(r.choices,[20000,40000])
})

test('Nequi: nombre corto, sentido, hora de operación y no de la barra de estado',()=>{
  const r=read('11:04\nNequi\nPara\nFrank\nCuánto\n$ 104.000,00\nNúmero Nequi\n3109998888\nCuándo\n29 de diciembre de 2026\n3:17 p. m.\nReferencia M112345')
  assert.equal(r.type,'gasto')
  assert.equal(r.detail,'Transferencia a Frank')
  assert.equal(r.amount,104000)
  assert.equal(r.category,'Otros gastos')
  assert.equal(r.date,'2026-12-29')
  assert.equal(r.time,'15:17')
  assert.equal(read('Nequi\nRecibiste dinero\nDe: José García\nValor $ 38,000').detail,'Transferencia de José García')
  assert.equal(read('Nequi\nEnviaste a Frank\n$ 350.000\nSaldo $ 400.000').detail,'Transferencia a Frank')
  assert.equal(read('Nequi\nEnvío pendiente\nPara Frank\nCuánto $35000').failed,true)
})

test('Comercio y fecha de compra, no de vencimiento',()=>{
  const r=read('Tienda Caribe\nNIT 900900123\nFactura 23\nFecha de vencimiento 19/01/2027\nFecha de emisión 2026-12-25 11:30\nSubtotal 30.000\nTOTAL 33.500')
  assert.equal(r.detail,'Compra en Tienda Caribe')
  assert.equal(r.date,'2026-12-25')
  assert.equal(r.time,'11:30')
  assert.equal(read('Factura\n31/02/2026\nTOTAL 24.500').date,'')
})
