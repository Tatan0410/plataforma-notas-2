// =====================================================
// public/js/boletin.js
// Hoja oficial del boletín de COLMETRO.
//
// Modos:
//   1) Individual:  /boletin.html?documento=...&anio=...&periodo=...
//   2) Masivo:       /boletin.html?masivo=1&curso=...&periodo=...&anio=...
//
// La sesión es la MISMA del portal (localStorage 'sc-sesion'): el token
// JWT viaja en la cabecera Authorization. Sin sesión, la API responde 401.
// =====================================================

const CLAVE_SESION = 'sc-sesion'

// Textos institucionales por defecto. Si el ADMIN los configura en
// config_institucion, el backend los manda en d.membrete / d.pie.
const MEMBRETE_DEFECTO =
  'Pre-Escolar Res: 20878 DE 1987- del M.E.N. · Básica Primaria Res: 12960 de 1998 del M.E.N · ' +
  'Básica Secundaria Res: 425 de 1990 de S.E. Dpto. Atlántico. - Media 686n de 1992 de S.E. Dpto. Atlántico. ' +
  '“Renovación de la aprobación, Resolución No 2309 de 15 Dic. de 1999 de S.E. Dpto Atlántico” · ' +
  'Inscripción DANE 308758001819'
const PIE_DEFECTO =
  'Carrera 12A No.51 37 Soledad - Atlántico  Teléfonos 3231283 - 3926611 - 3231107 - 3116799438'

const params = new URLSearchParams(window.location.search)
const anioParam = params.get('anio') || ''
const periodoParam = params.get('periodo') || ''
const esMasivo = params.get('masivo') === '1'
const cursoMasivo = params.get('curso') || ''
let identificador = params.get('estudianteId') || params.get('documento') || ''

let boletinActual = null
let puedeEditarObservaciones = false

function leerSesion() {
  try { return JSON.parse(localStorage.getItem(CLAVE_SESION) || 'null') } catch (e) { return null }
}

