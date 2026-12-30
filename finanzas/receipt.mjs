// Pure, local extraction. Never put OCR text or identifiers in the movement.
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const months = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic']
const pad = n => String(n).padStart(2, '0')

// Olímpica prints YY/MM/DD in the POS issue header. Use the matching
// transaction stamp, if present, to disambiguate an alternate DD/MM/YY slip.
function issueDateParts(a,c,label,lines,olimpica) {
  if (a.length===4) return [a,c]
  if (c.length===4) return [c,a]
  const pos = olimpica && /\b(?:fecha\s+(?:de\s+)?exp[a-z]*cion|expedicion)\b/.test(label)
  if (a.length===2 && (pos || /\bexpedicion\b/.test(label))) {
    const printed = (day,year) => lines.some(line =>
      line.includes(day+'/20'+year) && /\b\d{1,2}[:. ]\d{2}\b/.test(line))
    if (printed(c,a) || (pos && !printed(a,c))) return ['20'+a,c]
  }
  return ['20'+c,a]
}

function timestamps(lines,shop) {
  const olimpica=shop==='Olímpica'
  const normalized = lines.join('\n')
    .replace(/\b(\d{1,2})[\s/-]+(?:de\s+)?(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)[a-z]*\.?,?[\s/-]+(?:de[l]?\s+)?(\d{4})\b/g,
      (_,d,m,y) => d+'/'+(months.indexOf(m)+1)+'/'+y)
    .replace(/\b(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)[a-z]*\.?[\s/-]+(\d{1,2})[,/\s-]+(?:de[l]?\s+)?(\d{4})\b/g,
      (_,m,d,y) => d+'/'+(months.indexOf(m)+1)+'/'+y)
    .replace(/(\d)[ \t]*([./-])[ \t]*(?=\d)/g,'$1$2')
    .split(/\n|(?<=\d)[ \t]+(?=(?:fecha (?:de )?)?(?:vencimiento|vence|emision|expedicion|elaboracion|impresion|validacion)\b)/)
  let date = '', time = '', bestDate = -1, bestTime = -1
  for (const [i,line] of normalized.entries()) {
    const prior=normalized[i-1]||''
    const label = /\b(fecha|emision|cuando|vencimiento|vence|expedicion|elaboracion|impresion|validacion|compra)\b/.test(line) || /\d/.test(prior) ? line : prior
    const admin=/\b(vence|vencimiento|vigencia|vigente hasta|resolucion|resol|autorizacion|rango autorizado)\b/
    if (admin.test(line) || (admin.test(prior) && !/\d/.test(prior) && !/fecha/.test(line)) ||
        (/vigente hasta/.test(prior) && /^\d{4}[-/]/.test(line))) continue
    let score = /fecha|emision|cuando|hora|expedicion/.test(label) ? 4 : 1
    const secondary=/validacion|proceso|impresion/.test(label)
    if (secondary) score=0
    if (/elaboracion|emision|expedicion|fecha (?:de )?compra/.test(label)) score=8
    const m = line.match(/\b(\d{4}|\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})\b/)
    if (m) {
      const [,a,b,c] = m
      const [y,d] = issueDateParts(a,c,label,lines,olimpica)
      if (!secondary && /\d{1,2}:\d{2}/.test(line)) score+=3
      const iso = y+'-'+pad(b)+'-'+pad(d)
      const parsed = new Date(iso+'T12:00Z')
      if (+y>=2000 && +y<2100 && Number.isFinite(+parsed) && parsed.toISOString().startsWith(iso)) {
        if (score>bestDate) { date=iso; bestDate=score }
        score += 6
      }
    }
    if (i>0 && /\d{1,4}[./-]\d{1,2}[./-]\d{2,4}\b/.test(normalized[i-1])) score += 5
    const t = line.match(/\b([01]?\d|2[0-3])\s*:\s*([0-5]\d)(?::\d\d)?(?:\s*([ap])\.?\s*m\b)?/)
    // Product and payment references on POS rolls can look like clock times.
    if (olimpica && !m && !/\bhora\b/.test(label) && !/^\d{1,2}:\d{2}\b/.test(line)) continue
    if (t && score>bestTime) {
      const hour = t[3] && +t[1]<=12 ? +t[1]%12+(t[3]==='p'?12:0) : +t[1]
      time=pad(hour)+':'+t[2]
      bestTime=score
    }
  }
  // Footer stamps on narrow receipts sometimes lose their time separator.
  // Only recover the time if the day and year match the selected purchase.
  if (date) {
    for(const line of lines) {
      const stamp=line.match(/^[a-z0-9]{3}\/(\d{2})\/(20\d\d)\s+([01]\d|2[0-3])[:. ]([0-5]\d)\b/)
      if(stamp && stamp[1]===date.slice(-2) && stamp[2]===date.slice(0,4)) time=stamp[3]+':'+stamp[4]
    }
  }
  return {date,time}
}

