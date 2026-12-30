import { dividir } from './dividir.js';
import { analizar, unir } from './video.js';
import { crearRodillo } from './rodar.js';

const $ = id => document.getElementById(id);
const nuevoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const seg = n => n.toFixed(1) + ' s';
const pref = {
  get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};

/* ---------- Guardado en el teléfono (IndexedDB) ---------- */
const abrirDB = new Promise((ok, mal) => {
  const r = indexedDB.open('teleprompter', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('guiones', { keyPath: 'id' }); r.result.createObjectStore('tomas'); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => mal(r.error);
});
const db = async (almacen, modo, fn) => {
  const tx = (await abrirDB).transaction(almacen, modo);
  const pedido = fn(tx.objectStore(almacen));
  return new Promise((ok, mal) => {
    tx.oncomplete = () => ok(pedido?.result);
    tx.onerror = tx.onabort = () => mal(tx.error);
  });
};
const guardarGuion = () => {
  guion.fecha = Date.now();
  return db('guiones', 'readwrite', s => s.put(guion)).catch(() => aviso('No se pudo guardar. Revisa el espacio del teléfono.'));
};
const leerToma = id => db('tomas', 'readonly', s => s.get(id));
const guardarToma = (id, blob) => db('tomas', 'readwrite', s => s.put(blob, id));
const borrarToma = id => db('tomas', 'readwrite', s => s.delete(id));

/* ---------- Avisos ---------- */
let avisoT;
function aviso(texto, accion, alTocar) {
  const a = $('aviso');
  a.textContent = texto;
  if (accion) {
    const b = document.createElement('button');
    b.textContent = accion;
    b.onclick = () => { a.classList.remove('on'); alTocar(); };
    a.append(b);
  }
  a.classList.add('on');
  clearTimeout(avisoT);
  avisoT = setTimeout(() => a.classList.remove('on'), accion ? 5000 : 2600);
}

/* ---------- Pantallas ---------- */
let guion = null;
let actual = 0;
function mostrar(id) {
  for (const p of ['inicio', 'guion', 'camara']) $(p).hidden = p !== id;
  scrollTo(0, 0);
}

async function verInicio() {
  mostrar('inicio');
  const todos = (await db('guiones', 'readonly', s => s.getAll())).sort((a, b) => b.fecha - a.fecha);
  $('guardados').hidden = !todos.length;
  $('lista').replaceChildren(...todos.map(g => {
    const li = document.createElement('li'), b = document.createElement('button');
    const t = document.createElement('b'), s = document.createElement('small');
    t.textContent = g.titulo;
    s.textContent = `${g.escenas.length} escenas, ${g.escenas.filter(e => e.toma).length} grabadas`;
    b.append(t, s);
    b.onclick = () => { guion = g; actual = 0; verGuion(); };
    li.append(b);
    return li;
  }));
}

$('pegar').value = pref.get('borrador', '');
$('pegar').oninput = e => pref.set('borrador', e.target.value);
$('crear').onclick = () => crear(dividir($('pegar').value));
$('corrido').onclick = () => crear([$('pegar').value.replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim()].filter(Boolean));
async function crear(textos) {
  if (!textos.length) return aviso('Pega primero tu guion.');
  const palabras = textos[0].split(/\s+/);
  guion = {
    id: nuevoId(),
    titulo: palabras.slice(0, 6).join(' ') + (palabras.length > 6 ? '…' : ''),
    escenas: textos.map(texto => ({ id: nuevoId(), texto, toma: null })),
  };
  actual = 0;
  await guardarGuion();
  navigator.storage?.persist?.().catch(() => {});
  $('pegar').value = '';
  pref.set('borrador', '');
  verGuion();
}

/* ---------- Escenas ---------- */
let urls = [];
let versionFinal = null; // { file, url }
let archivosSueltos = null;
let trabajo = null;      // AbortController mientras se arma el video
const alto = t => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; };