function esc(txt) {
  return String(txt === null || txt === undefined ? '' : txt)
    .replace(/&/g, '\u0026amp;')
    .replace(/</g, '\u0026lt;')
    .replace(/>/g, '\u0026gt;')
    .replace(/"/g, '\u0026quot;')
    .replace(/'/g, '\u0026#39;')
}

// Redondeo a 1 decimal con corrección de coma flotante.
// 8.95 → 9.0 (no 8.9) · 9.05 → 9.1
// SIN NOTA (null/undefined/'') se mantiene null: jamás se convierte en 0.
function redondear1(n) {
  if (n === null || n === undefined || n === '') return null
  const v = Number(n)
  if (!Number.isFinite(v)) return null
  return Math.round((v + Number.EPSILON) * 10) / 10
}

// Notas con 1 decimal (spec del boletín). Celda vacía si no hay nota.
function nota1(v) {
  const n = redondear1(v)
  if (n === null) return ''
  return n.toFixed(1)
}

// El backend ya manda el nivel; el rojo se decide por NIVEL, no por la nota.
function esBajo(nivel) {
  return String(nivel || '').toUpperCase() === 'BAJO'
}

function celda(v, nivel, clase) {
  const bajo = esBajo(nivel) ? ' bajo' : ''
  return '<td class="celda-num' + bajo + (clase ? ' ' + clase : '') + '">' + nota1(v) + '</td>'
}

// Nota de recuperación del período (R-I / R-II / R-III).
// Sin recuperación guardada la celda queda vacía.
function celdaRecuperacion(materia, periodo) {
  const rec = materia && materia.recuperaciones ? materia.recuperaciones[String(periodo)] : null
  return celda(rec, rec !== null && rec !== undefined ? 'BAJO' : null)
}

// Promedio del área en un período: Σ(nota efectiva × I.H.S.) / Σ(I.H.S.)
// La nota efectiva ya viene calculada del backend (m.notasEfectivas),
// calculada con la regla única notaEfectivaConRecuperacion.
function promedioAreaPeriodo(area, periodo) {
  let suma = 0
  let pesos = 0
  for (const m of area.materias) {
    const v = m.notasEfectivas ? m.notasEfectivas[String(periodo)] : null
    if (v === null || v === undefined) continue
    const peso = Number(m.ihs) > 0 ? Number(m.ihs) : 1
    suma += Number(v) * peso
    pesos += peso
  }
  return pesos > 0 ? suma / pesos : null
}

// ─── Filas de la tabla ───

function filaAreaUnica(area, materia) {
  let html = '<tr class="fila-unica">'
  html += '<td class="col-area"><span class="nombre-area">' + esc(materia.nombre) + '</span></td>'
  html += '<td class="celda-nivel">' + esc(materia.nivel || '') + '</td>'
  html += '<td class="celda-num">' + esc(area.ihs !== undefined && area.ihs !== null ? area.ihs : materia.ihs) + '</td>'
  for (const p of [1, 2, 3, 4]) {
    html += celda(materia.notas[String(p)], materia.nivel)
    if (p < 4) html += celdaRecuperacion(materia, p)
  }
  html += celda(materia.notaFinal, materia.nivel, 'celda-final')
  html += '</tr>'
  return html
}

function filaArea(area) {
  let html = '<tr class="fila-area">'
  html += '<td class="col-area"><span class="nombre-area">' + esc(area.nombre) + '</span></td>'
  html += '<td class="celda-nivel">' + esc(area.nivel || '') + '</td>'
  html += '<td class="celda-num">' + esc(area.ihs !== undefined && area.ihs !== null ? area.ihs : '') + '</td>'
  for (const p of [1, 2, 3, 4]) {
    const prom = promedioAreaPeriodo(area, p)
    html += celda(prom, area.nivel)
    if (p < 4) html += celda(null, null) // R-I, R-II, R-III
  }
  html += celda(area.notaFinal, area.nivel, 'celda-final')
  html += '</tr>'
  return html
}

function filaMateria(materia) {
  let html = '<tr class="fila-materia">'
  html += '<td class="col-area"><span class="nombre-materia">' + esc(materia.nombre) + '</span></td>'
  html += '<td class="celda-nivel">' + esc(materia.nivel || '') + '</td>'
  html += '<td class="celda-num">' + esc(materia.ihs) + '</td>'
  for (const p of [1, 2, 3, 4]) {
    html += celda(materia.notas[String(p)], materia.nivel)
    if (p < 4) html += celdaRecuperacion(materia, p)
  }
  html += celda(materia.notaFinal, materia.nivel, 'celda-final')
  html += '</tr>'
  return html
}

function renderTabla(hoja, d) {
  const cuerpo = hoja.querySelector('.cuerpo-notas')
  if (!cuerpo) return
  let html = ''
  for (const area of d.areas || []) {
    if (!area.materias || area.materias.length === 0) continue
    if (area.materias.length === 1) {
      html += filaAreaUnica(area, area.materias[0])
    } else {
      html += filaArea(area)
      for (const m of area.materias) html += filaMateria(m)
    }
  }
  if (!html) {
    html = '<tr><td colspan="11" class="cargando">Este curso todavía no tiene áreas ni notas configuradas.</td></tr>'
  }
  cuerpo.innerHTML = html
}

// ─── Firmas ───

function pintarFirma(hoja, selector, dataUrl, alt) {
  const cont = hoja.querySelector(selector)
  if (!cont) return
  if (dataUrl) {
    const img = document.createElement('img')
    img.src = dataUrl
    img.alt = alt || 'Firma'
    cont.innerHTML = ''
    cont.appendChild(img)
  } else {
    cont.innerHTML = ''
  }
}

// ─── Rellena una hoja (individual o clonada) ───

function renderBoletinInto(hoja, d, textos) {
  if (!hoja || !d) return

  const membrete = (d.membrete !== undefined ? d.membrete : (textos && textos.membrete)) || MEMBRETE_DEFECTO
  const pie = (d.pie !== undefined ? d.pie : (textos && textos.pie)) || PIE_DEFECTO

  const set = (sel, txt) => {
    const el = hoja.querySelector(sel)
    if (el) el.textContent = txt
  }

  set('.membrete-resoluciones', membrete)
  set('.pie-texto', pie)
  set('.est-nombre', d.estudiante.nombre)
  set('.est-curso', d.estudiante.curso)
  set('.anio', d.anio)

  // Encabezado: “Período N - año” en P1-P3, “Nota Final - año” en P4.
  const periodoVisible = d.periodoVisible !== undefined && d.periodoVisible !== null
    ? d.periodoVisible
    : d.periodo
  const tituloNota = Number(periodoVisible) === 4 ? 'Nota Final' : 'Período ' + periodoVisible
  const tituloEl = hoja.querySelector('.titulo-nota')
  if (tituloEl) tituloEl.textContent = tituloNota

  const promedio = d.promedioGeneral !== undefined && d.promedioGeneral !== null
    ? d.promedioGeneral
    : d.promedio
  set('.est-promedio', promedio === null || promedio === undefined ? '—' : Number(promedio).toFixed(2))
  set('.est-puesto', d.puesto === null || d.puesto === undefined ? '—' : String(d.puesto) + ' de ' + String(d.totalCurso || 0))
  const areasBajo = d.areasBajo !== undefined
    ? d.areasBajo
    : (d.areas || []).filter(a => a.nivel === 'BAJO').length
  const asignaturasBajo = d.asignaturasBajo !== undefined
    ? d.asignaturasBajo
    : (d.areas || []).flatMap(a => a.materias || []).filter(m => m.nivel === 'BAJO').length
  set('.areas-bajo', areasBajo)
  set('.asignaturas-bajo', asignaturasBajo)

  const promocion = hoja.querySelector('.promocion')
  if (promocion) {
    if (d.textoPromocion) {
      promocion.textContent = d.textoPromocion
      promocion.hidden = false
    } else {
      promocion.textContent = ''
      promocion.hidden = true
    }
  }

  renderTabla(hoja, d)

  // Firmas: nombre en MAYÚSCULAS + imagen si existe
  const f = d.firmas || (textos && textos.firmas) || {}
  set('.firma:nth-child(1) .firma-nombre', f.rectorNombre ? String(f.rectorNombre).toUpperCase() : '')
  set('.firma:nth-child(2) .firma-nombre', f.secretariaNombre ? String(f.secretariaNombre).toUpperCase() : '')
  set('.firma:nth-child(3) .firma-nombre', f.directorNombre ? String(f.directorNombre).toUpperCase() : '')
  pintarFirma(hoja, '.firma:nth-child(1) .firma-espacio', f.firmaRector, 'Firma del rector')
  pintarFirma(hoja, '.firma:nth-child(2) .firma-espacio', f.firmaSecretaria, 'Firma de la secretaria académica')
  pintarFirma(hoja, '.firma:nth-child(3) .firma-espacio', f.firmaDirector, 'Firma del director de grupo')

  // Observaciones
  const texto = d.observaciones || ''
  const area = hoja.querySelector('.obs-texto')
  const impresion = hoja.querySelector('.obs-print')
  if (area) area.value = texto
  if (impresion) impresion.textContent = texto
  if (area && impresion) {
    area.addEventListener('input', () => { impresion.textContent = area.value })
  }
}

function renderBoletin(d) {
  boletinActual = d
  const hoja = document.getElementById('hoja')
  if (!hoja) return

  renderBoletinInto(hoja, d, null)
  document.title = 'Boletín — ' + d.estudiante.nombre

  puedeEditarObservaciones = !!d.puedeEditarObservaciones
  const area = hoja.querySelector('.obs-texto')
  if (area) area.readOnly = !puedeEditarObservaciones
  const btnObs = document.getElementById('btn-guardar-obs')
  if (btnObs) btnObs.style.display = puedeEditarObservaciones ? '' : 'none'

  document.getElementById('estado').textContent =
    'Boletín de ' + d.estudiante.nombre + ' · Grupo ' + d.estudiante.curso + ' · Año ' + d.anio
}

// ─── Modo masivo ───

async function cargarMasivo(sesion) {
  const cont = document.getElementById('hojas')
  const plantilla = document.getElementById('hoja')
  if (!cont || !plantilla) return

  cont.classList.add('masiva')
  plantilla.style.display = 'none'
  cont.innerHTML = ''

  const cabeceras = { 'Authorization': 'Bearer ' + sesion.token }
  const anio = anioParam || String(new Date().getFullYear())
  const periodo = periodoParam || '1'
  const curso = cursoMasivo

  document.getElementById('estado').textContent = 'Generando boletines del curso ' + curso + '…'
  document.getElementById('btn-guardar-obs').style.display = 'none'

  let offset = 0
  let total = 0
  let textos = null
  let primer = true

  try {
    while (offset !== null) {
      const url = '/api/admin/boletines/curso?curso=' + encodeURIComponent(curso) +
        '&periodo=' + encodeURIComponent(periodo) +
        '&offset=' + offset +
        '&anio=' + encodeURIComponent(anio)
      const res = await fetch(url, { headers: cabeceras })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'No se pudieron cargar los boletines')
      }
      const data = await res.json()
      total = data.total
      if (primer) {
        textos = {
          membrete: data.membrete,
          pie: data.pie,
          firmas: data.firmas,
        }
        primer = false
      }
      for (const bol of data.boletines) {
        const hoja = plantilla.cloneNode(true)
        hoja.removeAttribute('id')
        hoja.style.display = ''
        hoja.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'))
        renderBoletinInto(hoja, bol, textos)
        cont.appendChild(hoja)
      }
      offset = data.siguienteOffset
      document.getElementById('estado').textContent = 'Boletines generados: ' + cont.children.length + ' de ' + total
    }
    document.getElementById('estado').textContent = total + ' boletines listos · Curso ' + curso
    document.title = 'Boletines — Curso ' + curso
  } catch (e) {
    document.getElementById('estado').textContent = e.message || 'Error al generar los boletines'
  }
}