// Parse text in order: a receipt often prints several labels on one line,
// or puts "Cuánto", the currency and the number on three separate lines.
// Some tills print "Total" both before and after the discount. Only accept
// the subtraction if the net is independently printed as a total or card charge.
function discountedTotal(lines) {
  const entries = []
  for (const raw of lines) {
    const line = raw.replace(/[.,]\s+(?=\d{3}\b)/g,s=>s.trim())
    const kind = /\b(?:total (?:de )?descuentos?|descuentos?|dcto)\b/.test(line) ? 'discount' :
      /\b(?:tarjeta|debito|credito|pago con tarjeta)\b/.test(line) ? 'card' :
      /^[^a-z]*(?:sub\s*total|total|otal|tota[!\]]|valor total)\b(?!\s*(?:de )?(?:iva|impuestos?|items?|articulos?|productos?|ahorro|recibido|efectivo))/.test(line) ? 'total' : ''
    if (!kind || /%/.test(line)) continue
    const n = line.match(/(?:^|[^\d.,])(\d{1,3}(?:[., ]\d{3})+|\d+)(?:[.,]00)?\s*(?:cop)?$/)
    const value = n ? Number(n[1].replace(/\D/g,'')) : 0
    if (value>0 && value<=9999999999999) entries.push({kind,value})
  }
  const start = entries.findIndex(row=>row.kind==='discount')
  if (start<1) return null
  const before = entries.slice(0,start).filter(row=>row.kind==='total').at(-1)
  if (!before) return null
  const after = entries.slice(start)
  const discounts = after.filter(row=>row.kind==='discount')
  if (discounts.length!==1) return null
  const net = before.value-discounts[0].value
  if (net>0 && after.some(row=>row.kind!=='discount' && row.value===net)) {
    return {amount:net,choices:[net],discountVerified:true}
  }
  return null
}