function limpiarFinal() {
  trabajo?.abort();
  if (versionFinal) URL.revokeObjectURL(versionFinal.url);
  versionFinal = null;
  $('final').removeAttribute('src');
  $('resultado').hidden = true;
}
function botones() {
  const n = guion.escenas.filter(e => e.toma).length;
  $('hacer').disabled = !n || !!trabajo;
  $('sueltas').hidden = !n;
}

async function verGuion(irA) {
  mostrar('guion');
  $('titulo').value = guion.titulo;
  await pintarEscenas();
  if (irA != null) $('escenas').children[irA]?.scrollIntoView({ block: 'center' });
}

async function pintarEscenas() {
  const g = guion;
  archivosSueltos = null;
  $('sueltas').textContent = 'Guardar escenas por separado';
  const tarjetas = await Promise.all(g.escenas.map(tarjeta));
  if (g !== guion) return;
  urls.forEach(URL.revokeObjectURL);
  urls = tarjetas.map(t => t.url).filter(Boolean);
  $('escenas').replaceChildren(...tarjetas.map(t => t.el));
  document.querySelectorAll('.escena textarea').forEach(alto);
  botones();
}

const boton = (texto, clase, fn) => {
  const b = document.createElement('button');
  b.textContent = texto; b.className = clase; b.onclick = fn;
  return b;
};

async function tarjeta(e, i) {
  const el = document.createElement('article');
  el.className = 'escena';
  const cab = document.createElement('header'), n = document.createElement('strong'), estado = document.createElement('small');
  n.textContent = `Escena ${i + 1}`;
  estado.textContent = e.toma ? `Grabada, ${seg(e.toma.dur)}` : 'Sin grabar';
  if (e.toma) estado.className = 'lista';
  cab.append(n, estado);
  const t = document.createElement('textarea');
  t.value = e.texto; t.rows = 1; t.setAttribute('aria-label', `Texto de la escena ${i + 1}`);
  t.oninput = () => { alto(t); e.texto = t.value; };
  t.onchange = guardarGuion;
  el.append(cab, t);

  let url;
  const acciones = document.createElement('div');
  acciones.className = 'acciones';
  const blob = e.toma && await leerToma(e.id);
  if (blob) {
    url = URL.createObjectURL(blob);
    const v = document.createElement('video');
    v.playsInline = true; v.preload = 'metadata'; v.src = url + '#t=' + (e.toma.ini + 0.05);
    const info = document.createElement('small'), doble = document.createElement('div');
    doble.className = 'doble';
    const [a, b] = ['ini', 'fin'].map(k => {
      const r = document.createElement('input');
      Object.assign(r, { type: 'range', min: 0, max: e.toma.dur, step: 0.05, value: e.toma[k] });
      r.setAttribute('aria-label', k === 'ini' ? 'Inicio' : 'Final');
      r.oninput = () => {
        if (k === 'ini') r.value = e.toma.ini = Math.max(0, Math.min(+r.value, e.toma.fin - 0.3));
        else r.value = e.toma.fin = Math.min(e.toma.dur, Math.max(+r.value, e.toma.ini + 0.3));
        v.pause(); v.currentTime = e.toma[k];
        pintar();
      };
      r.onchange = () => { limpiarFinal(); botones(); guardarGuion(); };
      return r;
    });
    const pintar = () => {
      doble.style.setProperty('--a', e.toma.ini / e.toma.dur * 100 + '%');
      doble.style.setProperty('--b', e.toma.fin / e.toma.dur * 100 + '%');
      info.textContent = `Se usa de ${seg(e.toma.ini)} a ${seg(e.toma.fin)}. El silencio del inicio y del final se recorta solo.`;
    };
    pintar();
    doble.append(a, b);
    const ver = boton('Ver parte', 'gris', () => {
      if (!v.paused) return v.pause();
      v.currentTime = e.toma.ini; v.play();
    });
    v.onplay = () => { ver.textContent = 'Parar'; };
    v.onpause = () => { ver.textContent = 'Ver parte'; };
    v.ontimeupdate = () => { if (!v.paused && v.currentTime >= e.toma.fin) v.pause(); };
    el.append(v, doble, info);
    acciones.append(ver);
  }
  acciones.append(boton(blob ? 'Grabar otra vez' : 'Grabar', blob ? 'gris' : 'negro', () => { actual = i; abrirCamara(); }));
  if (guion.escenas.length > 1) acciones.append(boton('Quitar', 'quitar', async () => {
    if (e.toma && !confirm(`¿Quitar la escena ${i + 1} y borrar su toma?`)) return;
    guion.escenas.splice(guion.escenas.indexOf(e), 1);
    limpiarFinal();
    await guardarGuion();
    await borrarToma(e.id);
    pintarEscenas();
  }));
  el.append(acciones);
  return { el, url };
}

