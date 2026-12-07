// Correos de recordatorio de cobranza para Cartera (lo corre .github/workflows/recordatorios.yml cada 15 min).
//  1) Resumen diario 07:30 (hora Bolivia): compromisos de hoy, vencidos sin resolver y planes de pago
//     de clientes nuevos (atrasados y cuotas que vencen en 3 días). Para los tres de Cartera, con copia.
//  2) Aviso ~30 min antes de cada compromiso de pago que tiene hora.
// Nunca manda dos veces lo mismo: deja marca en Firebase (cobcrm_correo/resumen/{fecha} y
// cobcrm_compromisos/{id}/avisoCorreoTs).
// Secretos: BREVO_API_KEY (obligatorio) · FIREBASE_SA (cuenta de servicio, cuando la base esté cerrada).
import crypto from 'node:crypto';

const DB = 'https://urubo-village-2-default-rtdb.firebaseio.com';
const ORANGE = 'https://proud-tooth-742a.uv-cartera.workers.dev';
const APP = 'https://uvcomercial.github.io/';
const env = process.env;
const PARA = (env.CORREO_PARA || '').split(',').map(s => s.trim()).filter(Boolean);
const COPIA = (env.CORREO_COPIA || '').split(',').map(s => s.trim()).filter(Boolean);
const REMITENTE = env.CORREO_REMITENTE || 'cobranzas@urubovillage.com';
const PRUEBA = env.PRUEBA === 'si';            // manual: manda el resumen ya, solo a la copia, sin dejar marca
const GRACIA = 3;

/* ── Hora de Bolivia (UTC-4, sin horario de verano) ── */
const ahoraBO = () => new Date(Date.now() - 4 * 3600e3);
const isoBO = d => d.toISOString().slice(0, 10);
const hoy = isoBO(ahoraBO());
const minutosBO = () => { const d = ahoraBO(); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const sumarDias = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dias = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
const fc = iso => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—';
const usd = v => 'US$ ' + Number(v || 0).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const key = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90) || 'sin-nombre';
const terrNorm = s => (String(s || '').match(/\d+/g) || []).map(x => String(Number(x))).join('-');

/* ── Firebase: con cuenta de servicio si existe; si no, sin credenciales (mientras la base siga abierta) ── */
let token = null;
async function obtenerToken() {
  if (!env.FIREBASE_SA) return null;
  const sa = JSON.parse(env.FIREBASE_SA);
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const sin = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const jwt = sin + '.' + crypto.createSign('RSA-SHA256').update(sin).sign(sa.private_key, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }) });
  if (!r.ok) throw new Error('No se pudo obtener el token de Firebase: ' + r.status);
  return (await r.json()).access_token;
}
const url = p => `${DB}/${p}.json` + (token ? `?access_token=${token}` : '');
async function leer(p) { const r = await fetch(url(p)); if (!r.ok) throw new Error(`Firebase ${p}: ${r.status}`); return (await r.json()) || {}; }
async function marcar(p, data) { if (PRUEBA) return; const r = await fetch(url(p), { method: 'PATCH', body: JSON.stringify(data) }); if (!r.ok) throw new Error(`Firebase escribir ${p}: ${r.status}`); }

/* ── Brevo ── */
async function enviar(asunto, html, para, copia = []) {
  if (!env.BREVO_API_KEY) throw new Error('Falta el secreto BREVO_API_KEY');
  const body = { sender: { name: 'Departamento de Cobranzas · Urubó Village', email: REMITENTE }, to: para.map(email => ({ email })), subject: asunto, htmlContent: html };
  if (copia.length) body.cc = copia.map(email => ({ email }));
  const r = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': env.BREVO_API_KEY, 'Content-Type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error('Brevo ' + r.status + ': ' + (await r.text()).slice(0, 300));
  console.log('Enviado:', asunto, '→', para.join(', '), copia.length ? '(cc ' + copia.join(', ') + ')' : '');
}

