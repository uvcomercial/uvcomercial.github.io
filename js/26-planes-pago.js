/* ════════════════════════════════════════════════════════════════════════
   PLANES DE PAGO — clientes nuevos en el CRM de Cartera
   ─────────────────────────────────────────────────────────────────────
   El CRM de Cartera se arma con el Excel de cuotas VENCIDAS de Orange, así
   que un cliente recién reservado no aparece. Esta pestaña lo incluye:
   · Toma el plan de pagos de la Materia Reservada (es el mismo que se carga
     en Orange) y los clientes que Cartera agrega a mano.
   · Compara lo que el cliente debía pagar a hoy con lo que Orange registra
     como cobrado (GetCartera + señas de GetReservas) para su terreno.
   · Tolerancia: una cuota recién cuenta como atrasada 3 días después de su
     fecha (PP_GRACIA).
   Firebase: cobcrm_planes/{id}
     id "d_<docKey>"  → ajustes de un plan que viene de la Materia Reservada
                         { oculto, motivo, responsable, nota }
     id "m_<pushKey>" → cliente agregado a mano por Cartera
                         { origen:'manual', cliente, terreno, celular, fechaReserva,
                           cuotas:[{concepto,fecha,monto}], cuotasAccion:[…], responsable }
   ════════════════════════════════════════════════════════════════════════ */
const PP_GRACIA = 3;
const PP = { store: {}, f: 'atrasado', q: '', escuchando: false, aviso: false, edit: null };
const PP_EST = {
  atrasado:   { l: 'Atrasado',        c: '#B42318', bg: '#FEE4E2' },
  gracia:     { l: 'Venció (en gracia)', c: '#B54708', bg: '#FEF0C7' },
  'al-dia':   { l: 'Al día',          c: '#067647', bg: '#DCFAE6' },
  adelantado: { l: 'Pagó adelantado', c: '#175CD3', bg: '#D1E9FF' },
  terminado:  { l: 'Plan pagado',     c: '#344054', bg: '#EAECF0' },
  'sin-datos':{ l: 'Esperando Orange', c: '#475467', bg: '#F2F4F7' },
};