$('volver').onclick = () => { limpiarFinal(); verInicio(); };
$('titulo').onchange = e => { guion.titulo = e.target.value.trim() || 'Sin título'; guardarGuion(); };
$('agregar').onclick = async () => {
  guion.escenas.push({ id: nuevoId(), texto: '', toma: null });
  await guardarGuion();
  await pintarEscenas();
  $('escenas').lastElementChild.querySelector('textarea').focus();
};
$('borrar').onclick = async () => {
  if (!confirm('¿Borrar este guion y todas sus tomas? No se puede deshacer.')) return;
  limpiarFinal();
  await Promise.all(guion.escenas.map(e => borrarToma(e.id)));
  await db('guiones', 'readwrite', s => s.delete(guion.id));
  verInicio();
};
function ponerTamano(t) {
  $('camara').dataset.tam = t;
  document.querySelectorAll('.tamano button').forEach(b => b.setAttribute('aria-pressed', b.dataset.tam === t));
}
document.querySelectorAll('.tamano button').forEach(b => b.onclick = () => { pref.set('letra', b.dataset.tam); ponerTamano(b.dataset.tam); });
ponerTamano(pref.get('letra', 'm'));

/* ---------- Pantalla siempre encendida ---------- */
let candado = null;
const despierta = async () => { try { candado = await navigator.wakeLock?.request('screen'); } catch {} };
const dormir = () => { candado?.release().catch(() => {}); candado = null; };

/* ---------- Pantalla completa ---------- */
const comoApp = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const esCelular = matchMedia('(pointer: coarse)').matches;
// Android quita las barras al abrir la cámara. El iPhone no lo permite en Safari: ahí hace falta entrar desde el ícono.
const llenar = () => { if (esCelular && !comoApp) document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {}); };
const vaciar = () => { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };
$('instalar').hidden = comoApp || !/iPhone/.test(navigator.userAgent);

/* ---------- Cámara ---------- */
let flujo = null, lado = pref.get('lado', 'user'), fps = +pref.get('fps', 60), res = pref.get('res', '1k');

const rodillo = crearRodillo($('ventana'), $('texto'), estado => {
  const pausa = estado === 'pausa' && !!grabadora;
  $('camara').classList.toggle('pausado', pausa);
  $('numero').textContent = pausa ? 'En pausa, toca para seguir' : etiqueta();
  // Al terminar un ensayo vuelve solo al principio.
  if (estado === 'fin' && !grabadora) setTimeout(() => { if (!grabadora && !rodillo.corriendo) rodillo.inicio(); }, 900);
});
const etiqueta = () => `Escena ${actual + 1}${guion?.escenas[actual]?.toma ? ' ✓' : ''}`;
let ritmo = +pref.get('ritmo', 140);
function ponerRitmo(n) {
  ritmo = Math.min(240, Math.max(70, n));
  pref.set('ritmo', ritmo);
  $('ritmo').textContent = ritmo;
  rodillo.velocidad(ritmo);
}
ponerRitmo(ritmo);
$('lento').onclick = () => ponerRitmo(ritmo - 10);
$('rapido').onclick = () => ponerRitmo(ritmo + 10);
$('ventana').onkeydown = e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); rodillo.corriendo ? rodillo.parar() : rodillo.arrancar(); } };
addEventListener('resize', () => { if (!$('camara').hidden) rodillo.medir(); });