/* ── Plantilla ── */
const marco = (titulo, cuerpo) => `<!doctype html><html><body style="margin:0;background:#F2EEE1;font-family:Arial,Helvetica,sans-serif;color:#1C1A17">
<div style="max-width:680px;margin:0 auto;padding:18px 12px">
 <div style="background:#1C1A17;color:#F2EEE1;padding:14px 18px;border-radius:8px 8px 0 0"><div style="font-size:11px;letter-spacing:.12em;color:#CDBE98">URUBÓ VILLAGE · DEPARTAMENTO DE COBRANZAS</div><div style="font-size:19px;font-weight:bold;margin-top:4px">${titulo}</div></div>
 <div style="background:#FBF9F3;border:1px solid #D5CAB2;border-top:0;border-radius:0 0 8px 8px;padding:16px 18px">${cuerpo}
  <p style="margin:18px 0 0"><a href="${APP}" style="display:inline-block;background:#2F4A34;color:#fff;text-decoration:none;padding:10px 16px;border-radius:6px;font-weight:bold;font-size:14px">Abrir el CRM de Cartera</a></p>
  <p style="margin:14px 0 0;font-size:11px;color:#6B6355">Correo automático de la Plataforma Comercial. Los mensajes para el cliente se arman desde la ficha (botón 💬).</p></div></div></body></html>`;
const seccion = (t, n, color) => `<h3 style="margin:18px 0 6px;font-size:14px;color:${color || '#1C1A17'}">${t} <span style="display:inline-block;background:${color || '#1C1A17'};color:#fff;border-radius:10px;padding:1px 8px;font-size:12px">${n}</span></h3>`;
const tabla = (cols, filas) => `<table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:13px"><tr>${cols.map(c => `<th style="text-align:left;padding:6px;border-bottom:1px solid #D5CAB2;font-size:11px;color:#6B6355;text-transform:uppercase">${c}</th>`).join('')}</tr>${filas.map(f => `<tr>${f.map(v => `<td style="padding:6px;border-bottom:1px solid #EFE9DC;vertical-align:top">${v}</td>`).join('')}</tr>`).join('')}</table>`;
const nada = t => `<p style="margin:4px 0;font-size:13px;color:#2F4A34">✓ ${t}</p>`;

