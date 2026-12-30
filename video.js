// Recorte de silencios y unión de las tomas en un solo MP4. Todo ocurre en el teléfono.
const HZ = 48000;
let libreria;
const cargar = () => (libreria ??= import('mediabunny'));

async function abrir(blob) {
  const M = await cargar();
  const input = new M.Input({ source: new M.BlobSource(blob), formats: M.ALL_FORMATS });
  return { M, input };
}

// Audio completo de una toma, alineado con el segundo 0 del video.
async function leerAudio(blob) {
  const { M, input } = await abrir(blob);
  const pista = await input.getPrimaryAudioTrack();
  if (!pista) return null;
  if (await pista.canDecode().catch(() => false)) {
    const trozos = [];
    for await (const t of new M.AudioBufferSink(pista).buffers()) trozos.push(t);
    if (!trozos.length) return null;
    const { sampleRate, numberOfChannels } = trozos[0].buffer;
    const fin = trozos.at(-1);
    const todo = new AudioBuffer({ sampleRate, numberOfChannels, length: Math.ceil((fin.timestamp + fin.buffer.duration) * sampleRate) + 1 });
    for (const t of trozos) {
      const pos = Math.round(t.timestamp * sampleRate);
      for (let c = 0; c < numberOfChannels; c++) {
        const datos = t.buffer.getChannelData(Math.min(c, t.buffer.numberOfChannels - 1));
        if (pos >= 0) todo.copyToChannel(datos.subarray(0, Math.max(0, todo.length - pos)), c, pos);
        else todo.copyToChannel(datos.subarray(-pos), c, 0);
      }
    }
    return todo;
  }
  return new OfflineAudioContext(1, 1, HZ).decodeAudioData(await blob.arrayBuffer());
}

export async function analizar(blob) {
  const { input } = await abrir(blob);
  const dur = await input.computeDuration();
  const corte = { dur, ini: 0, fin: dur };
  const audio = await leerAudio(blob).catch(() => null);
  if (!audio) return corte;
  const datos = audio.getChannelData(0), paso = Math.round(audio.sampleRate * 0.02), nivel = [];
  for (let i = 0; i + paso <= datos.length; i += paso) {
    let s = 0;
    for (let j = i; j < i + paso; j++) s += datos[j] * datos[j];
    nivel.push(Math.sqrt(s / paso));
  }
  const orden = [...nivel].sort((a, b) => a - b);
  const ruido = orden[Math.floor(orden.length * 0.1)] || 0, voz = orden[Math.floor(orden.length * 0.95)] || 0;
  if (voz < 0.003 || voz < ruido * 3) return corte; // no se distingue la voz: no recortar
  const umbral = ruido + (voz - ruido) * 0.12;
  const suena = i => nivel[i] > umbral && nivel[i + 1] > umbral; // dos seguidos: ignora clics
  let a = 0, b = nivel.length - 2;
  while (a < b && !suena(a)) a++;
  while (b > a && !suena(b)) b--;
  const ini = Math.max(0, a * 0.02 - 0.15), fin = Math.min(dur, (b + 2) * 0.02 + 0.25);
  return fin - ini >= 0.3 ? { dur, ini, fin } : corte;
}

export async function unir(clips, avance, signal) {
  const M = await cargar();
  const alto = n => Math.round(n / 2) * 2;
  const abiertos = [];
  for (const c of clips) {
    const { input } = await abrir(c.blob);
    const pista = await input.getPrimaryVideoTrack();
    if (!pista) throw new Error('Toma sin video');
    abiertos.push({ ...c, pista, w: await pista.getDisplayWidth(), h: await pista.getDisplayHeight() });
  }
  const w = alto(abiertos[0].w), h = alto(abiertos[0].h);
  const bitrate = Math.min(w, h) >= 2000 ? 40e6 : 12e6;
  const codec = (await M.canEncodeVideo('avc', { width: w, height: h, bitrate })) ? 'avc' : 'hevc';
  if (!(await M.canEncodeAudio('aac'))) (await import('./lib/aac-encoder.js')).registerAacEncoder();

  const lienzo = document.createElement('canvas');
  lienzo.width = w; lienzo.height = h;
  const ctx = lienzo.getContext('2d', { alpha: false });
  const output = new M.Output({ format: new M.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new M.BufferTarget() });
  const video = new M.CanvasSource(lienzo, { codec, bitrate, keyFrameInterval: 2 });
  const audio = new M.AudioBufferSource({ codec: 'aac', bitrate: 192000 });
  output.addVideoTrack(video);
  output.addAudioTrack(audio);
  await output.start();

  const total = clips.reduce((s, c) => s + c.fin - c.ini, 0);
  let base = 0;
  try {
    for (const c of abiertos) {
      signal.throwIfAborted();
      const muestras = Math.round((c.fin - c.ini) * HZ), dur = muestras / HZ;
      const mezcla = new OfflineAudioContext(2, muestras, HZ);
      const sonido = await leerAudio(c.blob);
      if (sonido) {
        const s = mezcla.createBufferSource(), g = mezcla.createGain();
        s.buffer = sonido;
        // Entrada y salida de 10 ms para que no se oiga un clic en cada corte.
        g.gain.setValueAtTime(0, 0); g.gain.linearRampToValueAtTime(1, 0.01);
        g.gain.setValueAtTime(1, Math.max(0.01, dur - 0.01)); g.gain.linearRampToValueAtTime(0, dur);
        s.connect(g).connect(mezcla.destination);
        s.start(0, c.ini, dur);
      }
      await audio.add(await mezcla.startRendering());

      let previo = -1;
      for await (const cuadro of new M.VideoSampleSink(c.pista).samples(c.ini, c.fin)) {
        try {
          signal.throwIfAborted();
          const t = previo < 0 ? 0 : cuadro.timestamp - c.ini;
          if (t <= previo || t >= dur) continue;
          cuadro.drawWithFit(ctx, { fit: 'cover' });
          await video.add(base + t, Math.min(cuadro.duration || 1 / 30, dur - t));
          previo = t;
          avance(Math.min(0.99, (base + t) / total));
        } finally { cuadro.close(); }
      }
      base += dur;
    }
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  }
  avance(1);
  return new Blob([output.target.buffer], { type: 'video/mp4' });
}
