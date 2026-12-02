const MARKOV_ESTADOS_BASE = [
  { id: "frio_seco", label: "Frío Seco", tempNivel: "Frío", humNivel: "Seco", color: "#5bc0de" },
  { id: "frio_moderado", label: "Frío Moderado", tempNivel: "Frío", humNivel: "Moderado", color: "#339af0" },
  { id: "frio_humedo", label: "Frío Húmedo", tempNivel: "Frío", humNivel: "Húmedo", color: "#1c7ed6" },
  { id: "templado_seco", label: "Templado Seco", tempNivel: "Templado", humNivel: "Seco", color: "#94d82d" },
  { id: "templado_moderado", label: "Templado Moderado", tempNivel: "Templado", humNivel: "Moderado", color: "#1f8a70" },
  { id: "templado_humedo", label: "Templado Húmedo", tempNivel: "Templado", humNivel: "Húmedo", color: "#0c8599" },
  { id: "calido_seco", label: "Cálido Seco", tempNivel: "Cálido", humNivel: "Seco", color: "#ff922b" },
  { id: "calido_moderado", label: "Cálido Moderado", tempNivel: "Cálido", humNivel: "Moderado", color: "#e4572e" },
  { id: "calido_humedo", label: "Cálido Húmedo", tempNivel: "Cálido", humNivel: "Húmedo", color: "#c92a2a" },
];

const MARKOV_UMBRALES_DEF = { t1: 15, t2: 22, h1: 45, h2: 70 };

function clasificarEstadoLocal(temperatura, humedad, umbrales = MARKOV_UMBRALES_DEF) {
  if (
    temperatura === null ||
    temperatura === undefined ||
    temperatura === "" ||
    humedad === null ||
    humedad === undefined ||
    humedad === ""
  ) {
    return null;
  }
  const t = Number(temperatura);
  const h = Number(humedad);
  if (!Number.isFinite(t) || !Number.isFinite(h)) return null;

  const u = umbrales || MARKOV_UMBRALES_DEF;
  const ti = t < u.t1 ? 0 : t <= u.t2 ? 1 : 2;
  const hi = h < u.h1 ? 0 : h <= u.h2 ? 1 : 2;
  const indice = ti * 3 + hi;
  return { indice, ...MARKOV_ESTADOS_BASE[indice] };
}

function badgeEstadoMarkov(estado) {
  if (!estado) return "–";
  const seguro = typeof esc === "function" ? esc(estado.label) : estado.label;
  return `<span class="mk-badge" style="background:${estado.color}">${seguro}</span>`;
}

function obtenerFranjaLocal(tsUtc, offsetMs = -5 * 3600 * 1000) {
  const h = new Date(tsUtc + (offsetMs || 0)).getUTCHours();
  return Math.min(3, Math.floor(h / 6));
}

function proyectarCentroidesLocal(vector, centroides) {
  let tEsp = 0;
  let hEsp = 0;
  for (let j = 0; j < vector.length; j++) {
    tEsp += vector[j] * centroides[j].tempMedia;
    hEsp += vector[j] * centroides[j].humMedia;
  }
  let varT = 0;
  let varH = 0;
  for (let j = 0; j < vector.length; j++) {
    const p = vector[j];
    const c = centroides[j];
    varT += p * (c.tempStd ** 2 + (c.tempMedia - tEsp) ** 2);
    varH += p * (c.humStd ** 2 + (c.humMedia - hEsp) ** 2);
  }
  const sT = Math.sqrt(varT);
  const sH = Math.sqrt(varH);
  const r2 = (x) => Math.round(x * 100) / 100;

  return {
    temperaturaEsperada: r2(tEsp),
    humedadEsperada: r2(hEsp),
    tempMinBanda: r2(tEsp - sT),
    tempMaxBanda: r2(tEsp + sT),
    humMinBanda: r2(Math.max(0, hEsp - sH)),
    humMaxBanda: r2(Math.min(100, hEsp + sH)),
  };
}

function simularTrayectoriaLocal(modelo, estadoId, horizonte = 12, tsBase = Date.now()) {
  if (!modelo?.estados?.length) return null;
  const idxInicial = modelo.estados.findIndex((e) => e.id === estadoId);
  if (idxInicial === -1) return null;

  const usarFranja = Boolean(modelo.config?.porFranja && modelo.matricesFranjas);
  const n = modelo.estados.length;
  let vector = Array(n).fill(0);
  vector[idxInicial] = 1;

  const pasos = [];
  for (let k = 1; k <= horizonte; k++) {
    const tsOrigen = tsBase + (k - 1) * modelo.config.pasoMs;
    const tsDestino = tsBase + k * modelo.config.pasoMs;
    let matrizPaso = modelo.matriz;
    let franja = null;

    if (usarFranja) {
      const fIdx = obtenerFranjaLocal(tsOrigen, modelo.config.offsetMs);
      matrizPaso = modelo.matricesFranjas[fIdx].matriz;
      const fDest = obtenerFranjaLocal(tsDestino, modelo.config.offsetMs);
      franja = modelo.matricesFranjas[fDest].id;
    }

    const sig = Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      if (vector[i] === 0) continue;
      for (let j = 0; j < n; j++) sig[j] += vector[i] * matrizPaso[i][j];
    }
    const suma = sig.reduce((s, v) => s + v, 0);
    vector = suma > 0 ? sig.map((v) => v / suma) : sig;

    const probsDetalladas = modelo.estados.map((est, j) => ({
      id: est.id,
      label: est.label,
      color: est.color,
      probabilidad: Math.round(vector[j] * 10000) / 10000,
    }));
    const topEstados = probsDetalladas
      .slice()
      .sort((a, b) => b.probabilidad - a.probabilidad)
      .slice(0, 3);

    const num = proyectarCentroidesLocal(vector, modelo.centroides);

    pasos.push({
      paso: k,
      timestamp: tsDestino,
      fecha: new Date(tsDestino).toISOString(),
      franja,
      estadoMasProbable: topEstados[0],
      topEstados,
      probabilidades: probsDetalladas,
      ...num,
    });
  }

  return { idxInicial, pasos, usarFranja };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    MARKOV_ESTADOS_BASE,
    MARKOV_UMBRALES_DEF,
    clasificarEstadoLocal,
    badgeEstadoMarkov,
    obtenerFranjaLocal,
    proyectarCentroidesLocal,
    simularTrayectoriaLocal,
  };
}
