// Pure, local extraction. Never put OCR text or identifiers in the movement.
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const months = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic']
const pad = n => String(n).padStart(2, '0')

function timestamps(lines) {
  const normalized = lines.join('\n')
    .replace(/\b(\d{1,2})[\s/-]+(?:de\s+)?(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)[a-z]*\.?,?[\s/-]+(?:de[l]?\s+)?(\d{4})\b/g,
      (_,d,m,y) => d+'/'+(months.indexOf(m)+1)+'/'+y)
    .split('\n')
  let date = '', time = '', bestDate = -1, bestTime = -1
  for (const [i,line] of normalized.entries()) {
    const label = /\b(fecha|emision|cuando|hora|vencimiento|vence|expedicion)\b/.test(line) ? line : normalized[i-1] || ''
    if (/\b(vence|vencimiento|vigencia)\b/.test(line) ||
        (/\b(vence|vencimiento|vigencia)\b/.test(label) && !/\d/.test(label))) continue
    let score = /fecha|emision|cuando|hora|expedicion/.test(label) ? 4 : 1
    const m = line.match(/\b(\d{4}|\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})\b/)
    if (m) {
      const [,a,b,c] = m
      const [y,d] = a.length===4 ? [a,c] : [c.length===2?'20'+c:c,a]
      const iso = y+'-'+pad(b)+'-'+pad(d)
      const parsed = new Date(iso+'T12:00Z')
      if (+y>=2000 && +y<2100 && Number.isFinite(+parsed) && parsed.toISOString().startsWith(iso)) {
        if (score>bestDate) { date=iso; bestDate=score }
        score += 6
      }
    }
    if (i>0 && /\d{1,4}[./-]\d{1,2}[./-]\d{2,4}\b/.test(normalized[i-1])) score += 5
    const t = line.match(/\b([01]?\d|2[0-3])\s*:\s*([0-5]\d)(?::\d\d)?(?:\s*([ap])\.?\s*m\b)?/)
    if (t && score>bestTime) {
      const hour = t[3] && +t[1]<=12 ? +t[1]%12+(t[3]==='p'?12:0) : +t[1]
      time=pad(hour)+':'+t[2]
      bestTime=score
    }
  }
  return {date,time}
}

// Parse text in order: a receipt often prints several labels on one line,
// or puts "Cuánto", the currency and the number on three separate lines.
function amountFrom(lines, bank) {
  const amounts = new Map()
  const labels = /\b(sub\s*total|total (?:iva|impuestos?|descuentos?|articulos?|items?|productos?|ahorro|unidades|propina)\b(?! incluido)|iva(?! incluido)|impuestos?|cambio|descuentos?|saldo|vuelt[oa]s?|devuelta|efectivo|recibido en efectivo|propina|comision|costo del envio|ahorro|total a pagar|neto a pagar|valor a pagar|total pagado|total neto|gran total|total factura|total venta|total de la compra|valor total|a pagar|total|cuanto|monto|importe|valor (?:del envio|enviado|recibido|pagado|de la transferencia|de la compra|de la transaccion)|valor)\b/g
  let pending = 0
  for (const raw of lines) {
    const line = raw.replace(/(total|valor|cuanto|monto|importe)(?=\d)/g,'$1 ').replace(/\bt\s*[o0]\s*t\s*a\s*[l1i]\b/g, 'total')
      .replace(/\bcuant0\b/g,'cuanto').replace(/\bsub[- ]+total\b/g,'subtotal')
      .replace(/(?<=\d)[.,]\s+(?=\d{2,3}\b)/g, s=>s.trim())
      .replace(/(?<![a-z])(?=[\doli.,]*\d)[\doli][\doli.,]*(?![a-z])/g,
        n=>n.replace(/o/g,'0').replace(/[il]/g,'1'))
    const parts = line.split(labels)
    let score = pending
    pending = 0
    for (let i=0; i<parts.length; i+=2) {
      const label = parts[i-1]
      if (label) {
        if (/^(total a pagar|neto a pagar|valor a pagar|total pagado|total neto|a pagar)$/.test(label)) score=12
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
        if (!score && !money && !standalone) continue
        if (currency && !money && numbers.length>1) continue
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

function purchase(lines) {
  for (const line of lines.slice(0,6)) {
    const shop = line.replace(/^(?:comercio|establecimiento|raz[oó]n social)\s*:\s*/i,'')
      .split(/\s+(?:nit|factura|tel[eé]fono|tel\.|caja)\b/i)[0].trim()
    if (shop.length>55 || !/\p{L}{2}/u.test(shop) || /\d{3}|\$|[<>@]/.test(shop)) continue
    if (/\b(?:total|subtotal|iva|valor|monto|pagar|efectivo|cambio|vuelto|descuento|tarjeta|recibo|venta|factura|documento|electronica|pos|tiquete|nit|caja|fecha|hora|cliente|comprador|cajero|direccion|calle|carrera|tel|telefono|cant|descripcion|precio|bienvenido|gracias)\b/.test(plain(shop))) continue
    return 'Compra en '+shop
  }
  return 'Compra'
}

export function parseReceipt(raw) {
  const lines = raw.split(/\r?\n/).map(v=>v.trim().replace(/\s+/g,' ')).filter(Boolean)
  const normalized = lines.map(plain)
  const text = normalized.join('\n')
  const nequi = /\bne[qg]u[i1l!](?![a-z])/.test(text)
  const bill = /factura|sub\s*total|\biva\b|total a pagar|nit\b|tiquete|recibo de caja/.test(text)
  const internal = /entre (mis|tus) cuentas|cuenta propia|a tu otra cuenta/.test(text)
  const income = /\b(recibiste|dinero recibido|transferencia recibida|te envio|te enviaron|pago recibido|recibido de|te consignaron|has recibido)\b/.test(text)
  const sent = /\b(enviaste|pagaste|pago realizado|envio exitoso|envio realizado|transferencia enviada|has enviado)\b/.test(text)
  const bank = internal || income || sent || /\btransferencia\b/.test(text) || (nequi && !bill) || (/\bcuanto\b/.test(text) && /\b(para|referencia|llave)\b/.test(text))
  const from = bank ? contact(lines,true) : ''
  const to = bank ? contact(lines,false) : ''
  const incoming = income || (!sent && from && !to)
  const outgoing = sent || (!income && to && !from)
  const type = internal?'transferencia':incoming&&!outgoing?'ingreso':!incoming&&(outgoing||bill&&!bank)?'gasto':''
  const category = type==='ingreso'?'Otros ingresos':internal?'Transferencia interna':
    /supermercado|restaurante|panaderia|alimentacion|\bexito\b|\bd1\b|\bara\b/.test(text)?'Alimentación':
    /farmacia|drogueria|farmatodo/.test(text)?'Salud':
    /gasolina|combustible|galones/.test(text)?'Gasolina':bill?'Compras':'Otros gastos'
  const money = /\b(?:usd|eur|mxn)\b/.test(text)?{amount:null,choices:[]} : amountFrom(normalized,bank)
  const detail = internal?'Transferencia entre cuentas':
    !bank?(bill||money.amount?purchase(lines):''):
    incoming&&from?'Transferencia de '+from:outgoing&&to?'Transferencia a '+to:
    nequi?'Transferencia por Nequi':'Transferencia'
  return {type,...money,...timestamps(normalized),nequi,category,detail,
    failed:/\b(fallid[ao]|rechazad[ao]|en proceso|no exitos[ao]|pendiente de confirmacion|transaccion pendiente|envio pendiente|transferencia pendiente|cancelada)\b/.test(text)}
}