const _ppArr = n => { try { const v = eval(n); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
const _ppNum = v => { const n = parseFloat(String(v ?? '').replace(/[^\d.,-]/g, '').replace(/,(?=\d{3}\b)/g, '').replace(',', '.')); return isFinite(n) ? n : 0; };
const _ppIso = s => { const t = String(s || '').trim(); if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10); const m = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/.exec(t); return m ? `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };
const _ppCuotas = l => (Array.isArray(l) ? l : Object.values(l || {})).map(c => ({ concepto: String(c.concepto || c.detalle || 'Cuota'), fecha: _ppIso(c.fecha), monto: _ppNum(c.monto) })).filter(c => c.fecha && c.monto > 0).sort((a, b) => a.fecha.localeCompare(b.fecha));
const _ppTelWa = t => { let s = String(t || '').replace(/\D/g, ''); if (s.length === 8) s = '591' + s; return s; };

function ppEscuchar() {
  if (PP.escuchando || !window._fbCob) return;
  PP.escuchando = true;
  window._fbCob.listen('cobcrm_planes', m => { PP.store = m || {}; ppRefrescar(); });
}

/* ── ¿La venta se cayó? (Ventas Concretadas marcada como caída, o el registro ya no está en reserva) ── */
function _ppCaida(doc) {
  const tn = _cobTerrNorm(doc.terreno);
  const vc = _ppArr('ventasConcretadasData').find(v => /ca[ií]d|anulad/i.test(v.estadoVenta || '') && ((doc.registroKey && v.registroKey === doc.registroKey) || (tn && _cobTerrNorm(v.terreno) === tn && _cobKey(v.cliente) === _cobKey(doc.cliente))));
  if (vc) return 'Venta caída';
  const r = _ppArr('todosRegs').find(x => x._key === doc.registroKey);
  if (r && r.conclusion === 'Descartado') return 'Reserva descartada';
  return '';
}

/* ── Todos los planes (Materia Reservada + agregados a mano) ── */
function ppPlanes() {
  const out = [], st = PP.store || {};
  _ppArr('documentosReservaData').forEach(d => {
    const cT = _ppCuotas(d.cuotas), cA = (d.conAccion === 'SI') ? _ppCuotas(d.cuotasAccion) : [];
    if (!cT.length && !cA.length) return;
    const id = 'd_' + d._key, aj = st[id] || {};
    out.push({ id, origen: 'materia', docKey: d._key, cliente: d.cliente || '—', key: _cobKey(d.cliente), terreno: d.terreno || '', celular: d.celular || '', correo: d.correo || '',
      fechaReserva: _ppIso(d.fecha) || (d.ts ? new Date(d.ts).toISOString().slice(0, 10) : ''), nro: d.nroReserva || '', asesor: d.guardadoPorNombre || '',
      cT, cA, responsable: aj.responsable || '', oculto: !!aj.oculto, motivo: aj.motivo || '', nota: aj.nota || '', caida: _ppCaida(d) });
  });
  Object.entries(st).forEach(([id, m]) => {
    if (!id.startsWith('m_') || m.origen !== 'manual') return;
    out.push({ id, origen: 'manual', cliente: m.cliente || '—', key: _cobKey(m.cliente), terreno: m.terreno || '', celular: m.celular || '', correo: m.correo || '',
      fechaReserva: _ppIso(m.fechaReserva), nro: '', asesor: '', cT: _ppCuotas(m.cuotas), cA: _ppCuotas(m.cuotasAccion), responsable: m.responsable || '',
      oculto: !!m.oculto, motivo: m.motivo || '', nota: m.nota || '', caida: '', creadoPor: m.creadoPor || '' });
  });
  return out.map(ppEvaluar);
}

/* Cobros de Orange indexados por terreno y por nombre (se rearma solo cuando cambia la carga) */
let _ppIdx = { ref: null, len: -1 };
function _ppIndice() {
  const raw = _ppArr('orangeCarteraDetalleRaw');
  if (_ppIdx.ref === raw && _ppIdx.len === raw.length) return _ppIdx;
  const porTerr = {}, porNom = {};
  raw.forEach(r => { (porTerr[_cobTerrNorm(r.terreno)] ||= []).push(r); (porNom[_cobKey(r.cliente)] ||= []).push(r); });
  return (_ppIdx = { ref: raw, len: raw.length, porTerr, porNom });
}
function _ppPagosDe(p) {
  const idx = _ppIndice(); if (!idx.len) return null;
  const tn = _cobTerrNorm(p.terreno);
  let filas = (tn && idx.porTerr[tn]) || [];
  if (!filas.length) filas = idx.porNom[p.key] || [];
  // desde 30 días antes de la reserva (la seña a veces se paga antes de armar la materia)
  const desde = p.fechaReserva ? _cobUTC(p.fechaReserva) - 30 * 864e5 : 0;
  filas = filas.filter(r => (r.fechaOrden || 0) >= desde);
  const T = filas.filter(r => r.tipoPago === 'Terreno' || r.tipoPago === 'Seña').sort((a, b) => a.fechaOrden - b.fechaOrden);
  const A = filas.filter(r => r.tipoPago === 'Acción').sort((a, b) => a.fechaOrden - b.fechaOrden);
  return { T, A };
}

/* Reparte lo pagado sobre las cuotas en orden (la más vieja primero) */
function _ppRepartir(cuotas, pagado, hoy, limite, tipo) {
  let resto = pagado;
  return cuotas.map((c, i) => {
    const cub = Math.max(0, Math.min(c.monto, resto)); resto -= cub;
    let e;
    if (cub >= c.monto - 0.5) e = 'pagada';
    else if (c.fecha > hoy) e = cub > 0 ? 'parcial' : 'por-vencer';
    else if (c.fecha > limite) e = 'gracia';
    else e = 'vencida';
    return { ...c, n: i + 1, tipo, cubierto: cub, falta: Math.max(0, c.monto - cub), e };
  });
}

function ppEvaluar(p) {
  const hoy = _cobHoy(), limite = _cobSumarDias(hoy, -PP_GRACIA);
  const pagos = _ppPagosDe(p);
  const pagT = pagos ? pagos.T.reduce((s, r) => s + (r.monto || 0), 0) : 0, pagA = pagos ? pagos.A.reduce((s, r) => s + (r.monto || 0), 0) : 0;
  const qT = _ppRepartir(p.cT, pagT, hoy, limite, 'Terreno'), qA = _ppRepartir(p.cA, pagA, hoy, limite, 'Acción');
  const cuotas = [...qT, ...qA].sort((a, b) => a.fecha.localeCompare(b.fecha) || (a.tipo < b.tipo ? 1 : -1));
  const total = cuotas.reduce((s, c) => s + c.monto, 0), pagado = pagT + pagA;
  const debeVencido = cuotas.filter(c => c.fecha <= limite).reduce((s, c) => s + c.monto, 0);
  const debeHoy = cuotas.filter(c => c.fecha <= hoy).reduce((s, c) => s + c.monto, 0);
  const venc = cuotas.filter(c => c.e === 'vencida');
  const atraso = venc.reduce((s, c) => s + c.falta, 0);
  const prox = cuotas.find(c => c.e !== 'pagada' && c.fecha > limite) || null;
  const primeraVenc = venc[0] || null;
  let estado;
  if (!pagos) estado = 'sin-datos';
  else if (atraso > 0.5) estado = 'atrasado';
  else if (cuotas.length && cuotas.every(c => c.e === 'pagada')) estado = 'terminado';
  else if (cuotas.some(c => c.e === 'gracia')) estado = 'gracia';
  else if (pagado > debeHoy + 1) estado = 'adelantado';
  else estado = 'al-dia';
  const dProx = prox ? _cobDias(hoy, prox.fecha) : null;
  return { ...p, pagos, cuotas, total, pagado, pagT, pagA, debeVencido, debeHoy, atraso, venc, prox, dProx, primeraVenc,
    diasAtraso: primeraVenc ? _cobDias(primeraVenc.fecha, hoy) : 0, estado, pct: total ? Math.min(100, pagado / total * 100) : 0,
    activo: !p.oculto && !p.caida };
}

/* ── Conteos para el aviso del menú ── */
function ppConteo() {
  if (!PP.escuchando) return { atr: 0, prox: 0 };
  const L = ppPlanes().filter(p => p.activo);
  return { atr: L.filter(p => p.estado === 'atrasado').length, prox: L.filter(p => p.prox && p.dProx != null && p.dProx >= 0 && p.dProx <= 7 && p.estado !== 'atrasado').length, L };
}

/* ═══ VISTA "Planes de pago" ═══ */
function ppRender() {
  const box = document.getElementById('cob-planes'); if (!box) return;
  const todos = ppPlanes(), L = todos.filter(p => p.activo), ocultos = todos.filter(p => !p.activo);
  const cnt = k => L.filter(p => p.estado === k).length;
  const prox7 = L.filter(p => p.prox && p.dProx != null && p.dProx >= 0 && p.dProx <= 7 && p.estado !== 'atrasado');
  const sinOrange = !_ppIndice().len;
  const filtros = [
    ['atrasado', `Atrasados`, cnt('atrasado'), '#B42318'],
    ['prox', 'Vencen en 7 días', prox7.length, '#B54708'],
    ['gracia', 'En gracia (3 días)', cnt('gracia'), '#B54708'],
    ['al-dia', 'Al día', cnt('al-dia') + cnt('adelantado'), '#067647'],
    ['terminado', 'Plan pagado', cnt('terminado'), '#344054'],
    ['todos', 'Todos', L.length, '#1C1A17'],
    ['ocultos', 'Caídos / ocultos', ocultos.length, '#667085'],
  ];
  const q = _cobKey(PP.q || '');
  let F = PP.f === 'ocultos' ? ocultos : PP.f === 'todos' ? L : PP.f === 'prox' ? prox7 : PP.f === 'al-dia' ? L.filter(p => p.estado === 'al-dia' || p.estado === 'adelantado') : L.filter(p => p.estado === PP.f);
  if (q && q !== 'sin-nombre') F = F.filter(p => (_cobKey(p.cliente) + '-' + _cobTerrNorm(p.terreno) + '-' + p.terreno).includes(q));
  F.sort((a, b) => PP.f === 'prox' ? (a.dProx - b.dProx) : (b.atraso - a.atraso) || ((a.prox?.fecha || '9') .localeCompare(b.prox?.fecha || '9')));
  const totAtr = L.reduce((s, p) => s + p.atraso, 0);
  const chip = e => `<span class="pp-est" style="--c:${PP_EST[e].c};--bg:${PP_EST[e].bg}">${PP_EST[e].l}</span>`;
  box.innerHTML = `
    <div class="pp-intro">
      <div><b>Clientes nuevos con plan de pagos</b><span>Plan de la Materia Reservada + clientes agregados por Cartera. Se compara con lo que Orange registra como cobrado; una cuota cuenta como atrasada ${PP_GRACIA} días después de su fecha.</span></div>
      <div class="pp-intro-a">
        <input type="search" placeholder="Buscar cliente o terreno" value="${esc(PP.q)}" oninput="PP.q=this.value;clearTimeout(PP.t);PP.t=setTimeout(()=>{ppRender();const i=document.querySelector('#cob-planes input[type=search]');if(i){i.focus();i.setSelectionRange(i.value.length,i.value.length);}},250)">
        <button class="btn-primary btn-sm" onclick="ppEditar()">+ Agregar cliente</button>
      </div>
    </div>
    ${sinOrange ? `<div class="cob-aviso">Cargando los cobros de Orange para comparar… <button class="btn-secondary btn-sm" onclick="cargarDetalleCobrosCartera(true).then(()=>ppRender())">Cargar ahora</button></div>` : ''}
    <div class="pp-fil">${filtros.map(([k, l, n, c]) => `<button class="pp-f ${PP.f === k ? 'on' : ''}" style="--c:${c}" onclick="PP.f='${k}';ppRender()"><b>${n}</b>${l}</button>`).join('')}
      <span class="pp-tot">Atrasado en total: <b>${_cobUSD2(totAtr)}</b></span></div>
    <div class="cob-tabla-wrap"><table class="cob-t pp-t"><thead><tr>
      <th>Cliente</th><th>Reserva</th><th class="r">Plan</th><th class="r">Pagado</th><th>Avance</th><th>Estado</th><th>Próxima cuota</th><th class="r">Atrasado</th><th></th></tr></thead><tbody>
      ${F.length ? F.map(p => `<tr class="cob-row" onclick="ppAbrir('${p.id}')">
        <td class="wrap-ok cob-cli"><b>${esc(p.cliente)}</b><div class="cob-mini">${esc(p.terreno || 'sin terreno')}${p.origen === 'manual' ? ' · agregado por Cartera' : p.nro ? ' · Materia N° ' + esc(p.nro) : ''}${p.caida ? ' · <b style="color:#B42318">' + esc(p.caida) + '</b>' : ''}${p.oculto ? ' · oculto' + (p.motivo ? ': ' + esc(p.motivo) : '') : ''}</div></td>
        <td>${_cobFc(p.fechaReserva)}</td>
        <td class="r">${_cobUSD(p.total)}<div class="cob-mini">${p.cuotas.length} cuotas</div></td>
        <td class="r">${_cobUSD(p.pagado)}</td>
        <td><div class="pp-av"><i style="width:${p.pct.toFixed(1)}%"></i></div><div class="cob-mini">${Math.round(p.pct)}%</div></td>
        <td>${chip(p.estado)}${p.estado === 'atrasado' ? `<div class="cob-mini">${p.venc.length} cuota${p.venc.length > 1 ? 's' : ''} · ${p.diasAtraso} días</div>` : ''}</td>
        <td>${p.prox ? `<b>${_cobFc(p.prox.fecha)}</b> · ${_cobUSD(p.prox.falta)}<div class="cob-mini">${esc(p.prox.concepto)} · ${p.dProx < 0 ? 'venció hace ' + (-p.dProx) + ' d' : p.dProx === 0 ? 'HOY' : 'en ' + p.dProx + ' d'}</div>` : '<span class="cob-mini">—</span>'}</td>
        <td class="r">${p.atraso > 0.5 ? `<b style="color:#B42318">${_cobUSD2(p.atraso)}</b>` : '—'}</td>
        <td onclick="event.stopPropagation()"><button class="cob-ab" title="Mensaje para WhatsApp" onclick="ppMensaje('${p.id}')">💬</button></td>
      </tr>`).join('') : `<tr><td colspan="9"><div class="empty-state">${L.length ? 'Ningún cliente en este grupo.' : 'Todavía no hay planes de pago: se cargan solos desde la Materia Reservada, o agregá un cliente.'}</div></td></tr>`}
    </tbody></table></div>`;
}

function ppAbrir(id) {
  const p = ppPlanes().find(x => x.id === id); if (!p) return;
  PP.fichaId = id;
  // la ficha del CRM necesita nombre y teléfono para los mensajes
  const crm = (cobClientesCRM || {})[p.key];
  if (!crm || !crm.nombre) cobClientesCRM[p.key] = { ...(crm || {}), nombre: p.cliente, terrenos: p.terreno ? [p.terreno] : [], telefono: crm?.telefono || p.celular || '' };
  if ((!crm || !crm.nombre) && window._fbCob) window._fbCob.update('cobcrm_clientes/' + p.key, { nombre: p.cliente, terrenos: p.terreno ? [p.terreno] : [], ...(crm?.telefono || !p.celular ? {} : { telefono: p.celular }) }).catch(() => {});
  else if (crm && !crm.telefono && p.celular && window._fbCob) window._fbCob.update('cobcrm_clientes/' + p.key, { telefono: p.celular }).catch(() => {});
  cobAbrirFicha(p.key);
}

/* ── Sección "Plan de pagos" dentro de la ficha del cliente ── */
function ppSeccionFicha(key) {
  const planes = ppPlanes().filter(p => p.key === key);
  if (!planes.length) return '';
  const ce = { pagada: ['Pagada', '#067647'], parcial: ['Pago parcial', '#175CD3'], 'por-vencer': ['Por vencer', '#475467'], gracia: ['Venció · en gracia', '#B54708'], vencida: ['Vencida', '#B42318'] };
  return planes.map(p => `<div class="cob-fi-sec pp-fi">
    <div class="pp-fi-h"><b>🗓 Plan de pagos${p.terreno ? ' · ' + esc(p.terreno) : ''}</b><span class="pp-est" style="--c:${PP_EST[p.estado].c};--bg:${PP_EST[p.estado].bg}">${PP_EST[p.estado].l}</span></div>
    <div class="pp-fi-k">
      <div><span>Plan</span><b>${_cobUSD2(p.total)}</b></div><div><span>Pagado (Orange)</span><b>${_cobUSD2(p.pagado)}</b></div>
      <div><span>Debía pagar a hoy</span><b>${_cobUSD2(p.debeHoy)}</b></div><div><span>Atrasado</span><b style="color:${p.atraso > 0.5 ? '#B42318' : 'inherit'}">${_cobUSD2(p.atraso)}</b></div>
    </div>
    <div class="cob-mini">${p.origen === 'manual' ? 'Agregado por Cartera' + (p.creadoPor ? ' (' + esc(p.creadoPor) + ')' : '') : 'De la Materia Reservada' + (p.nro ? ' N° ' + esc(p.nro) : '') + (p.asesor ? ' · cargada por ' + esc(p.asesor) : '')} · reserva ${_cobF(p.fechaReserva)}${p.celular ? ' · cel. ' + esc(p.celular) : ''}${p.caida ? ' · <b style="color:#B42318">' + esc(p.caida) + '</b>' : ''}</div>
    ${p.estado === 'sin-datos' ? '<div class="cob-aviso">Todavía no cargaron los cobros de Orange: no se puede validar el plan.</div>' : ''}
    ${p.pagos && !p.pagos.T.length && !p.pagos.A.length ? `<div class="cob-aviso">Orange no registra ningún cobro para ${p.terreno ? 'el terreno ' + esc(p.terreno) : 'este cliente'}${p.fechaReserva ? ' desde la reserva' : ''}. Si ya pagó, revisá que el terreno esté bien escrito en la Materia Reservada.</div>` : ''}
    <div class="cob-tabla-wrap"><table class="cob-t pp-cu"><thead><tr><th>#</th><th>Concepto</th><th>Fecha</th><th class="r">Monto</th><th class="r">Cubierto</th><th>Estado</th></tr></thead><tbody>
      ${p.cuotas.map(c => `<tr><td class="cob-n">${c.n}</td><td>${esc(c.concepto)}${p.cA.length ? ` <span class="cob-mini">${c.tipo}</span>` : ''}</td><td>${_cobFc(c.fecha)}</td><td class="r">${_cobUSD2(c.monto)}</td><td class="r">${c.cubierto ? _cobUSD2(c.cubierto) : '—'}</td><td><span class="pp-ce" style="--c:${ce[c.e][1]}">${ce[c.e][0]}${c.e === 'vencida' || c.e === 'parcial' ? ' · falta ' + _cobUSD(c.falta) : ''}</span></td></tr>`).join('')}
    </tbody></table></div>
    ${p.pagos && (p.pagos.T.length || p.pagos.A.length) ? `<details class="pp-pg"><summary>Cobros que registra Orange (${p.pagos.T.length + p.pagos.A.length})</summary>${[...p.pagos.T, ...p.pagos.A].sort((a, b) => a.fechaOrden - b.fechaOrden).map(r => `<div><span>${esc(r.fecha)}</span><span>${esc(r.tipoPago)}</span><b>${_cobUSD2(r.monto)}</b></div>`).join('')}</details>` : ''}
    <div class="cob-fi-acts">
      <button class="btn-primary btn-sm" onclick="ppMensaje('${p.id}')">💬 Mensaje de cobranza</button>
      ${p.origen === 'manual' ? `<button class="btn-secondary btn-sm" onclick="ppEditar('${p.id}')">Editar plan</button>` : ''}
      ${p.oculto ? `<button class="btn-secondary btn-sm" onclick="ppOcultar('${p.id}',false)">Volver a mostrar</button>` : `<button class="btn-secondary btn-sm" onclick="ppOcultar('${p.id}',true)">Ocultar (ya no aplica)</button>`}
    </div>
  </div>`).join('');
}

/* ── Mensaje para WhatsApp según la situación del plan ── */
function ppTexto(p) {
  const h = new Date().getHours(), saludo = h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
  const nombre = typeof _rcTitulo === 'function' ? _rcTitulo(p.cliente) : p.cliente;
  const lote = p.terreno ? `su terreno ${p.terreno}` : 'su terreno';
  const usd = v => typeof _rcUsd === 'function' ? _rcUsd(v) : _cobUSD2(v);
  const pagoTxt = typeof RC_PAGO !== 'undefined' ? RC_PAGO : '';
  const enc = `${saludo}, ${nombre}. Le saluda el Departamento de Cobranzas de Urubó Village.`;
  const pago = `Puede pagar por transferencia o escaneando el QR que le enviamos a continuación${pagoTxt ? ' (' + pagoTxt + ')' : ''}. Por favor, envíenos una copia legible del comprobante para que podamos registrar su pago.`;
  if (p.estado === 'atrasado') {
    const n = p.venc.length;
    return `${enc}\n\nSegún su plan de pagos de ${lote}, ${n === 1 ? `la cuota "${p.venc[0].concepto}" del ${_cobF(p.venc[0].fecha)}` : `${n} cuotas desde el ${_cobF(p.primeraVenc.fecha)}`} ${n === 1 ? 'figura' : 'figuran'} pendiente${n === 1 ? '' : 's'}, por un total de ${usd(p.atraso)}.\n\nSi ya realizó el pago, por favor envíenos el comprobante para registrarlo. Si no, le pedimos regularizarlo a la brevedad.\n\n${pago}\n\nQuedamos atentos. ¡Muchas gracias!`;
  }
  if (p.prox) {
    const cuando = p.dProx === 0 ? 'vence hoy' : p.dProx === 1 ? 'vence mañana' : p.dProx < 0 ? `venció el ${_cobF(p.prox.fecha)}` : `vence el ${_cobF(p.prox.fecha)}`;
    return `${enc}\n\nLe recordamos que la cuota "${p.prox.concepto}" de ${lote}, por ${usd(p.prox.falta)}, ${cuando}.\n\n${pago}\n\nQuedamos atentos. ¡Muchas gracias!`;
  }
  return `${enc}\n\nLe escribimos respecto al plan de pagos de ${lote}. Según nuestros registros, ${p.estado === 'terminado' ? 'su plan está completamente pagado. ¡Muchas gracias por su puntualidad!' : 'su cuenta está al día. ¡Muchas gracias!'}\n\nQuedamos atentos.`;
}
function ppMensaje(id) {
  const p = ppPlanes().find(x => x.id === id); if (!p) return;
  const crm = (cobClientesCRM || {})[p.key] || {};
  const tel = _ppTelWa(crm.telefono || p.celular || crm.telefono2);
  PP.msgId = id;
  cobAbrirModal(`
    <h3>💬 Mensaje para ${esc(typeof _rcTitulo === 'function' ? _rcTitulo(p.cliente) : p.cliente)}</h3>
    <p class="cob-mini">${PP_EST[p.estado].l}${p.atraso > 0.5 ? ' · atrasado ' + _cobUSD2(p.atraso) : p.prox ? ' · próxima cuota ' + _cobF(p.prox.fecha) + ' ' + _cobUSD2(p.prox.falta) : ''}${tel ? ' · WhatsApp +' + tel : ' · <b>sin celular</b>'}</p>
    <label>Mensaje (podés editarlo antes de enviarlo)<textarea id="pp-msg" rows="11" style="width:100%;font-family:inherit;font-size:13px;line-height:1.45">${esc(ppTexto(p))}</textarea></label>
    ${typeof RC_QR !== 'undefined' ? `<div class="rc-qr"><img src="${RC_QR}" alt="QR de pago BNB en bolivianos"><div><b>QR de pago</b><span>Envialo después del mensaje.</span>
      <button type="button" class="btn-secondary btn-sm" onclick="rcCopiarQR()">Copiar QR</button>
      <a class="btn-secondary btn-sm" href="${RC_QR}" download="QR-pago-Urubo-Village.jpg">Descargar QR</a></div></div>` : ''}
    <div class="cob-modal-acts">
      <button class="btn-secondary btn-sm" onclick="cobCerrarModal()">Cerrar</button>
      <button class="btn-secondary btn-sm" onclick="ppCopiar()">Copiar mensaje</button>
      ${tel ? `<button class="btn-primary btn-sm" onclick="ppWhatsApp('${tel}')">Abrir WhatsApp</button>` : `<button class="btn-primary btn-sm" onclick="cobCerrarModal();ppAbrir('${id}')">Cargar celular en la ficha</button>`}
    </div>`);
}
async function _ppRegistrar(canal) {
  const p = ppPlanes().find(x => x.id === PP.msgId); if (!p || !window._fbCob) return;
  const ts = Date.now(), fecha = _cobHoy(), autor = _cobUsuario();
  const nota = p.estado === 'atrasado' ? `Aviso de cuota(s) atrasada(s) por ${_cobUSD2(p.atraso)}` : p.prox ? `Recordatorio de cuota del ${_cobF(p.prox.fecha)} por ${_cobUSD2(p.prox.falta)}` : 'Mensaje de plan de pagos';
  try {
    await window._fbCob.push('cobcrm_gestiones/' + p.key, { ts, fecha, canal: 'WhatsApp', resultado: 'Dejó mensaje', nota: nota + (canal === 'copiado' ? ' (copiado)' : ''), autor, deuda: p.atraso, corte: '', plan: p.id });
    const ant = (cobClientesCRM || {})[p.key] || {};
    await window._fbCob.update('cobcrm_clientes/' + p.key, { nombre: p.cliente, ultimaGestion: { ts, fecha, canal: 'WhatsApp', resultado: 'Dejó mensaje', autor, nota: nota.slice(0, 140) }, gestionesN: (ant.gestionesN || 0) + 1, ...(ant.responsable ? {} : { responsable: autor }) });
  } catch (e) {}
}
async function ppCopiar() {
  const t = document.getElementById('pp-msg')?.value || '';
  try { await navigator.clipboard.writeText(t); toastOk('Mensaje copiado. Pegalo en WhatsApp.'); _ppRegistrar('copiado'); }
  catch (e) { document.getElementById('pp-msg')?.select(); toastErr('No se pudo copiar automáticamente: seleccioná el texto y copialo.'); }
}
function ppWhatsApp(tel) {
  const t = document.getElementById('pp-msg')?.value || '';
  window.open('https://wa.me/' + tel + '?text=' + encodeURIComponent(t), '_blank', 'noopener');
  _ppRegistrar('whatsapp');
}

/* ── Ocultar un plan que ya no aplica (venta caída, devolución, etc.) ── */
async function ppOcultar(id, si) {
  let motivo = '';
  if (si) { motivo = prompt('¿Por qué se oculta este plan? (ej.: venta caída, cambio de terreno)') ; if (motivo === null) return; }
  try { await window._fbCob.update('cobcrm_planes/' + id, { oculto: !!si, motivo: motivo || '', ocultoPor: _cobUsuario(), ocultoTs: Date.now() }); toastOk(si ? 'Plan oculto.' : 'Plan visible otra vez.'); }
  catch (e) { toastErr('No se pudo guardar.'); }
}

/* ── Agregar / editar un cliente a mano ── */
function ppEditar(id) {
  const m = id ? (PP.store[id] || {}) : {};
  PP.edit = { id: id || null, cuotas: _ppCuotas(m.cuotas).map(c => ({ ...c })), cuotasAccion: _ppCuotas(m.cuotasAccion).map(c => ({ ...c })) };
  if (!PP.edit.cuotas.length) PP.edit.cuotas = [{ concepto: 'Reserva', fecha: _cobHoy(), monto: 0 }];
  const resp = typeof _cobResponsables === 'function' ? _cobResponsables() : [];
  cobAbrirModal(`
    <h3>${id ? 'Editar plan de pagos' : 'Agregar cliente con plan de pagos'}</h3>
    <p class="cob-mini">Para clientes que no están en la Materia Reservada. Cargá el mismo plan que tiene en Orange.</p>
    <div class="pp-form">
      <label>Cliente<input id="pp-e-cli" value="${esc(m.cliente || '')}" placeholder="Nombre completo"></label>
      <label>Terreno<input id="pp-e-ter" value="${esc(m.terreno || '')}" placeholder="Ej.: 1-5-325"></label>
      <label>Celular<input id="pp-e-cel" value="${esc(m.celular || '')}" inputmode="tel"></label>
      <label>Fecha de reserva<input id="pp-e-fr" type="date" value="${esc(_ppIso(m.fechaReserva) || _cobHoy())}"></label>
      <label>Responsable<select id="pp-e-resp"><option value="">—</option>${resp.map(r => `<option ${r === m.responsable ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select></label>
    </div>
    <div class="pp-gen"><b>Armar cuotas mensuales:</b> <input id="pp-g-n" type="number" min="1" max="120" value="12" style="width:64px"> cuotas de <input id="pp-g-m" type="number" min="0" step="0.01" placeholder="monto" style="width:100px"> desde <input id="pp-g-f" type="date" value="${_cobSumarDias(_cobHoy(), 30)}"> <button class="btn-secondary btn-sm" onclick="ppGenerar()">Agregar</button></div>
    <div id="pp-e-lineas"></div>
    <div class="cob-modal-acts">
      <button class="btn-secondary btn-sm" onclick="cobCerrarModal()">Cancelar</button>
      <button class="btn-primary btn-sm" onclick="ppGuardar()">Guardar</button>
    </div>`);
  document.getElementById('cob-modal-box')?.classList.add('pp-ancho');
  ppLineas();
}
function ppLineas() {
  const box = document.getElementById('pp-e-lineas'); if (!box || !PP.edit) return;
  const L = PP.edit.cuotas, tot = L.reduce((s, c) => s + _ppNum(c.monto), 0);
  box.innerHTML = `<div class="cob-tabla-wrap"><table class="cob-t pp-lin" style="min-width:460px"><thead><tr><th>#</th><th>Concepto</th><th>Fecha</th><th class="r">Monto US$</th><th></th></tr></thead><tbody>
    ${L.map((c, i) => `<tr><td class="cob-n">${i + 1}</td><td><input value="${esc(c.concepto)}" oninput="PP.edit.cuotas[${i}].concepto=this.value"></td><td><input type="date" value="${esc(c.fecha)}" onchange="PP.edit.cuotas[${i}].fecha=this.value"></td><td class="r"><input type="number" step="0.01" min="0" value="${c.monto || ''}" oninput="PP.edit.cuotas[${i}].monto=this.value;ppTotLin()" style="text-align:right"></td><td><button class="cob-ab d" title="Quitar" onclick="PP.edit.cuotas.splice(${i},1);ppLineas()">✖</button></td></tr>`).join('')}
    </tbody></table></div>
    <div class="pp-lin-pie"><button class="btn-secondary btn-sm" onclick="PP.edit.cuotas.push({concepto:'Cuota '+PP.edit.cuotas.length,fecha:'',monto:0});ppLineas()">+ Cuota</button><span id="pp-lin-tot">Total del plan: <b>${_cobUSD2(tot)}</b></span></div>`;
}
function ppTotLin() { const t = document.getElementById('pp-lin-tot'); if (t) t.innerHTML = 'Total del plan: <b>' + _cobUSD2(PP.edit.cuotas.reduce((s, c) => s + _ppNum(c.monto), 0)) + '</b>'; }
function ppGenerar() {
  const n = Math.min(120, parseInt(document.getElementById('pp-g-n').value) || 0), m = _ppNum(document.getElementById('pp-g-m').value), f = document.getElementById('pp-g-f').value;
  if (!n || !m || !f) { toastErr('Indicá cantidad de cuotas, monto y la fecha de la primera.'); return; }
  const base = PP.edit.cuotas.filter(c => _ppNum(c.monto) > 0).length;
  for (let i = 0; i < n; i++) PP.edit.cuotas.push({ concepto: 'Cuota ' + (base + i), fecha: typeof _sumarMesesIso === 'function' ? _sumarMesesIso(f, i) : _cobSumarDias(f, i * 30), monto: m });
  PP.edit.cuotas = PP.edit.cuotas.filter(c => _ppNum(c.monto) > 0 || c === PP.edit.cuotas[0]);
  ppLineas();
}
async function ppGuardar() {
  const v = id => (document.getElementById(id)?.value || '').trim();
  const cliente = v('pp-e-cli'), cuotas = _ppCuotas(PP.edit.cuotas);
  if (!cliente) { toastErr('Falta el nombre del cliente.'); return; }
  if (!cuotas.length) { toastErr('Cargá al menos una cuota con fecha y monto.'); return; }
  if (PP.edit.cuotas.some(c => _ppNum(c.monto) > 0 && !c.fecha)) { toastErr('Hay cuotas sin fecha.'); return; }
  const data = { origen: 'manual', cliente, terreno: v('pp-e-ter'), celular: v('pp-e-cel'), fechaReserva: v('pp-e-fr'), responsable: v('pp-e-resp'), cuotas, cuotasAccion: _ppCuotas(PP.edit.cuotasAccion) };
  // ¿ya existe en la Materia Reservada? (evita cargar dos veces el mismo cliente)
  if (!PP.edit.id) {
    const tn = _cobTerrNorm(data.terreno), dup = ppPlanes().find(p => (tn && _cobTerrNorm(p.terreno) === tn) || p.key === _cobKey(cliente));
    if (dup && !confirm(`${dup.cliente}${dup.terreno ? ' (' + dup.terreno + ')' : ''} ya tiene un plan ${dup.origen === 'materia' ? 'en la Materia Reservada' : 'cargado'}.\n\n¿Agregar igual?`)) return;
  }
  try {
    if (PP.edit.id) await window._fbCob.update('cobcrm_planes/' + PP.edit.id, { ...data, modificadoPor: _cobUsuario(), modificadoTs: Date.now() });
    else {
      const id = 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      await window._fbCob.set('cobcrm_planes/' + id, { ...data, creadoPor: _cobUsuario(), ts: Date.now() });
    }
    const k = _cobKey(cliente), ant = (cobClientesCRM || {})[k] || {};
    await window._fbCob.update('cobcrm_clientes/' + k, { nombre: cliente, terrenos: data.terreno ? [data.terreno] : (ant.terrenos || []), ...(ant.telefono || !data.celular ? {} : { telefono: data.celular }), ...(data.responsable ? { responsable: data.responsable } : {}) });
    cobCerrarModal(); toastOk(PP.edit.id ? 'Plan actualizado.' : cliente + ' agregado a Planes de pago.'); PP.f = 'todos'; PP.edit = null;
  } catch (e) { console.error(e); toastErr('No se pudo guardar.'); }
}

/* ── Refresco, aviso en el menú y enganche con el CRM de Cartera ── */
function ppRefrescar() {
  try { _cobBadge(); } catch (e) {}
  if (typeof cobVista !== 'undefined' && cobVista === 'planes' && document.getElementById('cob-acc')?.classList.contains('open')) ppRender();
  if (typeof cobFichaKey !== 'undefined' && cobFichaKey) try { _ppFichaInsertar(); } catch (e) {}
  if (!PP.aviso && PP.escuchando && _ppIndice().len && _ppArr('documentosReservaData').length) {
    PP.aviso = true;
    const { atr, prox } = ppConteo();
    if (atr + prox) setTimeout(() => showToast(`🗓 Planes de pago: ${atr} cliente(s) nuevo(s) atrasado(s)${prox ? ' y ' + prox + ' con cuota en los próximos 7 días' : ''}. Revisá Cartera → Seguimiento de Cobranza → Planes de pago.`, 'info', 8000), 2500);
  }
}
function _ppFichaInsertar() {
  const body = document.getElementById('cob-fi-body'); if (!body || !cobFichaKey) return;
  body.querySelectorAll('.pp-fi').forEach(x => x.remove());
  const html = ppSeccionFicha(cobFichaKey); if (!html) return;
  const a = typeof _cobClienteFicha === 'function' ? _cobClienteFicha(cobFichaKey) : null, sub = document.getElementById('cob-fi-sub');
  if (a && a.fueraDeCorte && sub) { const pl = ppPlanes().filter(p => p.key === cobFichaKey); sub.innerHTML = `<span class="cob-chip i">Cliente nuevo con plan de pagos · ${pl.map(p => esc(p.terreno || 'sin terreno')).join(' · ')}</span>`; }
  body.insertAdjacentHTML('afterbegin', html);
}
(function () {
  const ini = window.iniciarCobCRM;
  if (typeof ini === 'function') window.iniciarCobCRM = function (...a) { const out = ini.apply(this, a); ppEscuchar(); return out; };
  const ver = window.cobVer;
  if (typeof ver === 'function') window.cobVer = function (v, ...a) {
    const out = ver.call(this, v, ...a);
    const el = document.getElementById('cob-v-planes'); if (el) el.style.display = v === 'planes' ? '' : 'none';
    if (v === 'planes') { if (!_ppIndice().len && typeof cargarDetalleCobrosCartera === 'function') cargarDetalleCobrosCartera(true).then(() => ppRender()).catch(() => {}); ppRender(); }
    return out;
  };
  const fi = window.cobRenderFicha;
  if (typeof fi === 'function') window.cobRenderFicha = function (primera, ...a) {
    const body = document.getElementById('cob-fi-body');
    const tipeando = !primera && body && body.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    const out = fi.call(this, primera, ...a);
    if (!tipeando) try { _ppFichaInsertar(); } catch (e) {}
    return out;
  };
  const bd = window._cobBadge;
  if (typeof bd === 'function') window._cobBadge = function (...a) {
    const out = bd.apply(this, a);
    const { atr } = ppConteo();
    const t = document.getElementById('cob-tab-n-planes'); if (t) { t.textContent = atr || ''; t.style.display = atr ? 'inline-block' : 'none'; }
    const b = document.getElementById('badge-cobcrm');
    if (b && atr) { const n = (parseInt(b.textContent) || 0) * (b.style.display === 'none' ? 0 : 1) + atr; b.textContent = n; b.style.display = 'inline-flex'; b.title = (b.title ? b.title + ' · ' : '') + atr + ' planes de pago atrasados'; }
    return out;
  };
  // cuando llegan los cobros de Orange o cambian las materias, se recalcula
  const cd = window.cargarDetalleCobrosCartera;
  if (typeof cd === 'function') window.cargarDetalleCobrosCartera = function (...a) { const r = cd.apply(this, a); Promise.resolve(r).then(() => ppRefrescar()).catch(() => {}); return r; };
  const rd = window.renderDocumentosGuardados;
  if (typeof rd === 'function') { const w = function (...a) { const out = rd.apply(this, a); clearTimeout(PP.td); PP.td = setTimeout(ppRefrescar, 400); return out; }; Object.assign(w, rd); window.renderDocumentosGuardados = w; }
  const cm = window.cobCerrarModal;
  if (typeof cm === 'function') window.cobCerrarModal = function (...a) { document.getElementById('cob-modal-box')?.classList.remove('pp-ancho'); return cm.apply(this, a); };
  if (typeof cobIniciado !== 'undefined' && cobIniciado) ppEscuchar();
})();
