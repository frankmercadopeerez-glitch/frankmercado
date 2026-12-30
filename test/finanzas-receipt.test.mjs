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

test('Factura con productos, unidades, IVA y vuelto: solo el importe final',()=>{
  const r=read(['Tiendas Caribe S.A.S.','NIT 900999123','Factura de venta 123',
    'Fecha: 29/12/2026 14:35','Cant. Descripción Valor unitario Valor total',
    '2 ARROZ 1 kg 5.000 10.000','LECHE $ 6.500','1 x HUEVOS $ 12.300',
    'Subtotal $28.800','Descuento $1.000','TOTAL A PAGAR $27.800',
    'Total de productos: 4','Total IVA $1.480','Efectivo $50.000','Cambio $22.200'].join('\n'))
  assert.equal(r.amount,27800)
  assert.equal(r.type,'gasto')
  assert.equal(r.category,'Alimentación')
  assert.equal(r.detail,'Arroz, leche y más · Tiendas Caribe')
  assert.equal(r.date,'2026-12-29')
  assert.equal(r.time,'14:35')
})

test('Factura pagada por Nequi no es una transferencia ni un ingreso',()=>{
  const r=read('Farmatodo\nFactura de venta 45\nJabón líquido $ 12.300\nCrema $ 7.500\nTOTAL $19.800\nPago recibido por transferencia Nequi')
  assert.equal(r.detail,'Jabón líquido y crema · Farmatodo')
  assert.equal(r.type,'gasto')
  assert.equal(r.category,'Salud')
  assert.equal(r.nequi,true)
  assert.equal(r.amount,19800)
})

test('No usar precios por unidad, columnas, cantidades o efectivo como total',()=>{
  for (const body of [
    'Arroz $ 4.000\nHuevos 5.600\nIVA $1.000',
    'Cant Descripción Valor total\n2   Queso    $ 22.000\nTotal de artículos 2',
    'Total\nLeche $ 4.000\nPan $ 2.000\nSubtotal $ 6.000',
    'Total productos 3\nTOTAL SIN IMPUESTOS $18.000\nEfectivo $50.000\nVuelto 25.000',
  ]) assert.equal(read('Factura de venta\n'+body).amount,null,body)
  assert.equal(read('Factura\nTOTAL $36.000\nTotal pagado $50.000\nVueltas $14.000').amount,36000)
})

test('Productos con código, nombres repetidos y valores en otra línea',()=>{
  const r=read('Factura\nProductos\n770812356 ARROZ\n1 x 10.000 $ 10.000\nARROZ $ 10.000\nLECHE\n1 x 2.500 $ 2.500\nTOTAL\nCOP 22.500')
  assert.equal(r.detail,'Arroz y leche')
  assert.equal(r.amount,22500)
  assert.equal(read('Factura\nIVA 19%\nCant Descripción Total\nLeche 3000\nPan 4000\nTotal 7000').detail,'Leche y pan')
})

test('Mercado por peso: el segundo total confirma el descuento; ni KGM ni UN son productos',()=>{
  const receipt=['Jeronimo Martins Colombia SAS','Artículo Descripción Valor',
    '02500345566778 * AGUACATE X 16, 293 E','1, 360 KGM X 11, 980',
    '02820004008707 * BANANO Y 5 2,871 E','0, 870 KGM X 3. 300',
    '07704269987531 * ALMENDRAS 16.600 G','2 UN X 8, 300',
    'Total 95.833','Total Descuentos 4.961','Total 90.872','Tarjeta Deb./Cred 90.872'].join('\n')
  const r=read(receipt)
  assert.equal(r.detail,'Aguacate, banano y más · Ara')
  assert.equal(r.category,'Alimentación')
  assert.equal(r.amount,90872)
  assert.equal(r.discountVerified,true)
  assert.equal(r.date,'')
  assert.equal(r.time,'')
})

