/* ════════════════════════════════════════════════════════════════════════
   SEGUIMIENTO COMERCIAL — control de visitas y avance hasta la venta
   Solo Administrador y Gerencia.
   Usa lo que ya carga el sistema (no guarda nada nuevo):
   · Agendas del call center (visitas_programadas: pendiente / en_proceso /
     completada = vino y se registró / no_asistio = no vino)
   · El embudo de cada cliente (crmConstruir: registros, cotizaciones,
     próximos pasos, notas, etapa)
   · Ventas Concretadas (para la etapa final) e inversión de marketing.
   Reglas de control (buenas prácticas de venta inmobiliaria):
   · Toda visita agendada tiene que tener resultado a más tardar al día siguiente.
   · Después de una visita, contacto de seguimiento dentro de 48 horas.
   · Todo cliente abierto tiene un próximo paso con fecha.
   · Más de 7 días sin movimiento = estancado.
   ════════════════════════════════════════════════════════════════════════ */
const SG_VIVO = 60;
const SG = { per: 'semana', ases: '', res: '', q: '', vista: 'control' };
const SG_ETAPAS = [
  { id: 'agendado', n: 'Agendados', c: '#CDBE98' },
  { id: 'vino', n: 'Vinieron', c: '#B9A472' },
  { id: 'cotizado', n: 'Cotizados', c: '#A88A4E' },
  { id: 'negociacion', n: 'En negociación', c: '#8A6E3F' },
  { id: 'reserva', n: 'Reserva', c: '#4E6B4F' },
  { id: 'concretada', n: 'Venta concretada', c: '#2F4A34' },
];
const SG_RES = {
  vino:   { l: 'Vino', c: '#2F4A34', bg: '#E3EBDF' },
  novino: { l: 'No vino', c: '#A33F27', bg: '#F6E1DA' },
  sinres: { l: 'Sin resultado', c: '#FFFFFF', bg: '#A33F27' },
  hoy:    { l: 'Hoy', c: '#6A5229', bg: '#F3E8CF' },
  prox:   { l: 'Próxima', c: '#5C5547', bg: '#EEE8DA' },
};
const _sgE = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const _sgArr = n => { try { const v = eval(n); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
const _sgIso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const _sgHoy = () => _sgIso(new Date());
const _sgDias = (a, b) => Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 864e5);
const _sgF = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : '—';
const _sgPct = (a, b) => b ? Math.round(a / b * 100) + '%' : '—';
const _sgN = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const sgPuede = () => (typeof modoAdmin !== 'undefined' && modoAdmin) && (typeof asesorActual === 'undefined' || !asesorActual || asesorActual.rol === 'gerencia');

/* Rango del período elegido: [desde, hasta] en AAAA-MM-DD, y su nombre */
function sgRango(per) {
  const h = new Date(); h.setHours(12, 0, 0, 0);
  const lunes = d => { const x = new Date(d); const w = (x.getDay() + 6) % 7; x.setDate(x.getDate() - w); return x; };
  const semNum = d => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const dn = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - dn); const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return Math.ceil(((t - y0) / 864e5 + 1) / 7); };
  if (per === 'semana' || per === 'semana-ant') {
    const l = lunes(h); if (per === 'semana-ant') l.setDate(l.getDate() - 7);
    const dom = new Date(l); dom.setDate(l.getDate() + 6);
    return { d: _sgIso(l), h: _sgIso(dom), n: `Semana ${semNum(l)} · ${_sgF(_sgIso(l))} al ${_sgF(_sgIso(dom))}` };
  }
  if (per === 'mes' || per === 'mes-ant') {
    const a = new Date(h.getFullYear(), h.getMonth() - (per === 'mes-ant' ? 1 : 0), 1), z = new Date(a.getFullYear(), a.getMonth() + 1, 0);
    return { d: _sgIso(a), h: _sgIso(z), n: ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'][a.getMonth()] + ' ' + a.getFullYear() };
  }
  const g = h.getMonth() >= 3 ? h.getFullYear() : h.getFullYear() - 1;
  return { d: `${g}-04-01`, h: `${g + 1}-03-31`, n: `Gestión abr ${g} – mar ${g + 1}` };
}