/* ── Planes de pago (misma lógica que js/26-planes-pago.js) ── */
const isoDe = s => { const t = String(s || '').trim(); if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10); const m = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/.exec(t); return m ? `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };
const num = v => { const n = parseFloat(String(v ?? '').replace(/[^\d.,-]/g, '').replace(/,(?=\d{3}\b)/g, '').replace(',', '.')); return isFinite(n) ? n : 0; };
const cuotasDe = l => (Array.isArray(l) ? l : Object.values(l || {})).map(c => ({ concepto: String(c.concepto || c.detalle || 'Cuota'), fecha: isoDe(c.fecha), monto: num(c.monto) })).filter(c => c.fecha && c.monto > 0).sort((a, b) => a.fecha.localeCompare(b.fecha));
const fechaOrange = s => { const [d, m, y] = String(s || '').split('/'); return d && m && y ? Date.UTC(+y, +m - 1, +d) : 0; };

async function cobrosOrange() {
  const get = async op => { const r = await fetch(`${ORANGE}?op=${op}`); if (!r.ok) throw new Error(op + ' ' + r.status); const j = await r.json(); if (!j.success || !Array.isArray(j.data)) throw new Error(op + ' sin datos'); return j.data; };
  const cart = await get('GetCartera');
  const filas = cart.map(r => { const t = r.TipoPago === 'TERRENOS'; return { terreno: r.Terreno || '', cliente: r.NombreCliente || '', tipo: t ? 'Terreno' : 'Acción', monto: t ? (r.CobranzaTerreno || 0) : (r.CobranzaAccion || 0), f: fechaOrange(r.FechaDePago) }; }).filter(r => r.monto > 0);
  try { (await get('GetReservas')).filter(r => r.Estado === 'Concretado' && (r.MontoReserva || 0) > 0).forEach(r => filas.push({ terreno: r.Terreno || '', cliente: r.Cliente || '', tipo: 'Seña', monto: r.MontoReserva, f: fechaOrange(r.FechaPago) })); } catch (e) { console.log('GetReservas:', e.message); }
  return filas;
}

function evaluarPlanes(docs, store, vc, cobros) {
  const caida = d => Object.values(vc).some(v => /ca[ií]d|anulad/i.test(v.estadoVenta || '') && ((d.registroKey && v.registroKey === d.registroKey) || (terrNorm(d.terreno) && terrNorm(v.terreno) === terrNorm(d.terreno) && key(v.cliente) === key(d.cliente))));
  const planes = [];
  Object.entries(docs).forEach(([k, d]) => {
    const cT = cuotasDe(d.cuotas), cA = d.conAccion === 'SI' ? cuotasDe(d.cuotasAccion) : [];
    if (!cT.length && !cA.length) return;
    const aj = store['d_' + k] || {};
    if (aj.oculto || caida(d)) return;
    planes.push({ cliente: d.cliente || '—', terreno: d.terreno || '', fechaReserva: isoDe(d.fecha) || (d.ts ? new Date(d.ts).toISOString().slice(0, 10) : ''), cT, cA, celular: d.celular || '' });
  });
  Object.entries(store).forEach(([id, m]) => { if (id.startsWith('m_') && m.origen === 'manual' && !m.oculto) planes.push({ cliente: m.cliente || '—', terreno: m.terreno || '', fechaReserva: isoDe(m.fechaReserva), cT: cuotasDe(m.cuotas), cA: cuotasDe(m.cuotasAccion), celular: m.celular || '' }); });
  const porT = {}, porN = {};
  cobros.forEach(r => { (porT[terrNorm(r.terreno)] ||= []).push(r); (porN[key(r.cliente)] ||= []).push(r); });
  const limite = sumarDias(hoy, -GRACIA);
  return planes.map(p => {
    const tn = terrNorm(p.terreno);
    let filas = (tn && porT[tn]) || porN[key(p.cliente)] || [];
    const desde = p.fechaReserva ? Date.parse(p.fechaReserva + 'T00:00:00Z') - 30 * 864e5 : 0;
    filas = filas.filter(r => r.f >= desde);
    const pagT = filas.filter(r => r.tipo !== 'Acción').reduce((s, r) => s + r.monto, 0), pagA = filas.filter(r => r.tipo === 'Acción').reduce((s, r) => s + r.monto, 0);
    const rep = (cuotas, pagado) => { let resto = pagado; return cuotas.map(c => { const cub = Math.max(0, Math.min(c.monto, resto)); resto -= cub; return { ...c, falta: Math.max(0, c.monto - cub), pagada: cub >= c.monto - 0.5 }; }); };
    const cuotas = [...rep(p.cT, pagT), ...rep(p.cA, pagA)].sort((a, b) => a.fecha.localeCompare(b.fecha));
    const venc = cuotas.filter(c => !c.pagada && c.fecha <= limite);
    const prox = cuotas.find(c => !c.pagada && c.fecha > limite) || null;
    return { ...p, atraso: venc.reduce((s, c) => s + c.falta, 0), venc, prox, diasAtraso: venc[0] ? dias(venc[0].fecha, hoy) : 0 };
  });
}

/* ── 1) Resumen diario ── */
async function resumen(comps, clientes) {
  const pend = Object.entries(comps).map(([id, c]) => ({ id, ...c })).filter(c => (c.estado || 'Pendiente') === 'Pendiente' && c.fecha);
  const deHoy = pend.filter(c => c.fecha === hoy).sort((a, b) => (a.hora || '99').localeCompare(b.hora || '99'));
  const vencidos = pend.filter(c => c.fecha < hoy).sort((a, b) => a.fecha.localeCompare(b.fecha));
  const manana = pend.filter(c => c.fecha === sumarDias(hoy, 1));
  let planesHtml, nAtr = 0, nProx = 0;
  try {
    const [docs, store, vc, cobros] = await Promise.all([leer('documentos_reserva'), leer('cobcrm_planes'), leer('ventas_concretadas'), cobrosOrange()]);
    const pl = evaluarPlanes(docs, store, vc, cobros);
    const atr = pl.filter(p => p.atraso > 0.5).sort((a, b) => b.atraso - a.atraso);
    const prox = pl.filter(p => p.atraso <= 0.5 && p.prox && p.prox.fecha <= sumarDias(hoy, 3)).sort((a, b) => a.prox.fecha.localeCompare(b.prox.fecha));
    nAtr = atr.length; nProx = prox.length;
    planesHtml = seccion('Planes de pago atrasados (clientes nuevos)', atr.length, '#A33F27') + (atr.length ? tabla(['Cliente', 'Terreno', 'Atrasado', 'Desde'], atr.map(p => [`<b>${esc(p.cliente)}</b>${p.celular ? `<br><span style="color:#6B6355">${esc(p.celular)}</span>` : ''}`, esc(p.terreno), `<b style="color:#A33F27">${usd(p.atraso)}</b><br><span style="color:#6B6355">${p.venc.length} cuota${p.venc.length > 1 ? 's' : ''}</span>`, `${fc(p.venc[0].fecha)}<br><span style="color:#6B6355">${p.diasAtraso} días</span>`])) : nada('Ningún cliente nuevo atrasado con su plan.'))
      + seccion('Cuotas que vencen en los próximos 3 días', prox.length, '#8A6E3F') + (prox.length ? tabla(['Cliente', 'Terreno', 'Cuota', 'Vence'], prox.map(p => [`<b>${esc(p.cliente)}</b>${p.celular ? `<br><span style="color:#6B6355">${esc(p.celular)}</span>` : ''}`, esc(p.terreno), `${esc(p.prox.concepto)}<br>${usd(p.prox.falta)}`, `<b>${p.prox.fecha === hoy ? 'HOY' : fc(p.prox.fecha)}</b>`])) : nada('Ninguna cuota vence en estos días.'));
  } catch (e) {
    console.log('Planes de pago no disponibles:', e.message);
    planesHtml = `<p style="font-size:13px;color:#8A6E3F">No se pudieron revisar hoy los planes de pago (Orange no respondió). Revisalos en Cartera → Planes de pago.</p>`;
  }
  const filaComp = c => { const cl = clientes[c.clienteKey] || {}; return [`<b>${esc(c.hora || '—')}</b>`, `<b>${esc(c.cliente)}</b>${cl.telefono ? `<br><span style="color:#6B6355">${esc(cl.telefono)}</span>` : ''}`, `${esc(c.tipo || '')}${c.monto ? '<br>' + usd(c.monto) : ''}`, `${esc(c.responsable || '')}${c.nota ? `<br><span style="color:#6B6355">${esc(String(c.nota).slice(0, 120))}</span>` : ''}`]; };
  const cuerpo = `<p style="margin:0 0 6px;font-size:14px">Buen día. Esto es lo que hay que gestionar hoy, <b>${fc(hoy)}</b>.</p>`
    + seccion('Compromisos de hoy', deHoy.length, '#2F4A34') + (deHoy.length ? tabla(['Hora', 'Cliente', 'Compromiso', 'Responsable'], deHoy.map(filaComp)) : nada('No hay compromisos para hoy.'))
    + seccion('Compromisos vencidos sin resolver', vencidos.length, '#A33F27') + (vencidos.length ? tabla(['Fecha', 'Cliente', 'Compromiso', 'Responsable'], vencidos.map(c => { const f = filaComp(c); f[0] = `<b style="color:#A33F27">${fc(c.fecha)}</b><br><span style="color:#6B6355">hace ${dias(c.fecha, hoy)} d</span>`; return f; })) : nada('No hay compromisos vencidos.'))
    + planesHtml
    + (manana.length ? `<p style="margin:16px 0 0;font-size:13px;color:#6B6355">Mañana hay <b>${manana.length}</b> compromiso${manana.length > 1 ? 's' : ''} más.</p>` : '');
  const asunto = `Cobranza ${fc(hoy)}: ${deHoy.length} hoy · ${vencidos.length} vencidos · ${nAtr} planes atrasados${nProx ? ' · ' + nProx + ' cuotas por vencer' : ''}`;
  if (PRUEBA) await enviar('[PRUEBA] ' + asunto, marco('Resumen de cobranza del día', cuerpo), COPIA.length ? COPIA : PARA);
  else await enviar(asunto, marco('Resumen de cobranza del día', cuerpo), PARA, COPIA);
}

/* ── 2) Aviso antes de cada compromiso con hora ── */
async function avisos(comps, clientes) {
  const ahora = minutosBO();
  const lista = Object.entries(comps).map(([id, c]) => ({ id, ...c })).filter(c => (c.estado || 'Pendiente') === 'Pendiente' && c.fecha === hoy && /^\d{1,2}:\d{2}$/.test(c.hora || '') && !c.avisoCorreoTs)
    .filter(c => { const [h, m] = c.hora.split(':').map(Number); const falta = h * 60 + m - ahora; return falta <= 35 && falta >= -20; });
  for (const c of lista) {
    const cl = clientes[c.clienteKey] || {};
    const cuerpo = `<p style="margin:0 0 10px;font-size:15px">A las <b>${esc(c.hora)}</b> hay que gestionar a <b>${esc(c.cliente)}</b>.</p>`
      + tabla(['Dato', ''], [['Compromiso', esc(c.tipo || '')], ...(c.monto ? [['Monto', usd(c.monto)]] : []), ...(cl.telefono ? [['Teléfono', esc(cl.telefono)]] : []), ['Responsable', esc(c.responsable || '—')], ...(c.nota ? [['Nota', esc(c.nota)]] : [])]);
    await enviar(`⏰ ${c.hora} · ${c.cliente} · ${c.tipo || 'compromiso'}`, marco('Recordatorio de compromiso', cuerpo), PARA);
    await marcar('cobcrm_compromisos/' + c.id, { avisoCorreoTs: Date.now() });
  }
  if (!lista.length) console.log('Sin avisos para esta vuelta.');
}

/* ── Principal ── */
try {
  if (!PARA.length) throw new Error('Falta CORREO_PARA');
  token = await obtenerToken();
  const [comps, clientes] = await Promise.all([leer('cobcrm_compromisos'), leer('cobcrm_clientes')]);
  if (PRUEBA) { await resumen(comps, clientes); process.exit(0); }
  await avisos(comps, clientes);
  // el resumen sale una vez por día entre 07:30 y 10:00 (si GitHub se atrasa mucho, ese día no se manda tarde)
  if (minutosBO() >= 7 * 60 + 30 && minutosBO() < 10 * 60) {
    const ya = await leer('cobcrm_correo/resumen/' + hoy);
    if (!ya || !ya.ts) { await resumen(comps, clientes); await marcar('cobcrm_correo/resumen/' + hoy, { ts: Date.now() }); }
  }
  console.log('Listo', hoy, String(Math.floor(minutosBO() / 60)).padStart(2, '0') + ':' + String(minutosBO() % 60).padStart(2, '0'), 'hora Bolivia');
} catch (e) { console.error('ERROR:', e.message); process.exit(1); }