// ─── Errores ───

function mostrarError(mensaje, detalle) {
  document.getElementById('estado').textContent = mensaje
  const hoja = document.getElementById('hoja')
  if (hoja) {
    const cuerpo = hoja.querySelector('.cuerpo-notas')
    if (cuerpo) {
      cuerpo.innerHTML =
        '<tr><td colspan="11" class="cargando">' + esc(mensaje) + (detalle ? '<br><small>' + esc(detalle) + '</small>' : '') + '</td></tr>'
    }
  }
  const btn = document.getElementById('btn-imprimir')
  if (btn) btn.style.display = 'none'
}

// ─── Carga ───

async function cargar() {
  const sesion = leerSesion()
  if (!sesion || !sesion.token) {
    mostrarError('No hay sesión activa. Abre el portal e inicia sesión para ver el boletín.')
    return
  }

  if (esMasivo) {
    if (!cursoMasivo) {
      mostrarError('Falta el curso para la impresión masiva.')
      return
    }
    await cargarMasivo(sesion)
    return
  }

  // Sin identificador explícito = el boletín del propio estudiante.
  // Los estudiantes usan /api/notas/mi-boletin (valida publicación);
  // admin y director usan /api/boletin/:id.
  const esEstudiante = sesion.usuario && sesion.usuario.rol === 'ESTUDIANTE'
  if (!identificador && esEstudiante) {
    // Sin período explícito: usar el ÚLTIMO publicado para su curso
    let periodo = periodoParam
    if (!periodo) {
      const anioConsulta = anioParam || String(new Date().getFullYear())
      const resPub = await fetch('/api/notas/boletines-publicados?anio=' + encodeURIComponent(anioConsulta), {
        headers: { 'Authorization': 'Bearer ' + sesion.token }
      })
      if (!resPub.ok) {
        mostrarError('Aún no hay boletines publicados para tu curso.')
        return
      }
      const dataPub = await resPub.json()
      const publicados = dataPub.periodos || []
      if (!publicados.length) {
        mostrarError('Aún no hay boletines publicados para tu curso.')
        return
      }
      periodo = String(publicados[publicados.length - 1])
    }

    const qs = new URLSearchParams()
    qs.set('periodo', periodo)
    if (anioParam) qs.set('anio', anioParam)
    const url = '/api/notas/mi-boletin?' + qs.toString()
    try {
      const res = await fetch(url, { headers: { 'Authorization': 'Bearer ' + sesion.token } })
      let data = null
      try { data = await res.json() } catch (e) { data = null }
      if (res.status === 401) {
        mostrarError('Sesión expirada. Vuelve a iniciar sesión en el portal.')
        return
      }
      if (!res.ok) {
        mostrarError((data && data.error) || 'No se pudo cargar el boletín.')
        return
      }
      renderBoletin(data)
    } catch (e) {
      mostrarError('Error de conexión. Revisa la red e intenta de nuevo.')
    }
    return
  }

  if (!identificador && sesion.usuario) {
    identificador = sesion.usuario.documento || ''
  }
  if (!identificador) {
    mostrarError('Falta el estudiante. Abre el boletín desde el portal.')
    return
  }

  const qs = new URLSearchParams()
  if (anioParam) qs.set('anio', anioParam)
  if (periodoParam) qs.set('periodo', periodoParam)
  const url = '/api/boletin/' + encodeURIComponent(identificador) + (qs.toString() ? '?' + qs.toString() : '')

  try {
    const res = await fetch(url, { headers: { 'Authorization': 'Bearer ' + sesion.token } })
    let data = null
    try { data = await res.json() } catch (e) { data = null }
    if (res.status === 401) {
      mostrarError('Sesión expirada. Vuelve a iniciar sesión en el portal.')
      return
    }
    if (!res.ok) {
      mostrarError((data && data.error) || 'No se pudo cargar el boletín.')
      return
    }
    renderBoletin(data)
  } catch (e) {
    mostrarError('Error de conexión. Revisa la red e intenta de nuevo.')
  }
}