test('No descontar dos veces, no inferir un total a partir del efectivo',()=>{
  const damaged=read('Factura\nTotal a 58. 700\nTotal descuentos 1.700\nTota ] : 30. B72\nTarjeta Deb, 7Cred 57, 000')
  assert.equal(damaged.amount,57000)
  assert.equal(damaged.discountVerified,true)
  assert.equal(read('Factura\nTotal 42.500\nTotal descuentos 2.500\nTotal 40.000').amount,40000)
  assert.equal(read('Factura\nTotal 42.500\nTotal descuentos 2.500\nTotal 40.000\nTotal a pagar 41.000').amount,41000)
  const mismatch=read('Factura\nTotal 51.200\nDescuento 1.200\nTotal 49.000\nEfectivo 50.000')
  assert.equal(mismatch.amount,null)
  assert.deepEqual(mismatch.choices,[51200,49000])
})

test('D1: el ahorro de redondeo se descuenta una sola vez y no se toma la fecha de resolución',()=>{
  const data=read('KOBA COLOMBIA SAS\nResolución del 10 de diciembre de 2020\nCODIGO DESCRIPCION\n12345678 CAFE TOSTADO/MOLIDO 3 25,200 C\nTOTAL NETO 26,460\nAHORRO ADICIONAL -10\nTOTAL 26,450\nEFECTIVO 30,000\nCAMBIO 3,550\nVIGENTE HASTA\n2026-04-30\n10/04/26 09:40')
  assert.equal(data.detail,'Café tostado molido · D1')
  assert.equal(data.date,'2026-04-10')
  assert.equal(data.amount,26450)
  assert.equal(read('Tiendas D1\nTOTAL NETO 24.980\nAHORRO ADICIONAL -30\nTOTAL 14.950').amount,null)
})

test('Olímpica: total antes del resumen fiscal y fecha de impresión al final de la tirilla',()=>{
  const data=read('OLIMPICA S.A.\nFECHA DE EXPEDICION 25/06/13\n123456 ATUN LON/AG\n01 un 8.000\n123456 AHORRO 400-\n123457 AVENA NATURAL D\n02 un 4.000\n**SUBTOTAL/TOTAL $ 11.600\nEFECTIVO 20.000\nTOTAL ARTICULOS 2\nDETALLE DE IMPUESTOS IVA\nTOTAL 11.600 10.000 1.600\nFecha de proceso: Jun 13/2025 12:20\nJun/13/2025 12 10')
  assert.equal(data.amount,11600)
  assert.equal(data.detail,'Atún y avena · Olímpica')
  assert.equal(data.date,'2025-06-13')
  assert.equal(data.time,'12:10')
})

test('Grupo Éxito: toma el valor final con impuestos y no vuelve a descontar el ahorro',()=>{
  const data=read('Grupo Éxito\nFecha Validación DIAN: 2024-02-16 08:00\nFECHA ELABORACION Febrero 15 del 2024 20:34:59\nFECHA VENCIMIENTO Febrero 18 del 2024\n123456 1.- AGUA CON GAS 063 UN 2 7,000.00\nTU AHORRO FUE 1200\nVALOR A PAGAR: 5,800.00 COP')
  assert.equal(data.amount,5800)
  assert.equal(data.detail,'Agua con gas · Éxito')
  assert.equal(data.date,'2024-02-15')
  assert.equal(data.time,'20:34')
})

test('El título omite filas dañadas y el total conserva el descuento aunque la fecha esté en otra línea',()=>{
  const data=read(['Tienda X!Z% 8','Factura de venta 91','Fecha de expedición:',
    '28 / 12 / 2026','Huevos @@@ XX---Z 12.000','AQW....Z 8.000',
    'Subtotal $ 20.000','Descuento $ 2.000','TOTAL A PAGAR $ 18.000',
    'Efectivo $ 50.000','Cambio $ 32.000','Fecha impresión 29/12/2026 08:30'].join('\n'))
  assert.equal(data.detail,'Huevos')
  assert.equal(data.date,'2026-12-28')
  assert.equal(data.amount,18000)
  assert.equal(read('Factura\nFecha emisión 28/12/2026 Fecha de vencimiento 30/12/2026\nTOTAL 2000').date,'2026-12-28')
})

