const el = id => document.getElementById(id)
const form = el('tx-form')
const scan = el('tx-scan')
const status = el('scan-status')
const hint = status.textContent
const choices = el('scan-choices')
const review = el('scan-reviewed')
const required = ['tx-fecha','tx-hora','tx-cuenta','scan-reviewed']
const categories = {
  'Otros ingresos': 'Otros Ingresos', 'Otros gastos': 'Otros Gastos',
  'Alimentación': 'Mercado y Comida', 'Gasolina': 'Gasolina',
  'Compras': 'Compras / Ropa', 'Salud': 'Cuidado Personal',
}

function showChoices(values) {
  choices.hidden = !values.length
  choices.replaceChildren()
  for (const value of values) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = '$ '+value.toLocaleString('es-CO')
    button.onclick = () => {
      setMontoValue(value)
      review.checked = false
      el('tx-monto').focus()
    }
    choices.append(button)
  }
}

function fill(data) {
  el('tx-cuenta').value = data.nequi ? 'Nequi' : ''
  setTipo(data.type)
  el('tx-destino').value = ''
  if (categories[data.category]) el('tx-categoria').value = categories[data.category]
  el('tx-descripcion').value = data.detail
  el('tx-fecha').value = data.date
  el('tx-hora').value = data.time
  setMontoValue(data.amount)
  showChoices(data.amount ? [] : data.choices)
  el('scan-review').hidden = false
  review.checked = false
  for (const id of required) el(id).required = true

  const missing = ['tipo','monto','cuenta','fecha','hora'].filter(key=>!el('tx-'+key).value)
  if (data.type==='transferencia') missing.push('destino')
  const repeated = data.amount && transactions.some(t =>
    t.monto===data.amount && t.fecha===data.date && t.hora===data.time)
  status.textContent = [
    repeated ? 'Ya hay un movimiento con ese monto, fecha y hora.' : '',
    choices.hidden ? '' : 'Toca el monto correcto o escríbelo abajo.',
    missing.length ? 'Completa: '+missing.join(', ')+'.' : 'Datos leídos. Revisa el monto y la cuenta.',
  ].join(' ').trim()
}

let version = 0
form.addEventListener('reset', () => {
  version++
  form.inert = false
  delete form.dataset.reading
  scan.hidden = false
  el('scan-review').hidden = true
  for (const id of required) el(id).required = false
  status.textContent = hint
  showChoices([])
})

async function onPhoto(event) {
  const input = event.target
  const file = input.files[0]
  input.value = ''
  if (!file || form.dataset.reading || scan.hidden || el('btn-submit').disabled) return
  if ((el('tx-monto').value || el('tx-descripcion').value) &&
      !confirm('¿Reemplazar los datos del formulario con los de esta foto?')) return
  const current = ++version
  const progress = message => {
    if (current === version) status.textContent = message
  }
  form.dataset.reading = 'yes'
  form.inert = true
  progress('Preparando el lector… La primera vez puede tardar unos segundos.')
  try {
    const {readPhoto} = await import('./read-photo.mjs')
    const data = await readPhoto(file, progress)
    if (current !== version) return
    if (data.failed) return progress('La operación parece fallida o pendiente. Comprueba el pago.')
    if (!data.detail && !data.choices.length) return progress('Prueba con una foto más clara.')
    fill(data)
  } catch {
    progress('No se pudo leer. Prueba con una imagen JPG o PNG clara y revisa tu conexión.')
  } finally {
    if (current === version) {
      form.inert = false
      delete form.dataset.reading
    }
  }
}

for (const input of scan.querySelectorAll('input[type=file]')) {
  input.previousElementSibling.onclick = () => input.click()
  input.onchange = onPhoto
}