let grabadora = null, reloj = null, turno = 0;
const LADOS = { '1k': [1920, 1080], '4k': [3840, 2160] };

function apagar() {
  turno++;
  flujo?.getTracks().forEach(t => { t.onended = null; t.stop(); });
  flujo = null;
  $('vista').srcObject = null;
}

async function encender(pidio) {
  apagar();
  const mio = turno;
  $('error').hidden = true;
  $('rec').disabled = true;
  try {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw { name: 'SinSoporte' };
    const [w, h] = LADOS[res];
    const nuevo = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: lado, width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: fps } },
      // Sin filtros de llamada: así se respeta el sonido del micrófono externo.
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    if (mio !== turno) return nuevo.getTracks().forEach(t => t.stop());
    flujo = nuevo;
    const [pista] = flujo.getVideoTracks(), [mic] = flujo.getAudioTracks(), s = pista.getSettings();
    pista.onended = () => { if (!document.hidden) fallo({ name: 'Interrumpida' }); };
    const vista = $('vista');
    vista.srcObject = flujo;
    vista.classList.toggle('espejo', lado === 'user');
    vista.play().catch(() => {});
    const corto = Math.min(s.width || 0, s.height || 0);
    const fpsReal = Math.round(s.frameRate || fps);
    $('fps').firstChild.textContent = fpsReal;
    $('res').firstChild.textContent = corto >= 2000 ? '4k' : corto >= 1000 ? '1k' : corto || res;
    if (pidio === 'res' && res === '4k' && corto < 2000) { res = '1k'; pref.set('res', res); aviso('Esta cámara no da 4K en el navegador.'); }
    else if (pidio === 'fps' && fps === 60 && fpsReal < 50) { fps = 30; pref.set('fps', fps); aviso('Esta cámara no da 60 FPS con esa resolución.'); }
    else if (pidio === 'abrir' && mic?.label) aviso('Micrófono: ' + mic.label);
    $('rec').disabled = false;
  } catch (err) {
    if (mio === turno) fallo(err);
  }
}

function fallo(err) {
  apagar();
  const m = {
    NotAllowedError: 'Falta el permiso de cámara y micrófono. Actívalo en los ajustes del navegador para esta página y toca Reintentar.',
    NotFoundError: 'No encontré cámara o micrófono en este dispositivo.',
    NotReadableError: 'Otra aplicación está usando la cámara. Ciérrala y toca Reintentar.',
    SinSoporte: 'Este navegador no permite grabar aquí. Abre el enlace en Safari (iPhone) o Chrome (Android).',
    Interrumpida: 'La cámara se interrumpió.',
  };
  $('error').querySelector('p').textContent = m[err?.name] || 'No se pudo abrir la cámara. Toca Reintentar.';
  $('error').hidden = false;
}

function abrirCamara() {
  limpiarFinal();
  document.querySelectorAll('.escena video').forEach(v => v.pause());
  llenar();
  mostrar('camara');
  $('texto').dataset.de = '';
  pintarCamara();
  despierta();
  encender('abrir');
}
function pintarCamara() {
  const e = guion.escenas[actual];
  $('numero').textContent = etiqueta();
  if ($('texto').dataset.de !== e.id + e.texto) { rodillo.poner(e.texto); $('texto').dataset.de = e.id + e.texto; }
  $('camara').classList.remove('pausado');
  $('ant').disabled = actual === 0;
  $('sig').disabled = actual === guion.escenas.length - 1;
  $('ver').disabled = !e.toma;
}
function salirCamara() { rodillo.inicio(); apagar(); dormir(); vaciar(); verGuion(actual); }