/* ── Arma todo el seguimiento ── */
function sgDatos() {
  const hoy = _sgHoy(), R = sgRango(SG.per), tsD = new Date(R.d + 'T00:00:00').getTime(), tsH = new Date(R.h + 'T23:59:59').getTime();
  let deals = [];
  try { if (typeof crm !== 'undefined') { crm.modo = 'admin'; deals = crmConstruir() || []; } } catch (e) { deals = []; }
  const porAgenda = {}; deals.forEach(d => d.items.forEach(x => { if (x.t === 'vis' && x.r && x.r._key) porAgenda[x.r._key] = d; }));
  // ventas concretadas (aprobadas, no caídas) → etapa final
  const vc = _sgArr('ventasConcretadasData').filter(v => v.estadoAutorizacion === 'aprobado' && !/ca[ií]d|anulad/i.test(v.estadoVenta || ''));
  const vcReg = new Set(vc.map(v => v.registroKey).filter(Boolean)), vcNom = new Set(vc.map(v => _sgN(v.cliente)));
  const concretada = d => !!d && (d.items.some(x => x.t === 'reg' && vcReg.has(x.r._key)) || Object.keys(d.items.reduce((o, x) => (x.t === 'reg' && (o[_sgN(x.r.nombre)] = 1), o), {})).some(n => vcNom.has(n)));
  const nivel = d => { if (!d) return 0; if (concretada(d)) return 5; const e = d.etapa; return e === 'reserva' ? 4 : e === 'negociacion' ? 3 : (e === 'cotizado' || d.cots.length) ? 2 : (e === 'visito' || d.visitas.length) ? 1 : 0; };

  // agendas del call center (sin devoluciones), con su resultado
  const agendas = _sgArr('visitasProgramadasData').filter(v => !v.esDevolucion && v.nombre && v.fecha).map(v => {
    const d = porAgenda[v._key] || null;
    let res;
    if (v.estado === 'completada') res = 'vino';
    else if (v.estado === 'no_asistio') res = 'novino';
    else if (d && d.visitas.some(e => (e.fecha || '') >= v.fecha)) res = 'vino';   // registró la visita sin usar el botón de la agenda
    else if (v.fecha < hoy) res = 'sinres';
    else if (v.fecha === hoy) res = 'hoy';
    else res = 'prox';
    const visitaTs = res === 'vino' ? (v.completadaTs || (d?.visitas.find(e => (e.fecha || '') >= v.fecha)?.ts) || new Date(v.fecha + 'T12:00:00').getTime()) : 0;
    // seguimiento dentro de 48 h después de la visita: cotización, próximo paso, nota u otra visita
    let seg48 = null;
    if (res === 'vino' && d) {
      const lim = visitaTs + 48 * 36e5;
      seg48 = d.cots.some(c => (c.ts || 0) > visitaTs - 36e5 && (c.ts || 0) <= lim) || d.acts.some(a => (a.ts || 0) > visitaTs && (a.ts || 0) <= lim) || d.notas.some(n => (n.ts || 0) > visitaTs && (n.ts || 0) <= lim)
        || (d.st?.etapaTs > visitaTs && d.st.etapaTs <= lim) || d.etapa === 'reserva'
        || d.items.some(x => x.t === 'reg' && (x.te || 0) > visitaTs + 36e5 && x.te <= lim) || d.visitas.some(e => (e.ts || 0) > visitaTs + 36e5 && e.ts <= lim);
      if (!seg48 && Date.now() < lim) seg48 = null;   // todavía está a tiempo
    }
    const camp = v.campaniaCodigo || '';
    return { v, key: v._key, cliente: v.nombre, asesor: v.asesorNombre || 'Sin asesor', cc: v.cargadoPorNombre || 'Call center', fecha: v.fecha, hora: v.hora || '',
      origen: v.origen || 'Sin origen', camp, canal: camp || v.origen || 'Sin origen', res, diasSin: res === 'sinres' ? _sgDias(v.fecha, hoy) : 0, motivoNoVino: v.noAsistioMotivo || '',
      d, nivel: res === 'vino' ? Math.max(1, nivel(d)) : (res === 'novino' ? 0 : nivel(d)), etapa: d ? d.etapa : 'agendado', seg48, enPer: v.fecha >= R.d && v.fecha <= R.h };
  });
  const A = agendas.filter(a => a.enPer && (!SG.ases || a.asesor === SG.ases));

  // clientes abiertos del equipo (control de estancados y próximos pasos)
  // solo clientes vivos: con algún movimiento en los últimos 60 días (los más viejos ya son leads perdidos)
  const vivo = d => d.abierto && (d.visitas.length || d.cots.length || d.items.some(x => x.t === 'vis')) && (d.ultAct || 0) >= Date.now() - SG_VIVO * 864e5;
  const abiertos = deals.filter(d => vivo(d) && (!SG.ases || d.owner === SG.ases));

  // movimientos del período (quién hizo qué)
  const mov = [];
  deals.forEach(d => {
    d.items.forEach(x => {
      if (x.ts < tsD || x.ts > tsH) return;
      if (x.t === 'reg') mov.push({ ts: x.ts, as: x.r.asesorNombre || '', tipo: x.r.conclusion === 'Reserva' ? 'Reserva' : x.r.conclusion === 'Descartado' ? 'Descartó' : 'Registró visita', cli: d.nombre, det: [x.r.calificacion ? 'calif. ' + x.r.calificacion : '', x.r.terrenoInteres || '', x.r.conclusion || ''].filter(Boolean).join(' · '), id: d.id });
      else if (x.t === 'cot') mov.push({ ts: x.ts, as: x.r.asesorNombre || x.r.creadoPorNombre || '', tipo: 'Cotización', cli: d.nombre, det: [x.r.codigo || '', x.r.terreno || '', x.r.vistas ? 'vista ' + x.r.vistas + ' veces' : ''].filter(Boolean).join(' · '), id: d.id });
    });
    d.acts.forEach(a => { if ((a.ts || 0) >= tsD && a.ts <= tsH) mov.push({ ts: a.ts, as: a.por || '', tipo: 'Próximo paso', cli: d.nombre, det: `${a.tipo || ''} para el ${_sgF(a.fecha)}${a.nota ? ' · ' + a.nota : ''}`, id: d.id });
      if (a.hecho && (a.hechoTs || 0) >= tsD && a.hechoTs <= tsH) mov.push({ ts: a.hechoTs, as: a.por || '', tipo: 'Paso cumplido', cli: d.nombre, det: a.tipo || '', id: d.id }); });
    d.notas.forEach(n => { if ((n.ts || 0) >= tsD && n.ts <= tsH) mov.push({ ts: n.ts, as: n.por || '', tipo: 'Nota', cli: d.nombre, det: String(n.txt || '').slice(0, 120), id: d.id }); });
    if (d.st?.etapaTs >= tsD && d.st.etapaTs <= tsH && d.st.movidoPor) mov.push({ ts: d.st.etapaTs, as: d.st.movidoPor, tipo: 'Cambió etapa', cli: d.nombre, det: (typeof CRM_ETAPAS !== 'undefined' ? (CRM_ETAPAS[CRM_RANK[d.st.etapa]]?.n || d.st.etapa) : d.st.etapa) + (d.st.motivo ? ' · ' + d.st.motivo : ''), id: d.id });
  });
  agendas.forEach(a => { if (a.res === 'novino' && a.v.noAsistioTs >= tsD && a.v.noAsistioTs <= tsH) mov.push({ ts: a.v.noAsistioTs, as: a.asesor, tipo: 'No vino', cli: a.cliente, det: a.motivoNoVino || '', id: a.d?.id || '' }); });
  const MOV = mov.filter(m => !SG.ases || m.as === SG.ases).sort((a, b) => b.ts - a.ts);

  // reservas del período (por registro con conclusión Reserva)
  const reservas = deals.filter(d => d.etapa === 'reserva').map(d => ({ d, x: d.items.filter(x => x.t === 'reg' && x.r.conclusion === 'Reserva').pop() })).filter(o => o.x && o.x.te >= tsD && o.x.te <= tsH && (!SG.ases || (o.x.r.asesorNombre || '') === SG.ases));

  // asesores que aparecen
  const nombres = new Set(); agendas.forEach(a => a.asesor !== 'Sin asesor' && nombres.add(a.asesor)); deals.forEach(d => d.owner && nombres.add(d.owner));
  const okSet = typeof crmAsesoresOK === 'function' ? crmAsesoresOK() : null;
  const asesores = [...nombres].filter(n => !okSet || okSet.has(n) || agendas.some(a => a.asesor === n && a.enPer)).sort();

  return { R, hoy, deals, agendas, A, abiertos, MOV, reservas, asesores, concretada, nivel };
}

