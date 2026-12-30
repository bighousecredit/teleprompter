// Mueve el texto como un teleprompter dentro de una ventana de tres renglones.
// El avance se mide en letras y pausas, no en pixeles: así un renglón corto o un
// párrafo largo se leen al mismo ritmo.
const POR_PALABRA = 6.3; // letras + espacio + puntuación promedio en español
const peso = p => p.length + 1 + (/[.!?…]["”»)]?$/.test(p) ? 4 : /[,;:]$/.test(p) ? 2 : 0);

export function crearRodillo(ventana, texto, alCambiar) {
  let renglones = [], total = 0, alto = 1; // renglón: { y, ini, fin }
  let u = 0, ritmo = 140, corre = false, espera = 0, cuadro = 0, antes = 0;

  const maximo = () => (renglones.at(-1)?.y ?? 0);
  // El renglón que se lee pasa del segundo lugar al primero, siempre junto al lente.
  const posicion = () => {
    const i = Math.max(0, renglones.findIndex(r => u < r.fin));
    const r = u >= total ? renglones.at(-1) : renglones[i];
    if (!r) return 0;
    const f = Math.min(1, (u - r.ini) / (r.fin - r.ini));
    return Math.min(maximo(), Math.max(0, r.y + (f - 1) * alto));
  };
  const pintar = () => { texto.style.transform = `translate3d(0,${-posicion()}px,0)`; };

  function medir() {
    const lineas = [];
    let suma = 0;
    for (const s of texto.children) {
      const y = s.offsetTop, w = peso(s.textContent);
      if (!lineas.length || y > lineas.at(-1).y + 2) lineas.push({ y, ini: suma, fin: suma });
      suma += w;
      lineas.at(-1).fin = suma;
    }
    renglones = lineas;
    total = suma;
    alto = parseFloat(getComputedStyle(texto).lineHeight) || 26;
    pintar();
  }
  function paso(t) {
    if (!corre) return;
    const dt = Math.min(0.1, (t - antes) / 1000);
    antes = t;
    if (espera > 0) espera -= dt;
    else u += ritmo / 60 * POR_PALABRA * dt;
    pintar();
    if (u >= total) { u = total; corre = false; alCambiar('fin'); return; }
    cuadro = requestAnimationFrame(paso);
  }
  const api = {
    poner(cadena) {
      api.parar();
      texto.replaceChildren(...cadena.trim().split(/(\s+)/).map(p => {
        if (!p.trim()) return document.createTextNode(p.includes('\n') ? '\n' : ' ');
        const s = document.createElement('span');
        s.textContent = p;
        return s;
      }));
      u = 0;
      medir();
    },
    medir,
    velocidad(n) { ritmo = n; },
    arrancar(retraso = 0) {
      if (corre || !total) return;
      if (u >= total) u = 0;
      corre = true; espera = retraso; antes = performance.now();
      cuadro = requestAnimationFrame(paso);
      alCambiar('corre');
    },
    parar() { if (corre) { corre = false; cancelAnimationFrame(cuadro); alCambiar('pausa'); } },
    inicio() { api.parar(); u = 0; pintar(); },
    get corriendo() { return corre; },
  };

  // Tocar: arranca o pausa. Arrastrar: mueve el texto a mano.
  let dedo = null;
  const mover = dy => {
    const p = Math.min(maximo(), Math.max(0, posicion() + dy)) + alto;
    const r = renglones.findLast(r => r.y <= p) ?? renglones[0];
    if (!r) return;
    u = Math.min(total, r.ini + Math.min(1, (p - r.y) / alto) * (r.fin - r.ini));
    pintar();
  };
  ventana.addEventListener('pointerdown', e => { dedo = { y: e.clientY, x: 0 }; ventana.setPointerCapture(e.pointerId); });
  ventana.addEventListener('pointermove', e => {
    if (!dedo) return;
    const dy = dedo.y - e.clientY;
    dedo.x += Math.abs(dy);
    if (dedo.x > 8) mover(dy);
    dedo.y = e.clientY;
  });
  ventana.addEventListener('pointerup', () => {
    if (dedo && dedo.x <= 8) corre ? api.parar() : api.arrancar();
    dedo = null;
  });
  ventana.addEventListener('pointercancel', () => { dedo = null; });
  return api;
}