test('Solo productos y comercios reconocibles, sin inventar el precio ni la fecha',()=>{
  assert.equal(read('Tiendas D1\nFactura\n123456 HUEVOS AA 5.000\n791234 XYLZQW 1.500\nTOTAL 6500').detail,'Huevos · D1')
  assert.equal(read('Factura\nHuevos *** XX 5.000\n##Xz 1.500\nArroz $$$ 2.000\nTotal 8500').detail,'Huevos y arroz')
  assert.equal(read('Tiendas D1\nFactura\n123456 AQ..B@ 10.000\nTOTAL 10000').detail,'Compra en D1')
  const r=read('Tienda !!!##@@\nFactura\nXXQQQ $ 9.000\nSubtotal 9.000\nVence 28/02/2027')
  assert.equal(r.detail,'Compra')
  assert.equal(r.date,'')
  assert.equal(r.amount,null)
  assert.equal(read('XYZQ $ 20.000').amount,null)
})

test('Tiendas conocidas: dos totales a pagar distintos requieren confirmación',()=>{
  for(const shop of ['Tiendas D1','Grupo Éxito','Olímpica S.A.']){
    const r=read(shop+'\nFactura\n28/12/2026\nFecha impresión 29/12/2026 10:30\nTOTAL A PAGAR 30.000\nTOTAL A PAGAR 25.000')
    assert.equal(r.date,'2026-12-28')
    assert.equal(r.amount,null)
    assert.deepEqual(r.choices,[30000,25000])
  }
})

test('Olímpica: fecha de caja AA/MM/DD aun sin pie o con el encabezado dañado por OCR',()=>{
  const long=read(['OLIMPICA S.A.','FECHA DE EXPEDICION 26/04/02','2281502 GALLETA TOSH MIEL',
    '2200440 CAFE JUAN VALDEZ','1116196 ATUN VAN CAMPS','Insti:0609 RM Mastercard DB',
    'x*SUBTOTAL/TOTAL ---> $ 1.068.290','TOTAL ARTICULOS VENDIDOS < 73'].join('\n'))
  assert.equal(long.date,'2026-04-02')
  assert.equal(long.time,'')
  assert.equal(long.detail,'Galleta, café y más · Olímpica')
  assert.equal(long.amount,1068290)

  const full=read(['OLIMPICA S.A.','FECHA DE ExProrcion 26/03/14','2318625 ATUN LON/AG',
    '2146350 AVENA COLANTA','2299068 PAN TAJ BCO','AXSUBTOTAL/TOTAL - $ 131.330',
    'EFECTIVO 150.000','Fecha de proceso: Har 14/2026 13:11','Mz0/14/2026 13.09'].join('\n'))
  assert.equal(full.date,'2026-03-14')
  assert.equal(full.time,'13:09')
  assert.equal(full.detail,'Atún, avena y más · Olímpica')
  assert.equal(full.amount,131330)
})

test('Solo interpretar la fecha corta de expedición del formato POS de Olímpica como AA/MM/DD',()=>{
  const pos=header=>read('Olímpica S.A.\n'+header+'\nTotal 10.000').date
  assert.equal(pos('Fecha de expedición:\n25/06/13'),'2025-06-13')
  assert.equal(pos('Fecha de expedición 02/04/2026'),'2026-04-02')
  assert.equal(pos('Fecha de expedición 2026-04-02'),'2026-04-02')
  assert.equal(pos('Fecha de expedición 26/02/31'),'')
  assert.equal(pos('Fecha de expedición 14/03/26\nMar/14/2026 13:09'),'2026-03-14')
  assert.equal(pos('Fecha compra: 14/03/26'),'2026-03-14')
  assert.equal(read('D1 SAS\nFecha de expedición 14/03/26\nTotal 7.800').date,'2026-03-14')
  assert.equal(read('Nequi\nEnviaste a Ana\nCuánto $30.000\nCuándo 02/04/26 13:21').date,'2026-04-02')
})
