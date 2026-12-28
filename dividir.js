// Convierte un guion pegado en escenas cortas que caben en el panel de la cámara.
const MAX = 24; // palabras por escena
const palabras = t => t.split(/\s+/).filter(Boolean).length;
const limpiar = t => t.replace(/\s+/g, ' ').trim();
const ETIQUETA = /^\s*(?:escena|scene)\s*\d+\s*[:.\-–—)]?\s*/i;

function porFrases(texto) {
  const frases = texto.split(/(?<=[.!?…]["”»)]?)\s+(?=[\p{Lu}\d¿¡"“«])/u);
  const salida = [];
  for (const f of frases) {
    const ultima = salida.at(-1);
    if (ultima && palabras(ultima) + palabras(f) <= MAX) salida[salida.length - 1] = ultima + ' ' + f;
    else salida.push(f);
  }
  return salida;
}

export function dividir(bruto) {
  const texto = bruto.replace(/\r\n?/g, '\n').trim();
  if (!texto) return [];
  // "Escena 2" al inicio de una línea siempre abre una escena nueva.
  const marcado = texto.replace(/\n(?=\s*(?:escena|scene)\s*\d+)/gi, '\n\n');
  let bloques = marcado.split(/\n\s*\n/);
  if (bloques.length === 1) {
    const lineas = texto.split('\n').filter(l => l.trim());
    const cerradas = lineas.filter(l => /[.!?…:]["”»)]?\s*$/.test(l)).length;
    if (lineas.length > 1 && cerradas >= lineas.length * 0.7) bloques = lineas;
  }
  bloques = bloques.map(b => limpiar(b.replace(ETIQUETA, ''))).filter(Boolean);
  // Los cortes hechos a mano se respetan; solo se parte lo que no cabría en pantalla.
  return bloques.flatMap(b => (bloques.length > 1 && palabras(b) <= MAX * 1.8 ? [b] : porFrases(b)));
}