$('abrir').onclick = () => {
  const falta = guion.escenas.findIndex(e => !e.toma);
  if (falta >= 0) actual = falta;
  actual = Math.min(actual, guion.escenas.length - 1);
  abrirCamara();
};
$('ant').onclick = () => { actual--; pintarCamara(); };
$('sig').onclick = () => { actual++; pintarCamara(); };
$('salir').onclick = $('errorSalir').onclick = salirCamara;
$('reintentar').onclick = () => encender();
$('girar').onclick = () => { lado = lado === 'user' ? 'environment' : 'user'; pref.set('lado', lado); encender(); };
$('fps').onclick = () => { fps = fps === 60 ? 30 : 60; pref.set('fps', fps); encender('fps'); };
$('res').onclick = () => { res = res === '1k' ? '4k' : '1k'; pref.set('res', res); encender('res'); };
const ponerGuia = si => $('camara').classList.toggle('sinGuia', !si);
ponerGuia(pref.get('verGuia', '0') === '1');
$('ojo').onclick = () => { const si = $('camara').classList.contains('sinGuia'); pref.set('verGuia', si ? '1' : '0'); ponerGuia(si); };

let urlRepro;
$('ver').onclick = async () => {
  const blob = await leerToma(guion.escenas[actual].id);
  if (!blob) return;
  const v = $('repro').querySelector('video');
  v.src = urlRepro = URL.createObjectURL(blob);
  $('repro').hidden = false;
  v.play().catch(() => {});
};
$('cerrarRepro').onclick = () => {
  const v = $('repro').querySelector('video');
  v.pause(); v.removeAttribute('src'); v.load();
  URL.revokeObjectURL(urlRepro);
  $('repro').hidden = true;
  if (!flujo) encender();
};

/* ---------- Grabar ---------- */
const esApple = /iPhone|iPad|Macintosh/.test(navigator.userAgent) && !/Chrome|Firefox/.test(navigator.userAgent);
const formato = () => (esApple ? ['video/mp4'] : [
  'video/mp4;codecs=avc1.640033,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1.42E01E,opus', 'video/mp4', 'video/webm',
]).find(t => MediaRecorder.isTypeSupported(t));

$('rec').onclick = () => {
  if (grabadora) { if (Date.now() - grabadora.inicio > 400) grabadora.stop(); return; }
  if (!flujo) return;
  const escena = guion.escenas[actual], s = flujo.getVideoTracks()[0].getSettings();
  const cuatroK = Math.min(s.width || 0, s.height || 0) >= 2000, tipo = formato(), partes = [];
  let r;
  try {
    r = new MediaRecorder(flujo, {
      ...(tipo && { mimeType: tipo }),
      videoBitsPerSecond: (cuatroK ? 35e6 : 10e6) * (s.frameRate > 45 ? 1.3 : 1),
      audioBitsPerSecond: 192000,
    });
    r.ondataavailable = e => { if (e.data.size) partes.push(e.data); };
    r.onstop = () => terminar(escena, new Blob(partes, { type: (r.mimeType || tipo || 'video/mp4').split(';')[0] }), (Date.now() - r.inicio) / 1000);
    r.start();
  } catch { return aviso('No se pudo empezar a grabar. Toca otra vez.'); }
  r.inicio = Date.now();
  grabadora = r;
  $('camara').classList.add('grabando');
  rodillo.inicio();
  rodillo.arrancar(0.5); // medio segundo para tomar aire
  $('rec').setAttribute('aria-label', 'Parar');
  const cuenta = $('rec').firstChild;
  cuenta.textContent = 0;
  reloj = setInterval(() => { cuenta.textContent = Math.floor((Date.now() - r.inicio) / 1000); }, 200);
};

async function terminar(escena, blob, dur) {
  clearInterval(reloj);
  grabadora = null;
  rodillo.inicio();
  $('camara').classList.remove('grabando', 'pausado');
  $('rec').setAttribute('aria-label', 'Grabar');
  $('rec').firstChild.textContent = '';
  if (!blob.size) return aviso('La toma salió vacía. Graba otra vez.');
  const g = guion, previa = escena.toma, previoBlob = previa && await leerToma(escena.id);
  try { await guardarToma(escena.id, blob); }
  catch { return aviso('No hay espacio para guardar la toma. Libera espacio en el teléfono.'); }
  const toma = escena.toma = { dur, ini: 0, fin: dur };
  await guardarGuion();
  if (!$('camara').hidden) pintarCamara();
  if (previoBlob) aviso('Toma reemplazada.', 'Deshacer', async () => {
    await guardarToma(escena.id, previoBlob);
    escena.toma = previa;
    await guardarGuion();
    if (!$('camara').hidden) pintarCamara(); else pintarEscenas();
  });
  // Recorte automático del silencio, sin frenar la grabación de la siguiente escena.
  const corte = await analizar(blob).catch(() => null);
  if (corte && escena.toma === toma) {
    Object.assign(toma, corte);
    if (g === guion) { await guardarGuion(); if (!$('guion').hidden) pintarEscenas(); }
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (grabadora) grabadora.stop(); return; }
  if (trabajo) return despierta();
  if ($('camara').hidden) return;
  despierta();
  const pista = flujo?.getVideoTracks()[0];
  if ($('error').hidden && (!pista || pista.readyState === 'ended' || pista.muted)) encender();
});