async function guardarObservaciones() {
  if (!boletinActual || !puedeEditarObservaciones) return
  const sesion = leerSesion()
  if (!sesion || !sesion.token) return
  const texto = document.querySelector('#hoja .obs-texto').value
  const btn = document.getElementById('btn-guardar-obs')
  btn.disabled = true
  try {
    const res = await fetch('/api/boletin/' + encodeURIComponent(boletinActual.estudiante.id) + '/observaciones', {
      method: 'PUT',
      headers: {
        'Authorization': 'Bearer ' + sesion.token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ observaciones: texto, anio: boletinActual.anio }),
    })
    const data = await res.json().catch(() => null)
    if (res.ok) {
      boletinActual.observaciones = data && data.observaciones ? data.observaciones : null
      const impresion = document.querySelector('#hoja .obs-print')
      if (impresion) impresion.textContent = texto
      document.getElementById('estado').textContent = 'Observaciones guardadas.'
    } else {
      document.getElementById('estado').textContent = (data && data.error) || 'No se pudieron guardar las observaciones.'
    }
  } catch (e) {
    document.getElementById('estado').textContent = 'Error de conexión al guardar las observaciones.'
  } finally {
    btn.disabled = false
  }
}

// Antes de imprimir: si la hoja no cabe en UNA carta, se baja la fuente
// (clase .compacta) para intentar que las firmas no salten de página.
function ajustarParaImpresion() {
  const hoja = document.getElementById('hoja')
  if (!hoja) return
  const minHeightOriginal = hoja.style.minHeight
  hoja.style.minHeight = '0'
  const alto = hoja.getBoundingClientRect().height
  hoja.style.minHeight = minHeightOriginal
  hoja.classList.toggle('compacta', alto > 960)
}

window.addEventListener('beforeprint', ajustarParaImpresion)
window.addEventListener('afterprint', () => {
  const hoja = document.getElementById('hoja')
  if (hoja) hoja.classList.remove('compacta')
})

cargar()