/* ── Dibujo ── */
function sgRender() {
  const root = document.getElementById('sg-root'); if (!root) return;
  if (!sgPuede()) { root.innerHTML = '<p class="vg-vacio">Este panel es solo para Administración y Gerencia.</p>'; return; }
  const D = sgDatos(), A = D.A;
  const n = k => A.filter(a => a.res === k).length;
  const vino = n('vino'), novino = n('novino'), sinres = n('sinres'), pasadas = vino + novino + sinres;
  const reservasN = D.reservas.length;
  const estanc = D.abiertos.filter(d => d.estancado), sinProx = D.abiertos.filter(d => d.sinProx && (d.visitas.length || d.cots.length)), vencidos = D.abiertos.filter(d => d.vencida);
  const segOk = A.filter(a => a.seg48 === true).length, segNo = A.filter(a => a.seg48 === false).length;
  const sinResTodas = D.agendas.filter(a => a.res === 'sinres' && (!SG.ases || a.asesor === SG.ases)).sort((a, b) => b.diasSin - a.diasSin);

  const per = [['semana', 'Esta semana'], ['semana-ant', 'Semana pasada'], ['mes', 'Este mes'], ['mes-ant', 'Mes pasado'], ['gestion', 'Gestión']];
  const h = [];
  h.push(`<div class="vg-top">
    <div><h2>Seguimiento comercial</h2><p>${_sgE(D.R.n)} · visitas agendadas por fecha de visita · del agendamiento a la venta concretada</p></div>
    <div class="vg-top-a">
      <select onchange="SG.per=this.value;sgRender()" aria-label="Período">${per.map(([k, l]) => `<option value="${k}" ${SG.per === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <select onchange="SG.ases=this.value;sgRender()" aria-label="Asesor"><option value="">Todo el equipo</option>${D.asesores.map(a => `<option ${SG.ases === a ? 'selected' : ''}>${_sgE(a)}</option>`).join('')}</select>
      <button type="button" class="vg-btn" onclick="sgExportar()">Descargar Excel</button>
    </div></div>`);

  const kpi = (l, v, cls = '') => `<div class="vg-k ${cls}"><span>${l}</span><b>${v}</b></div>`;
  h.push(`<div class="vg-kpis sg-kpis">
    ${kpi('Visitas agendadas', A.length, 'vg-k-main')}
    ${kpi('Vinieron', vino)}
    ${kpi('Asistencia', _sgPct(vino, pasadas))}
    ${kpi('No vinieron', novino)}
    ${kpi('Sin resultado', sinres, sinres ? 'vg-no' : '')}
    ${kpi('Seguimiento en 48 h', _sgPct(segOk, segOk + segNo), segNo ? 'vg-no' : (segOk ? 'vg-ok' : ''))}
    ${kpi('Reservas', reservasN, reservasN ? 'vg-ok' : '')}
    ${kpi('Visita → reserva', _sgPct(A.filter(a => a.nivel >= 4).length, vino))}
  </div>`);

  // Embudo del período (cohorte de agendas)
  const cnt = SG_ETAPAS.map((e, i) => i === 0 ? A.length : A.filter(a => a.res === 'vino' ? a.nivel >= i : false).length);
  const perd = A.filter(a => a.d && a.d.etapa === 'perdido');
  const motivos = {}; perd.forEach(a => { const m = a.d.motivo || 'Sin motivo'; motivos[m] = (motivos[m] || 0) + 1; });
  h.push(`<section class="vg-card"><div class="vg-h"><b>¿Hasta dónde llegaron las visitas agendadas?</b><span>clientes agendados en el período y la etapa a la que llegaron hoy</span></div>
    <div class="sg-fun">${SG_ETAPAS.map((e, i) => `<div class="sg-fun-r"><span class="sg-fun-l">${e.n}</span><div class="sg-fun-t"><i style="width:${A.length ? Math.max(cnt[i] ? 2 : 0, cnt[i] / A.length * 100) : 0}%;background:${e.c}"></i><b>${cnt[i]}</b></div><span class="sg-fun-p">${i === 1 ? _sgPct(cnt[1], pasadas) + ' de las que ya pasaron' : i ? _sgPct(cnt[i], cnt[i - 1]) + ' del paso anterior' : (A.length - pasadas ? (A.length - pasadas) + ' todavía por venir' : '')}</span></div>`).join('')}</div>
    ${perd.length ? `<p class="sg-nota"><b>${perd.length}</b> descartado${perd.length > 1 ? 's' : ''}: ${Object.entries(motivos).sort((a, b) => b[1] - a[1]).map(([m, k]) => `${_sgE(m)} (${k})`).join(' · ')}</p>` : ''}
    ${novino ? `<p class="sg-nota"><b>${novino}</b> no vinieron: vuelven al call center para reagendar.</p>` : ''}
  </section>`);

  // Lo que hay que revisar
  const lst = (titulo, sub, filas, vacio) => `<div class="sg-rev"><div class="sg-rev-h"><b>${titulo}</b><span>${filas.length}</span></div><p>${sub}</p>${filas.length ? `<div class="sg-rev-l">${filas.join('')}</div>` : `<p class="sg-ok">✓ ${vacio}</p>`}</div>`;
  const fila = (id, a, b, c, cls = '') => `<div class="sg-rev-i ${cls}" ${id ? `onclick="sgDetalle('${id}')"` : ''}><div><b>${_sgE(a)}</b><span>${b}</span></div><em>${c}</em></div>`;
  h.push(`<section class="vg-card"><div class="vg-h"><b>Lo que hay que revisar</b><span>tocá un cliente para ver su historial completo</span></div><div class="sg-revs">
    ${lst('Visitas sin resultado', 'La fecha pasó y el asesor no marcó si vino o no. Incluye las de semanas anteriores que siguen abiertas.', sinResTodas.map(a => fila(a.d?.id || '', a.cliente, `${_sgE(a.asesor)} · agendada ${_sgF(a.fecha)}${a.hora ? ' ' + _sgE(a.hora) : ''} · ${_sgE(a.canal)}`, `${a.diasSin} d`, a.diasSin > 1 ? 'd' : 'w')), 'Todas las visitas tienen resultado.')}
    ${lst('Sin seguimiento en 48 h', 'Vinieron y en las 48 horas siguientes no hubo cotización, nota ni próximo paso.', A.filter(a => a.seg48 === false).map(a => fila(a.d?.id || '', a.cliente, `${_sgE(a.asesor)} · visitó ${_sgF(a.fecha)}`, _sgE(typeof CRM_ETAPAS !== 'undefined' ? (CRM_ETAPAS[CRM_RANK[a.etapa]]?.n || '') : ''))), 'Todos los que vinieron tuvieron seguimiento.')}
    ${lst('Próximos pasos vencidos', 'Tenían una acción con fecha y no se marcó como hecha.', vencidos.sort((a, b) => (a.prox.fecha || '').localeCompare(b.prox.fecha || '')).map(d => fila(d.id, d.nombre, `${_sgE(d.owner)} · ${_sgE(d.prox.tipo || '')} del ${_sgF(d.prox.fecha)}`, _sgDias(d.prox.fecha, D.hoy) + ' d', 'd')), 'No hay pasos vencidos.')}
    ${lst('Sin próximo paso', 'Clientes activos (últimos 60 días) que ya visitaron o cotizaron y no tienen ninguna acción agendada.', sinProx.sort((a, b) => b.valor - a.valor).map(d => fila(d.id, d.nombre, `${_sgE(d.owner)} · ${_sgE(CRM_ETAPAS[CRM_RANK[d.etapa]]?.n || '')}`, d.valor ? '$' + Math.round(d.valor / 1000) + ' k' : '')), 'Todos tienen un próximo paso.')}
    ${lst('Estancados (+7 días)', 'Clientes activos en los últimos 60 días que llevan más de una semana sin movimiento.', estanc.sort((a, b) => a.ultAct - b.ultAct).map(d => fila(d.id, d.nombre, `${_sgE(d.owner)} · ${_sgE(CRM_ETAPAS[CRM_RANK[d.etapa]]?.n || '')}`, (d.ultAct ? Math.floor((Date.now() - d.ultAct) / 864e5) : '—') + ' d')), 'Ningún cliente estancado.')}
  </div></section>`);

  // Por asesor
  const filasA = (SG.ases ? [SG.ases] : D.asesores).map(as => {
    const L = A.filter(a => a.asesor === as), v = L.filter(a => a.res === 'vino').length, nv = L.filter(a => a.res === 'novino').length, sr = L.filter(a => a.res === 'sinres').length;
    const ab = D.abiertos.filter(d => d.owner === as);
    const so = L.filter(a => a.seg48 === true).length, sn = L.filter(a => a.seg48 === false).length;
    const mv = D.MOV.filter(m => m.as === as);
    const ult = Math.max(0, ...D.deals.filter(d => d.owner === as).map(d => d.ultAct || 0));
    return { as, ag: L.length, v, nv, sr, cot: L.filter(a => a.nivel >= 2).length, res: D.reservas.filter(o => (o.x.r.asesorNombre || '') === as).length, conv: L.filter(a => a.nivel >= 4).length,
      ab: ab.length, est: ab.filter(d => d.estancado).length, sp: ab.filter(d => d.sinProx && (d.visitas.length || d.cots.length)).length, venc: ab.filter(d => d.vencida).length, so, sn, mv: mv.length, ult };
  }).filter(r => r.ag || r.ab || r.mv).sort((a, b) => b.ag - a.ag || b.mv - a.mv);
  const rojo = (v, c = v > 0) => c ? `<b class="sg-rojo">${v}</b>` : (v || '—');
  h.push(`<section class="vg-card"><div class="vg-h"><b>Control por asesor</b><span>para la reunión semanal · rojo = hay que pedir explicación</span></div>
    <div class="vg-scroll"><table class="vg-t sg-t"><thead><tr><th class="iz">Asesor</th><th>Agendas</th><th>Vinieron</th><th>No vino</th><th>Sin resultado</th><th>Asistencia</th><th>Seguim. 48 h</th><th>Cotizaron</th><th>Reservas</th><th>Visita → reserva</th><th>Activos</th><th>Sin próx. paso</th><th>Pasos vencidos</th><th>Estancados</th><th>Movimientos</th><th class="iz">Última actividad</th></tr></thead><tbody>
    ${filasA.map(r => `<tr><td class="iz"><b>${_sgE(r.as)}</b></td><td>${r.ag || '—'}</td><td>${r.v || '—'}</td><td>${r.nv || '—'}</td><td>${rojo(r.sr)}</td><td>${_sgPct(r.v, r.v + r.nv + r.sr)}</td><td>${r.so + r.sn ? (r.sn ? `<b class="sg-rojo">${_sgPct(r.so, r.so + r.sn)}</b>` : _sgPct(r.so, r.so + r.sn)) : '—'}</td><td>${r.cot || '—'}</td><td>${r.res ? `<b class="sg-verde">${r.res}</b>` : '—'}</td><td>${_sgPct(r.conv, r.v)}</td><td>${r.ab || '—'}</td><td>${rojo(r.sp)}</td><td>${rojo(r.venc)}</td><td>${rojo(r.est)}</td><td>${r.mv ? r.mv : '<b class="sg-rojo">0</b>'}</td><td class="iz">${r.ult ? new Date(r.ult).toLocaleDateString('es-BO', { day: 'numeric', month: 'short' }) + ` <small>(${Math.floor((Date.now() - r.ult) / 864e5)} d)</small>` : '—'}</td></tr>`).join('') || '<tr><td colspan="16" class="iz">Sin movimiento en el período.</td></tr>'}
    </tbody></table></div></section>`);

  // Campañas y canales (marketing) + call center
  const inv = sgInversion(D.R);
  const grupo = (campo) => { const m = {}; A.forEach(a => { (m[a[campo]] ||= []).push(a); }); return Object.entries(m).map(([k, L]) => { const v = L.filter(a => a.res === 'vino').length, pas = L.filter(a => ['vino', 'novino', 'sinres'].includes(a.res)).length; return { k, ag: L.length, v, nv: L.filter(a => a.res === 'novino').length, pas, cot: L.filter(a => a.nivel >= 2).length, res: L.filter(a => a.nivel >= 4).length, conc: L.filter(a => a.nivel >= 5).length, inv: campo === 'canal' ? (inv[sgNormCod(k)] || 0) : 0 }; }).sort((a, b) => b.ag - a.ag); };
  const gC = grupo('canal'), gCC = grupo('cc'), hayInv = gC.some(r => r.inv);
  const usd = v => '$' + Math.round(v).toLocaleString('es-BO');
  h.push(`<div class="vg-row">
    <section class="vg-card"><div class="vg-h"><b>Campañas y canales</b><span>para marketing · de dónde vienen las visitas y cuáles terminan en venta</span></div>
    <div class="vg-scroll"><table class="vg-t"><thead><tr><th class="iz">Campaña / origen</th><th>Agendas</th><th>Vinieron</th><th>Asistencia</th><th>Cotizaron</th><th>Reservas</th><th>Concretadas</th>${hayInv ? '<th>Inversión</th><th>Costo / visita</th><th>Costo / reserva</th>' : ''}</tr></thead><tbody>
    ${gC.map(r => `<tr><td class="iz"><b>${_sgE(r.k)}</b></td><td>${r.ag}</td><td>${r.v || '—'}</td><td>${_sgPct(r.v, r.pas)}</td><td>${r.cot || '—'}</td><td>${r.res ? `<b class="sg-verde">${r.res}</b>` : '—'}</td><td>${r.conc || '—'}</td>${hayInv ? `<td>${r.inv ? usd(r.inv) : '—'}</td><td>${r.inv && r.v ? usd(r.inv / r.v) : '—'}</td><td>${r.inv && r.res ? usd(r.inv / r.res) : '—'}</td>` : ''}</tr>`).join('') || '<tr><td colspan="10" class="iz">Sin agendas en el período.</td></tr>'}
    </tbody></table></div></section>
    <section class="vg-card"><div class="vg-h"><b>Call center</b><span>quién agendó y cuántos llegaron</span></div>
    <div class="vg-scroll"><table class="vg-t"><thead><tr><th class="iz">Agendó</th><th>Agendas</th><th>Vinieron</th><th>No vino</th><th>Asistencia</th><th>Reservas</th></tr></thead><tbody>
    ${gCC.map(r => `<tr><td class="iz"><b>${_sgE(r.k)}</b></td><td>${r.ag}</td><td>${r.v || '—'}</td><td>${r.nv || '—'}</td><td>${_sgPct(r.v, r.pas)}</td><td>${r.res || '—'}</td></tr>`).join('') || '<tr><td colspan="6" class="iz">Sin agendas en el período.</td></tr>'}
    </tbody></table></div></section></div>`);

  // Detalle de cada visita agendada
  const q = _sgN(SG.q);
  let det = A.filter(a => (!SG.res || a.res === SG.res) && (!q || _sgN(a.cliente + ' ' + a.asesor + ' ' + a.canal).includes(q))).sort((a, b) => (b.fecha + b.hora).localeCompare(a.fecha + a.hora));
  const chipR = r => `<span class="sg-res" style="--c:${SG_RES[r].c};--bg:${SG_RES[r].bg}">${SG_RES[r].l}</span>`;
  h.push(`<section class="vg-card"><div class="vg-h"><b>Cada visita agendada y en qué quedó</b><span>
      <select onchange="SG.res=this.value;sgRender()"><option value="">Todos los resultados</option>${Object.entries(SG_RES).map(([k, o]) => `<option value="${k}" ${SG.res === k ? 'selected' : ''}>${o.l}</option>`).join('')}</select>
      <input type="search" placeholder="Buscar cliente, asesor o campaña" value="${_sgE(SG.q)}" oninput="SG.q=this.value;clearTimeout(SG.t);SG.t=setTimeout(()=>{sgRender();const i=document.querySelector('#sg-root .sg-det-q');if(i){i.focus();i.setSelectionRange(i.value.length,i.value.length);}},250)" class="sg-det-q"></span></div>
    <div class="vg-scroll vg-det"><table class="vg-t"><thead><tr><th class="iz">Visita</th><th class="iz">Cliente</th><th class="iz">Asesor</th><th class="iz">Campaña / origen</th><th class="iz">Agendó</th><th class="iz">Resultado</th><th class="iz">Etapa hoy</th><th class="iz">Próximo paso</th><th class="iz">Últ. movimiento</th></tr></thead><tbody>
    ${det.map(a => { const d = a.d, et = a.res === 'novino' ? 'No vino' : (a.nivel >= 5 ? 'Venta concretada' : d ? (CRM_ETAPAS[CRM_RANK[d.etapa]]?.n || d.etapa) : 'Agendado');
      return `<tr class="${d ? 'sg-click' : ''}" ${d ? `onclick="sgDetalle('${d.id}')"` : ''}><td class="iz">${_sgF(a.fecha)}${a.hora ? ' ' + _sgE(a.hora) : ''}</td><td class="iz"><b>${_sgE(a.cliente)}</b></td><td class="iz">${_sgE(a.asesor)}</td><td class="iz">${_sgE(a.canal)}</td><td class="iz">${_sgE(a.cc)}</td>
        <td class="iz">${chipR(a.res)}${a.res === 'sinres' ? ` <small>${a.diasSin} d</small>` : ''}${a.motivoNoVino ? ` <small>${_sgE(a.motivoNoVino)}</small>` : ''}${a.seg48 === false ? ' <small class="sg-rojo">sin seguim. 48 h</small>' : ''}</td>
        <td class="iz">${_sgE(et)}${d && d.etapa === 'perdido' && d.motivo ? ` <small>${_sgE(d.motivo)}</small>` : ''}</td>
        <td class="iz">${d && d.prox ? `${_sgE(d.prox.tipo || '')} ${_sgF(d.prox.fecha)}${d.vencida ? ' <small class="sg-rojo">vencido</small>' : ''}` : (d && d.abierto && a.res === 'vino' ? '<small class="sg-rojo">ninguno</small>' : '—')}</td>
        <td class="iz">${d && d.ultAct ? Math.floor((Date.now() - d.ultAct) / 864e5) + ' d' : '—'}</td></tr>`; }).join('') || '<tr><td colspan="9" class="iz">Sin visitas en el período.</td></tr>'}
    </tbody></table></div></section>`);

  // Movimientos del período
  const MOV = D.MOV.slice(0, 150);
  const porTipo = {}; D.MOV.forEach(m => { porTipo[m.tipo] = (porTipo[m.tipo] || 0) + 1; });
  h.push(`<section class="vg-card"><div class="vg-h"><b>Movimientos del período</b><span>${D.MOV.length} en total · ${Object.entries(porTipo).sort((a, b) => b[1] - a[1]).map(([t, k]) => `${k} ${_sgE(t.toLowerCase())}`).join(' · ') || 'ninguno'}</span></div>
    <div class="sg-mov">${MOV.map(m => `<div class="sg-mov-i ${m.id ? 'sg-click' : ''}" ${m.id ? `onclick="sgDetalle('${m.id}')"` : ''}><span class="sg-mov-f">${new Date(m.ts).toLocaleDateString('es-BO', { weekday: 'short', day: 'numeric', month: 'short' })} ${new Date(m.ts).toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit' })}</span><b>${_sgE(m.as || '—')}</b><i>${_sgE(m.tipo)}</i><span>${_sgE(m.cli)}${m.det ? ' · ' + _sgE(m.det) : ''}</span></div>`).join('') || '<p class="vg-vacio">Nadie registró movimientos en el período.</p>'}
    ${D.MOV.length > 150 ? `<p class="vg-vacio">Se muestran los últimos 150. El Excel trae todos.</p>` : ''}</div></section>`);

  root.innerHTML = h.join('');
}

function sgNormCod(c) { return typeof _mkpNormCode === 'function' ? _mkpNormCode(c) : String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
/* Inversión de marketing por campaña en los meses del período (mkt_inversion/{AAAA-MM}/{código}) */
function sgInversion(R) {
  const out = {}; let inv = null; try { inv = mkpInversion; } catch (e) { return out; }
  Object.entries(inv || {}).forEach(([ym, m]) => { if (ym < R.d.slice(0, 7) || ym > R.h.slice(0, 7)) return; Object.values(m || {}).forEach(x => { if (!x || !x.codigo) return; const k = sgNormCod(x.codigo); out[k] = (out[k] || 0) + (Number(x.monto) || 0); }); });
  return out;
}

function sgDetalle(id) { if (!id || typeof crmDetalle !== 'function') return; try { crm.modo = 'admin'; crmConstruir(); crmDetalle(id); } catch (e) {} }

function sgExportar() {
  if (typeof XLSX === 'undefined') return typeof toastErr === 'function' ? toastErr('No se pudo exportar.') : null;
  const D = sgDatos(), wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(D.A.map(a => ({ Fecha: a.fecha, Hora: a.hora, Cliente: a.cliente, Asesor: a.asesor, 'Campaña / origen': a.canal, Agendó: a.cc, Resultado: SG_RES[a.res].l, 'Días sin resultado': a.diasSin || '', 'Seguimiento 48 h': a.seg48 === true ? 'Sí' : a.seg48 === false ? 'No' : '', 'Etapa hoy': a.res === 'novino' ? 'No vino' : a.nivel >= 5 ? 'Venta concretada' : a.d ? (CRM_ETAPAS[CRM_RANK[a.d.etapa]]?.n || a.d.etapa) : 'Agendado', 'Próximo paso': a.d?.prox ? (a.d.prox.tipo || '') + ' ' + (a.d.prox.fecha || '') : '' }))), 'Visitas');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(D.MOV.map(m => ({ Fecha: new Date(m.ts).toLocaleString('es-BO'), Asesor: m.as, Movimiento: m.tipo, Cliente: m.cli, Detalle: m.det }))), 'Movimientos');
  XLSX.writeFile(wb, `Seguimiento-comercial-${D.R.d}.xlsx`);
}

/* ── Registro en el menú (grupo propio) y refresco ── */
(function () {
  try { TAB_TITLES['seguimiento'] = 'Seguimiento comercial'; } catch (e) {}
  try { NAV_GRUPOS['seguimiento'] = 'seguimiento'; } catch (e) {}
  const visible = () => { const p = document.getElementById('panel-seguimiento'); return !!p && p.classList.contains('active') && !document.hidden; };
  const prog = () => { clearTimeout(SG._t); SG._t = setTimeout(() => { if (visible()) sgRender(); }, 400); };
  const sw = window.switchAdminTab;
  if (typeof sw === 'function') window.switchAdminTab = function (id, ...a) {
    if (id === 'seguimiento' && !sgPuede()) return;
    const out = sw.call(this, id, ...a); if (id === 'seguimiento') { try { crmEscuchar(); } catch (e) {} sgRender(); } return out;
  };
  const ea = window.entrarAdmin;
  if (typeof ea === 'function') window.entrarAdmin = function (...a) { const out = ea.apply(this, a); setTimeout(() => { const g = document.getElementById('nav-grupo-seguimiento'); if (g) g.style.display = sgPuede() ? '' : 'none'; }, 0); return out; };
  ['crmRefrescar', 'renderVentasConcretadasAdmin', 'renderCallCenterKPIs'].forEach(n => { const f = window[n]; if (typeof f === 'function') { const w = function (...a) { const out = f.apply(this, a); prog(); return out; }; Object.assign(w, f); w.__orig = f.__orig || f; window[n] = w; } });
  document.addEventListener('visibilitychange', prog);
})();