/* ---------- Video final ---------- */
const nombre = () => guion.titulo.normalize('NFD').replace(/[^\w ]/g, '').trim().replace(/\s+/g, '-').toLowerCase().slice(0, 40) || 'video';

async function entregar(archivos) {
  if (navigator.canShare?.({ files: archivos })) {
    try { await navigator.share({ files: archivos }); }
    catch (e) { if (e.name !== 'AbortError') aviso('No se pudo abrir el menú para guardar. Toca otra vez.'); }
    return;
  }
  for (const f of archivos) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f); a.download = f.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
}

$('hacer').onclick = async () => {
  limpiarFinal();
  const control = trabajo = new AbortController();
  botones();
  $('resultado').hidden = false;
  $('final').hidden = $('guardarFinal').hidden = true;
  $('cancelar').hidden = $('progreso').hidden = false;
  const avance = p => { $('progreso').value = p; $('resTitulo').textContent = `Haciendo tu video, ${Math.floor(p * 100)}%`; };
  avance(0);
  $('resultado').scrollIntoView({ block: 'center' });
  despierta();
  try {
    const clips = [];
    for (const e of guion.escenas) if (e.toma) clips.push({ blob: await leerToma(e.id), ini: e.toma.ini, fin: e.toma.fin });
    const video = await unir(clips.filter(c => c.blob), avance, control.signal);
    if (control.signal.aborted) return;
    const file = new File([video], nombre() + '.mp4', { type: 'video/mp4' });
    versionFinal = { file, url: URL.createObjectURL(file) };
    $('final').src = versionFinal.url;
    $('final').hidden = $('guardarFinal').hidden = false;
    $('resTitulo').textContent = 'Tu video está listo';
    $('guardarFinal').scrollIntoView({ block: 'center' });
  } catch (e) {
    if (control.signal.aborted) return;
    console.error(e);
    $('resTitulo').textContent = 'No se pudo unir el video en este teléfono. Tus tomas están a salvo: usa “Guardar escenas por separado”.';
  } finally {
    if (trabajo === control) { trabajo = null; $('cancelar').hidden = $('progreso').hidden = true; if ($('camara').hidden) dormir(); }
    if (guion) botones();
  }
};
$('cancelar').onclick = () => { limpiarFinal(); trabajo = null; dormir(); botones(); };
$('guardarFinal').onclick = () => versionFinal && entregar([versionFinal.file]);

$('sueltas').onclick = async () => {
  const b = $('sueltas');
  // iOS solo abre el menú justo después de un toque: si leer las tomas tarda, el segundo toque lo abre.
  if (!archivosSueltos) {
    archivosSueltos = [];
    for (const [i, e] of guion.escenas.entries()) {
      const t = e.toma && await leerToma(e.id);
      if (t) archivosSueltos.push(new File([t], `${nombre()}-escena-${i + 1}.${t.type.includes('webm') ? 'webm' : 'mp4'}`, { type: t.type }));
    }
    if (navigator.userActivation && !navigator.userActivation.isActive) { b.textContent = 'Listo, toca para guardar'; return; }
  }
  const f = archivosSueltos;
  archivosSueltos = null;
  b.textContent = 'Guardar escenas por separado';
  entregar(f);
};

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
verInicio();