function amountFrom(lines, bank, invoice) {
  if (invoice && !lines.some(l=>/\b(?:a pagar|total neto|total final)\b/.test(l))) {
    const verified = discountedTotal(lines)
    if (verified) return verified
  }
  const amounts = new Map()
  const labels = /\b(sub\s*total|total (?:iva|impuestos?|descuentos?|articulos?|items?|productos?|ahorro|unidades|propina)\b(?! incluido)|iva(?! incluido)|impuestos?|cambio|descuentos?|saldo|vuelt[oa]s?|devuelta|efectivo|recibido en efectivo|propina|comision|costo del envio|ahorro|total a pagar|neto a pagar|valor a pagar|total pagado|total neto|gran total|total factura|total venta|total de la compra|valor total|a pagar|total|cuanto|monto|importe|valor (?:del envio|enviado|recibido|pagado|de la transferencia|de la compra|de la transaccion)|valor)\b/g
  let pending = 0
  for (const raw of lines) {
    const line = raw.replace(/(total|valor|cuanto|monto|importe)(?=\d)/g,'$1 ').replace(/\bt\s*[o0]\s*t\s*a\s*[l1i]\b/g, 'total')
      .replace(/\bcuant0\b/g,'cuanto').replace(/\bsub[- ]+total\b/g,'subtotal')
      .replace(/(?<=\d)[.,]\s+(?=\d{2,3}\b)/g, s=>s.trim())
      .replace(/(?<![a-z])(?=[\doli.,]*\d)[\doli][\doli.,]*(?![a-z])/g,
        n=>n.replace(/o/g,'0').replace(/[il]/g,'1'))
    // Counts, taxes, sub-totals and tender are not prices to pay.
    const parts = line
      .replace(/\btotal\s+\d+\s+(?:items?|productos?|articulos?)\b/g,'total')
      .replace(/\b(?:vlr|vr)\.?\s+(?=total|a pagar|neto)/g,'valor ')
      .replace(/\btotal\s+(?:de\s+)?(?:los\s+)?(?:articulos?|items?|productos?|unidades|lineas|cantidad|puntos|bolsas|descuentos?|ahorros?|cambio|recibido|efectivo|exent[oa]|gravado|sin iva|sin impuestos?|antes de impuestos?)\b/g,'subtotal')
      .replace(/\b(?:valor|monto|importe)\s+(?:del?\s+)?(?:iva|impuestos?|descuento|cambio|recibido)\b/g,'subtotal')
      .replace(/\b(?:valor total a pagar|total a cancelar|total a cobrar|total final|valor neto a pagar|neto a cancelar|total con impuestos|importe a pagar)\b/g,'total a pagar')
      .replace(/\b(?:total de la factura|total de venta|valor neto|valor factura|total cop)\b/g,'total')
      .split(labels)
    let score = pending
    pending = 0
    for (let i=0; i<parts.length; i+=2) {
      const label = parts[i-1]
      if (label) {
        if (/^(total a pagar|neto a pagar|valor a pagar|total neto|a pagar)$/.test(label)) score=12
        else if (label==='total pagado') score=9
        else if (/^(total|valor total|gran total|total factura|total venta|total de la compra|cuanto|monto|importe|valor .+)$/.test(label)) score=10
        else score=label==='valor'?6:-1
      }
      const part = parts[i].replace(/^\s*[:=]+/, ' ').replace(/\bcop(?=\d)/g,'cop ')
      const currency = /\$|\bcop\b/.test(part)
      if (/\b(?:referencia|ref|nit|celular|telefono|numero de|comprobante|fecha|cuenta|factura no)\b/.test(part) && !currency) continue
      const numbers = [...part.matchAll(/(?<![\d.,:/a-z])(\d{1,3}(?:[., '’]\d{3})+|\d+)(?:[.,](\d{1,2}))?(?![\d:/a-z]|[.,]\d)/g)]
      if (!numbers.length) {
        if (i===parts.length-1 && (label || currency || /^(?:[.,: *=-]|cop)+$/.test(part)))
          pending = score || 4
        continue
      }
      if (score<0) continue
      for (const match of numbers) {
        const money = /\$\s*$|\bcop\s*$/.test(part.slice(0,match.index)) || /^\s*cop\b/.test(part.slice(match.index+match[0].length))
        const standalone = bank && /^[\s\d.,+-]+$/.test(part) && /[.,]\d{3}/.test(part)
        if (invoice && score<6) continue
        if (!score && !money && !standalone) continue
        if (currency && !money && numbers.length>1) continue
        if (invoice && /^\s*%/.test(part.slice(match.index+match[0].length))) continue
        const amount = Math.round(Number(match[1].replace(/\D/g,''))+Number('0.'+(match[2]||'0')))
        if (!amount || amount>9999999999999 || (!money && /^3\d{9}$/.test(String(amount)))) continue
        const rank = score || (money?4:2)
        amounts.set(amount,Math.max(rank,amounts.get(amount)||0))
      }
    }
  }
  const sorted = [...amounts].sort((a,b)=>b[1]-a[1])
  const choices = sorted.filter(([,rank])=>rank===sorted[0][1]).map(([v])=>v)
  return {amount:choices.length===1?choices[0]:null, choices:choices.slice(0,4)}
}

function contact(lines, incoming) {
  const pattern = incoming
    ? /^(?:de parte de|de quien|recibiste (?:dinero )?de|recibido de|transferencia de|remitente|originador|de)\b\s*:?\s*/
    : /^(?:para quien|para|beneficiario|destinatario|a nombre de|(?:le )?enviaste (?:dinero )?a|pago a|transferencia a|enviado a|a)\b\s*:?\s*/
  for (const [i,line] of lines.entries()) {
    const label = plain(line).match(pattern)
    if (!label) continue
    const name = (line.slice(label[0].length).trim() || lines[i+1] || '')
      .split(/\s+(?:cu[aá]nto|n[uú]mero|nequi|celular|referencia|fecha|valor|monto|por \$)\b|[$\d]/i)[0]
      .replace(/^[^\p{L}]+|[^\p{L}]+$/gu,'')
    if (name.length<2 || name.length>55 || name.split(' ').length>7 ||
        /\b(?:referencia|nequi|cuanto|numero|celular|comprobante|mensaje|cuenta|banco|fecha|hora|valor|monto|cuando|dinero|disponible|llave|transaccion|envio|origen)\b/.test(plain(name))) continue
    if (/^[\p{L} .'*’-]+$/u.test(name)) return name
  }
  return ''
}

// Item rows contribute to the title, never to the amount. A column named
// "Vlr. total" is not the total of the invoice.
const tableHeader = /\b(?:descripcion|detalle|articulos?|productos?|codigo|cant(?:idad)?|precio unitario|vr unit|vlr unit)\b/
const summary = /^(?:sub[\s-]*total|total(?:\b|(?=\d))|gran total|a pagar|neto\b|importe\b|monto\b|(?:valor|vlr|vr)\.? (?:total|neto|a pagar|pagado|de la compra)|iva\b|impuestos?|base gravable|efectivo|forma de pago|medio de pago|recibido\b|cambio\b|vuelt[oa]|tarjeta\b|pago con)/
const metadata = /\b(?:nit|rut|tel|telefono|celular|correo|direccion|calle|cra|carrera|avenida|local|punto de venta|sucursal|sede|caja|cajero|cajera|atendido|vendedor|turno|mesa|pedido|orden|factura|documento|venta|recibo|tiquete|pos|cufe|cude|dian|resolucion|autorizacion|fecha|hora|cliente|adquiriente|adquirente|consumidor|comprador|cedula|identificacion|ref|referencia|puntos|descuento|descuentos|dcto|ahorro|propina|servicio sugerido|bienvenido|gracias|www|nequi|saldo|impuesto|forma de pago|medio de pago)\b/
const priceSuffix = /(?:^|\s|\$)(?:COP\s*)?\$?\s*(?:\d{1,3}(?:[., ]\d{3})+|\d{3,})(?:[.,]\d{1,2})?\s*(?:COP|[A-Z*])?$/i

// OCR is evidence, not a title. Only copy recognizable product labels,
// never barcodes, units, promotions or a guessed commercial name.
const productWords = (
  'huevo huevos leche yogur yogurt queso quesito mantequilla crema avena cereal pan arepa arepas '+
  'harina arroz pasta espagueti azúcar sal aceite vinagre café té chocolate cacao atún sardinas '+
  'pollo carne res cerdo pescado salmón camarón jamón salchicha chorizo tocino pechuga chuleta '+
  'frijol fríjol frijoles lenteja lentejas garbanzo garbanzos maíz arveja papa papas yuca '+
  'tomate cebolla zanahoria lechuga ajo limón naranja banano bananos plátano aguacate '+
  'aguacates manzana pera mango piña fresa fresas sandía papaya uva uvas pepino brócoli coliflor '+
  'almendras maní nueces galleta galletas tostadas granola miel arequipe mermelada helado '+
  'agua jugo gaseosa cerveza vino bebida bebidas soda pasabocas salsa mayonesa mostaza '+
  'jabón papel champú shampoo acondicionador detergente suavizante cloro desinfectante alcohol '+
  'pañales pañitos servilletas bolsas esponja desodorante protector toallas cepillo limpiador '+
  'acetaminofén ibuprofeno vitaminas pañuelos bloqueador ropa zapatos camiseta gasolina'
).split(' ')
const productIndex = new Map(productWords.map(word=>[plain(word),word]))
const phrases = [
  'agua con gas','agua sin gas','agua PET','café tostado molido','café molido',
  'café instantáneo','pan integral','arroz integral','arroz blanco','papel higiénico',
  'jabón líquido','leche entera','leche deslactosada','aceite de oliva','crema dental',
  'carne molida','pechuga de pollo','salsa de tomate','avena en hojuelas'
]

function productLabel(raw) {
  const words=plain(raw).replace(/^[^a-z]+/,'').replaceAll('/',' ')
  const head = words.match(/^[a-z]+/)?.[0]
  if (!productIndex.has(head)) return ''
  const phrase=phrases.find(p=>words===plain(p)||words.startsWith(plain(p)+' '))
  return phrase || productIndex.get(head)
}

function shopLabel(raw) {
  const key=plain(raw)
  if (/^jeronimo martins colombia\b/.test(key)) return 'Ara'
  if (/^(?:tiendas? )?d1\b/.test(key)) return 'D1'
  if (/^(?:tiendas? )?ara\b/.test(key)) return 'Ara'
  if (/^(?:farmatodo|carulla|jumbo|euro|alkosto|pricesmart|makro|exito|olimpica)$/.test(key)) return raw
  // If a heading isn't clearly a store, omit it instead of copying a stray OCR row.
  if (!/^(?:supermercados?|tiendas?|mercado|minimercado|panaderia|farmacia|drogueria|restaurante|fruver|almacenes?|autoservicio) /.test(key)) return ''
  const words=raw.split(' ')
  if (words.length>5 || words.some(word=>!(/^[a-záéíóúüñ]{2,16}$/i.test(word) &&
      /[aeiou]/.test(plain(word)) && !/(.)\1\1|[^aeiou]{4}/.test(plain(word))))) return ''
  return raw
}

function purchaseTitle(products,shop) {
  const [first,second]=products
  if (!first) return shop?'Compra en '+shop:'Compra'
  const start=first[0].toUpperCase()+first.slice(1)
  const label=products.size>2?start+', '+second+' y más':second?start+' y '+second:start
  return shop && label.length+shop.length<=75?label+' · '+shop:label
}

function itemName(row) {
  const name = row
    .replace(/^[\s#*.-]*(?:\d+(?:[.,]\d+)?\s*(?:x|und?s?|unid|kg|uds?|u)?\s+)+/i,'')
    .replace(/\s+(?:(?:x|und?s?|unid|kg|uds?|u)\s+)?(?:\$|COP\b|\d).*$/i,'')
    .replace(/^[^\p{L}]+|[^\p{L}\d]+$/gu,'').trim()
    .replace(/\s+(?:x|y|yx)$/i,'')
  if (metadata.test(plain(name)) || tableHeader.test(plain(name)) || summary.test(plain(name))) return ''
  return productLabel(name)
}

// Product codes are more reliable than right-aligned prices on multiline
// supermarket receipts. Never use a cashier, address, or promo as a product.
function storePurchase(lines) {
  const text = plain(lines.join('\n'))
  const shop = /\bkoba colombia\b|\btiendas d1\b|\bd1 s\.?a\.?s\b/.test(text) ? 'D1' :
    /\b(?:puntos olimpica|olimpica s\.?a|supertiendas (?:y droguerias )?olimpica)\b/.test(text) ? 'Olímpica' :
    /\b(?:grupo|almacenes) exito\b|\bexito s\.?a\b/.test(text) ? 'Éxito' : ''
  if (!shop) return null
  const names=new Set()
  for (const row of lines) {
    if (/sub\s*total\s*[:$/\d]|total (?:neto|nro|a pagar)|resumen de impuestos/i.test(row)) break
    const match=row.match(/^[|•\s]*(\d{5,14})\s+(?:[-—]\s*)?(?:\d{1,3}\s*[.-]+\s*)?(\p{L}.*)/u)
    if (!match) continue
    const name=match[2].split(/\s+(?:\d|[$%]|UN\b|UND\b|IVA\b)/i)[0].trim()
    if (/\b(?:facturacion|direccion|nombre|tel|fecha|efectivo|subtotal|resolucion|hora|cedula|caja|gerente|direccion|cajera|comprador|vendedor|consumidor|representacion|ahorr\w*|anorro|impuesto|puntos|pagos?|nit|resolucion|vigencia|fecha|cliente|telefonos?|documento|cajero|precio|descuentos?|promocion|factura|ajuste)\b/.test(plain(name))) continue
    const label=productLabel(name)
    if (label) names.add(label)
  }
  return {detail:purchaseTitle(names,shop),shop,hasItems:names.size>0}
}

function storeAmount(lines) {
  // When savings or rounding follow "total neto", use the later actual
  // total only if confirmed by the printed adjustment or cash minus change.
  // Let the general parser compare all explicit final amounts, even when
  // a known chain also prints an earlier subtotal or a conflicting amount.
  if (lines.some(line=>/\ba pagar\b/.test(line))) return null
  const values={}
  for (const line of lines) {
    if (/resumen de impuestos|detalle de impuestos/.test(line)) break
    const match=line.match(/(subtotal\s*\/\s*total|total neto|ahorro adicional|^total|^efectivo|^cambio)\s*[^a-z0-9]*([\d,.]+)\s*(?:cop)?$/)
    if (!match) continue
    const value=Number(match[2].replace(/[.,]00$/,'').replace(/[.,]/g,''))
    if (!Number.isSafeInteger(value)||value<=0||value>9999999999999) continue
    const key=match[1].replace(/\s*\/\s*/,'/')
    if (values[key] && values[key]!==value && key==='subtotal/total') return {amount:null,choices:[values[key],value]}
    values[key]=value
  }
  const total=values.total, net=values['total neto']
  const final=values['subtotal/total']
  if (final) return {amount:final,choices:[final]}
  if (net && total && total<net && lines.some(l=>l.includes('ahorro adicional'))) {
    if (total===net-values['ahorro adicional'] || total===values.efectivo-values.cambio) {
      return {amount:total,choices:[total],discountVerified:true}
    }
    return {amount:null,choices:[total,net]}
  }
  return null
}

function purchase(lines, normalized) {
  let shop = '', inTable = false, end = false
  const products = new Set()
  const paymentLines = []
  for (const [i,line] of lines.entries()) {
    const key = normalized[i].replace(/^[^a-z0-9]+/,'').replace(/\bt\s*[o0]\s*t\s*a\s*[l1i]\b/g,'total')
    if (tableHeader.test(key) && !summary.test(key) && !priceSuffix.test(line)) {
      inTable = true
      continue
    }
    // A standalone "Total" may be the last heading over the first product.
    if (/^total\s*:?\s*$/.test(key) && /[a-z]{2}/.test((normalized[i+1]||'').replace(/\bcop\b/g,''))) continue
    if (summary.test(key) && (!/^iva\b/.test(key) || /\btotal\b/.test(key))) end = true
    if (end) {
      paymentLines.push(normalized[i])
      continue
    }
    if (/^iva\b/.test(key)) continue
    const vendor = line.replace(/^(?:comercio|establecimiento|raz[oó]n social)\s*:\s*/i,'')
      .split(/\s+(?:nit|factura|tel[eé]fono|tel\.|caja)\b/i)[0]
      .replace(/\s+S\.?A\.?S\.?$/i,'').trim()
    const vendorKey = plain(vendor)
    if (/\b(?:cliente|comprador|adquirente|nombre|cajero|vendedor|telefono|direccion)\s*:?\s*$/.test(normalized[i-1]||'')) continue
    if (!shop && !inTable && !products.size && i<7 &&
        vendor.length<=50 && /\p{L}{2}/u.test(vendor) && !/\d{3}|\$|[<>@:/]/.test(vendor) &&
        !metadata.test(vendorKey) && !/\b(?:valor|precio|monto|pagar|total|electronic[ao]|original|copia|regimen|responsable|vencimiento|comprobante|pago|transferencia|unidades|items|cantidad)\b/.test(vendorKey)) {
      shop = shopLabel(vendor)
      if (shop) continue
    }
    // A weighed product has a separate quantity × unit price line.
    if (/^\d+(?:[.,]\s*\d+)?\s*(?:kgm?|k6m|gr?|und?s?|ea|lt?|ml)\b/i.test(key)) continue
    if (metadata.test(key) || /(?:\d[-.]){2}\d/.test(line)) continue
    const item = line.replace(/(\d)[.,]\s+(?=\d{3}\b)/g,'$1.')
    const price = item.match(priceSuffix)
    if (!price && !(inTable && priceSuffix.test(lines[i+1]||''))) continue
    const name = itemName(price ? item.slice(0,price.index) : item)
    // Even an unrecognized product price is not a grand total.
    if (name || (price && /[a-z]{2}/.test(key))) inTable = true
    if (name) products.add(name)
  }
  const groceries = [...products].some(name=>/\b(?:aguacate|banano|arroz|leche|pan|huevos?|cafe|queso|mantequilla|pollo|carne|tomate|papa|azucar|yogur|pasta|harina|frijol|frijoles|agua|jugo|galletas)\b/.test(plain(name)))
  return {detail:purchaseTitle(products,shop),paymentLines,groceries,hasItems:inTable,products}
}

export function parseReceipt(raw) {
  const lines = raw.split(/\r?\n/).map(v=>v.trim().replace(/\s+/g,' ')).filter(Boolean)
  const normalized = lines.map(plain)
  const text = normalized.join('\n')
  const nequi = /\bne[qg]u[i1l!](?![a-z])/.test(text)
  const bill = /factura|sub\s*total|\biva\b|total a pagar|\bnit\b|tiquete|recibo de caja|\btotal\s*[:$\d]|\b(?:vlr|valor) (?:a pagar|total)\b/.test(text)
  const internal = /entre (mis|tus) cuentas|cuenta propia|a tu otra cuenta/.test(text)
  const income = /\b(recibiste|dinero recibido|transferencia recibida|te envio|te enviaron|pago recibido|recibido de|te consignaron|has recibido)\b/.test(text)
  const sent = /\b(enviaste|pagaste|pago realizado|envio exitoso|envio realizado|transferencia enviada|has enviado)\b/.test(text)
  const bank = internal || (nequi && (income || sent) && /\b(?:cuanto|envio exitoso|recibiste|enviaste)\b/.test(text)) ||
    (!bill && (income || sent || nequi || /\btransferencia\b/.test(text) || (/\bcuanto\b/.test(text) && /\b(para|referencia|llave)\b/.test(text))))
  const from = bank ? contact(lines,true) : ''
  const to = bank ? contact(lines,false) : ''
  const incoming = bank && (income || (!sent && from && !to))
  const outgoing = sent || (!income && to && !from)
  const invoice = !bank ? purchase(lines,normalized) : null
  const store = !bank && storePurchase(lines)
  const isPurchase = !bank && (bill || !!store || invoice.hasItems || invoice.paymentLines.length>0)
  const type = internal?'transferencia':incoming&&!outgoing?'ingreso':!incoming&&(outgoing||isPurchase)?'gasto':''
  const category = type==='ingreso'?'Otros ingresos':internal?'Transferencia interna':
    /supermercado|restaurante|panaderia|alimentacion|\bexito\b|\bd1\b|\bara\b/.test(text)?'Alimentación':
    /farmacia|drogueria|farmatodo/.test(text)?'Salud':
    /gasolina|combustible|galones/.test(text)?'Gasolina':
    (store || invoice?.groceries)?'Alimentación':isPurchase?'Compras':'Otros gastos'
  const money = /\b(?:usd|eur|mxn)\b/.test(text) ? {amount:null,choices:[]} :
    (store && storeAmount(normalized)) || amountFrom(isPurchase ? invoice.paymentLines : normalized,bank,isPurchase)
  const purchaseDetail = store && !store.hasItems ? purchaseTitle(invoice.products,store.shop) : store?.detail || invoice?.detail
  const detail = internal?'Transferencia entre cuentas':
    !bank?(isPurchase||money.amount?purchaseDetail:''):
    incoming&&from?'Transferencia de '+from:outgoing&&to?'Transferencia a '+to:
    nequi?'Transferencia por Nequi':'Transferencia'
  return {type,isPurchase,...money,...timestamps(normalized,store?.shop),nequi,category,detail,
    failed:/\b(fallid[ao]|rechazad[ao]|en proceso|no exitos[ao]|pendiente de confirmacion|transaccion pendiente|envio pendiente|transferencia pendiente|cancelada)\b/.test(text)}
}
