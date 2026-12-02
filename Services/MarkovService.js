const ESTADOS_COMPUESTOS = [
  {
    id: "frio_seco",
    label: "Frío Seco",
    tempNivel: "Frío",
    humNivel: "Seco",
    fila: 0,
    col: 0,
    color: "#5bc0de",
  },
  {
    id: "frio_moderado",
    label: "Frío Moderado",
    tempNivel: "Frío",
    humNivel: "Moderado",
    fila: 0,
    col: 1,
    color: "#339af0",
  },
  {
    id: "frio_humedo",
    label: "Frío Húmedo",
    tempNivel: "Frío",
    humNivel: "Húmedo",
    fila: 0,
    col: 2,
    color: "#1c7ed6",
  },
  {
    id: "templado_seco",
    label: "Templado Seco",
    tempNivel: "Templado",
    humNivel: "Seco",
    fila: 1,
    col: 0,
    color: "#94d82d",
  },
  {
    id: "templado_moderado",
    label: "Templado Moderado",
    tempNivel: "Templado",
    humNivel: "Moderado",
    fila: 1,
    col: 1,
    color: "#1f8a70",
  },
  {
    id: "templado_humedo",
    label: "Templado Húmedo",
    tempNivel: "Templado",
    humNivel: "Húmedo",
    fila: 1,
    col: 2,
    color: "#0c8599",
  },
  {
    id: "calido_seco",
    label: "Cálido Seco",
    tempNivel: "Cálido",
    humNivel: "Seco",
    fila: 2,
    col: 0,
    color: "#ff922b",
  },
  {
    id: "calido_moderado",
    label: "Cálido Moderado",
    tempNivel: "Cálido",
    humNivel: "Moderado",
    fila: 2,
    col: 1,
    color: "#e4572e",
  },
  {
    id: "calido_humedo",
    label: "Cálido Húmedo",
    tempNivel: "Cálido",
    humNivel: "Húmedo",
    fila: 2,
    col: 2,
    color: "#c92a2a",
  },
];

const FRANJAS_HORARIAS = [
  { id: "madrugada", label: "Madrugada (00-06)", inicioHora: 0, finHora: 6 },
  { id: "manana", label: "Mañana (06-12)", inicioHora: 6, finHora: 12 },
  { id: "tarde", label: "Tarde (12-18)", inicioHora: 12, finHora: 18 },
  { id: "noche", label: "Noche (18-24)", inicioHora: 18, finHora: 24 },
];

const DEFAULT_UMBRALES = {
  t1: 15,
  t2: 22,
  h1: 45,
  h2: 70,
};

const DEFAULT_CONFIG = {
  pasoMinutos: 60,
  horizonte: 12,
  alpha: 0.1,
  modoUmbral: "fijo",
  porFranja: false,
  timezone: "-05:00",
};

class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
    this.statusCode = 400;
  }
}

function redondear(num, decimales = 4) {
  const factor = 10 ** decimales;
  return Math.round(num * factor) / factor;
}

function crearMatrizCeros(n) {
  return Array.from({ length: n }, () => Array(n).fill(0));
}

function calcularPercentil(ordenados, q) {
  if (!ordenados.length) return null;
  if (ordenados.length === 1) return ordenados[0];
  const pos = (ordenados.length - 1) * q;
  const base = Math.floor(pos);
  const resto = pos - base;
  const siguiente = ordenados[base + 1] ?? ordenados[base];
  return ordenados[base] + resto * (siguiente - ordenados[base]);
}

function parseOffsetMs(timezone = "-05:00") {
  if (!timezone || timezone === "Z" || timezone === "UTC") return 0;
  const match = /^([+-])(\d{2}):(\d{2})$/.exec(String(timezone).trim());
  if (!match) {
    throw new ValidationError(`Timezone inválido: ${timezone}`);
  }
  const signo = match[1] === "-" ? -1 : 1;
  const horas = parseInt(match[2], 10);
  const minutos = parseInt(match[3], 10);
  if (horas > 14 || minutos >= 60 || (horas === 14 && minutos > 0)) {
    throw new ValidationError(`Timezone fuera de rango: ${timezone}`);
  }
  return signo * (horas * 60 + minutos) * 60 * 1000;
}

/**
 * Resuelve y valida los umbrales efectivos de temperatura y humedad.
 * Por defecto usa umbrales fijos; opcionalmente calcula terciles (P33/P66).
 */
function resolverUmbrales(serie = [], opciones = {}) {
  const modoUmbral = opciones.modoUmbral || DEFAULT_CONFIG.modoUmbral;
  if (modoUmbral !== "fijo" && modoUmbral !== "cuantiles") {
    throw new ValidationError("modoUmbral debe ser 'fijo' o 'cuantiles'");
  }

  const base = {
    t1: opciones.t1 ?? DEFAULT_UMBRALES.t1,
    t2: opciones.t2 ?? DEFAULT_UMBRALES.t2,
    h1: opciones.h1 ?? DEFAULT_UMBRALES.h1,
    h2: opciones.h2 ?? DEFAULT_UMBRALES.h2,
  };

  if (modoUmbral === "cuantiles" && serie.length >= 6) {
    const temps = serie
      .map((p) => p.temperatura)
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    const hums = serie
      .map((p) => p.humedad)
      .filter(Number.isFinite)
      .sort((a, b) => a - b);

    if (temps.length >= 6 && hums.length >= 6) {
      const qt1 = redondear(calcularPercentil(temps, 1 / 3), 2);
      const qt2 = redondear(calcularPercentil(temps, 2 / 3), 2);
      const qh1 = redondear(calcularPercentil(hums, 1 / 3), 2);
      const qh2 = redondear(calcularPercentil(hums, 2 / 3), 2);

      // Si una serie tiene poca dispersión y coinciden P33/P66, garantizamos separación mínima
      const t1 = qt1;
      const t2 = qt2 > qt1 ? qt2 : redondear(qt1 + 0.5, 2);
      const h1 = qh1;
      const h2 = qh2 > qh1 ? qh2 : redondear(Math.min(100, qh1 + 1), 2);
      return { t1, t2, h1, h2, modoAplicado: "cuantiles" };
    }
  }

  const t1 = Number(base.t1);
  const t2 = Number(base.t2);
  const h1 = Number(base.h1);
  const h2 = Number(base.h2);

  if (![t1, t2, h1, h2].every(Number.isFinite)) {
    throw new ValidationError("Los umbrales t1, t2, h1 y h2 deben ser numéricos");
  }
  if (t1 >= t2) {
    throw new ValidationError("El umbral t1 debe ser menor que t2");
  }
  if (h1 < 0 || h2 > 100 || h1 >= h2) {
    throw new ValidationError("Los umbrales de humedad deben cumplir 0 <= h1 < h2 <= 100");
  }

  return {
    t1: redondear(t1, 2),
    t2: redondear(t2, 2),
    h1: redondear(h1, 2),
    h2: redondear(h2, 2),
    modoAplicado: "fijo",
  };
}

/**
 * Clasifica una lectura (temperatura, humedad) en uno de los 9 estados compuestos.
 */
function clasificarLectura(temperatura, humedad, umbrales = DEFAULT_UMBRALES) {
  if (!Number.isFinite(temperatura) || !Number.isFinite(humedad)) {
    throw new ValidationError("Temperatura y humedad deben ser valores numéricos");
  }

  const tempIdx = temperatura < umbrales.t1 ? 0 : temperatura <= umbrales.t2 ? 1 : 2;
  const humIdx = humedad < umbrales.h1 ? 0 : humedad <= umbrales.h2 ? 1 : 2;
  const indice = tempIdx * 3 + humIdx;

  return {
    indice,
    ...ESTADOS_COMPUESTOS[indice],
  };
}

/**
 * Obtiene el índice de franja horaria local (0..3) para un timestamp UTC.
 */
function obtenerFranjaIdx(timestamp, offsetMs) {
  const localDate = new Date(timestamp + offsetMs);
  const hora = localDate.getUTCHours();
  return Math.min(3, Math.floor(hora / 6));
}

function centroideTeorico(estado, umbrales) {
  const spanT = Math.max(2, umbrales.t2 - umbrales.t1);
  const spanH = Math.max(5, umbrales.h2 - umbrales.h1);

  let tempMedia;
  if (estado.fila === 0) tempMedia = umbrales.t1 - spanT * 0.5;
  else if (estado.fila === 1) tempMedia = (umbrales.t1 + umbrales.t2) / 2;
  else tempMedia = umbrales.t2 + spanT * 0.5;

  let humMedia;
  if (estado.col === 0) humMedia = Math.max(0, umbrales.h1 - spanH * 0.5);
  else if (estado.col === 1) humMedia = (umbrales.h1 + umbrales.h2) / 2;
  else humMedia = Math.min(100, umbrales.h2 + spanH * 0.5);

  return {
    tempMedia: redondear(tempMedia, 2),
    humMedia: redondear(humMedia, 2),
    tempStd: redondear(spanT * 0.35, 2),
    humStd: redondear(spanH * 0.35, 2),
  };
}

/**
 * Calcula estadísticas (centroide y dispersión) de T y H observadas por estado compuesto.
 */
function calcularCentroides(serieClasificada, umbrales) {
  const acumuladores = ESTADOS_COMPUESTOS.map(() => ({
    temps: [],
    hums: [],
  }));

  for (const punto of serieClasificada) {
    const acc = acumuladores[punto.estado.indice];
    acc.temps.push(punto.temperatura);
    acc.hums.push(punto.humedad);
  }

  return ESTADOS_COMPUESTOS.map((estado, idx) => {
    const { temps, hums } = acumuladores[idx];
    const n = temps.length;

    if (n === 0) {
      return {
        id: estado.id,
        label: estado.label,
        observado: false,
        conteo: 0,
        ...centroideTeorico(estado, umbrales),
        minTemp: null,
        maxTemp: null,
        minHum: null,
        maxHum: null,
      };
    }

    const tempMedia = temps.reduce((s, v) => s + v, 0) / n;
    const humMedia = hums.reduce((s, v) => s + v, 0) / n;
    const tempVar = temps.reduce((s, v) => s + (v - tempMedia) ** 2, 0) / n;
    const humVar = hums.reduce((s, v) => s + (v - humMedia) ** 2, 0) / n;

    return {
      id: estado.id,
      label: estado.label,
      observado: true,
      conteo: n,
      tempMedia: redondear(tempMedia, 2),
      humMedia: redondear(humMedia, 2),
      tempStd: redondear(Math.sqrt(tempVar), 2),
      humStd: redondear(Math.sqrt(humVar), 2),
      minTemp: redondear(Math.min(...temps), 2),
      maxTemp: redondear(Math.max(...temps), 2),
      minHum: redondear(Math.min(...hums), 2),
      maxHum: redondear(Math.max(...hums), 2),
    };
  });
}

/**
 * Normaliza una matriz de conteos a probabilidades estocásticas usando suavizado de Laplace.
 * Si fallbackMatriz está presente y una fila tiene 0 observaciones, hereda la fila de fallback.
 */
function construirMatrizDesdeConteos(conteos, alpha = 0.1, fallbackMatriz = null) {
  const n = conteos.length;
  return conteos.map((fila, i) => {
    const total = fila.reduce((s, c) => s + c, 0);

    if (total === 0 && fallbackMatriz) {
      return [...fallbackMatriz[i]];
    }

    if (total === 0 && alpha === 0) {
      const auto = Array(n).fill(0);
      auto[i] = 1;
      return auto;
    }

    const denom = total + n * alpha;
    return fila.map((c) => redondear((c + alpha) / denom, 6));
  });
}

/**
 * Estima la distribución estacionaria mediante iteración de potencia.
 */
function calcularDistribucionEstacionaria(matriz, maxIter = 250, tol = 1e-8) {
  const n = matriz.length;
  let pi = Array(n).fill(1 / n);

  for (let iter = 0; iter < maxIter; iter++) {
    const siguiente = Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      const pI = pi[i];
      if (pI === 0) continue;
      for (let j = 0; j < n; j++) {
        siguiente[j] += pI * matriz[i][j];
      }
    }

    let maxDiff = 0;
    for (let j = 0; j < n; j++) {
      const diff = Math.abs(siguiente[j] - pi[j]);
      if (diff > maxDiff) maxDiff = diff;
    }

    pi = siguiente;
    if (maxDiff < tol) break;
  }

  return pi.map((v, idx) => ({
    id: ESTADOS_COMPUESTOS[idx].id,
    label: ESTADOS_COMPUESTOS[idx].label,
    probabilidad: redondear(v, 4),
  }));
}

function multiplicarVectorMatriz(vector, matriz) {
  const n = vector.length;
  const resultado = Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const vi = vector[i];
    if (vi === 0) continue;
    for (let j = 0; j < n; j++) {
      resultado[j] += vi * matriz[i][j];
    }
  }
  const suma = resultado.reduce((s, v) => s + v, 0);
  return suma > 0 ? resultado.map((v) => v / suma) : resultado;
}

function validarOpcionesEntrenamiento(opciones = {}) {
  const pasoMinutos = Number(opciones.pasoMinutos ?? DEFAULT_CONFIG.pasoMinutos);
  if (!Number.isInteger(pasoMinutos) || pasoMinutos < 1 || pasoMinutos > 1440) {
    throw new ValidationError("pasoMinutos debe ser un entero entre 1 y 1440");
  }

  const alpha = Number(opciones.alpha ?? DEFAULT_CONFIG.alpha);
  if (!Number.isFinite(alpha) || alpha < 0 || alpha > 100) {
    throw new ValidationError("alpha debe ser un número entre 0 y 100");
  }

  const timezone = opciones.timezone || DEFAULT_CONFIG.timezone;
  const offsetMs = parseOffsetMs(timezone);
  const porFranja = Boolean(opciones.porFranja);

  return { pasoMinutos, alpha, timezone, offsetMs, porFranja };
}

/**
 * Entrena el modelo de Cadena de Markov sobre una serie temporal ordenada.
 */
function entrenarModelo(serie = [], opciones = {}) {
  if (!Array.isArray(serie)) {
    throw new ValidationError("La serie debe ser un arreglo");
  }

  const { pasoMinutos, alpha, timezone, offsetMs, porFranja } =
    validarOpcionesEntrenamiento(opciones);
  const pasoMs = pasoMinutos * 60 * 1000;
  const toleranciaMs = Math.min(60000, Math.round(pasoMs * 0.05));

  const serieValida = serie
    .filter(
      (p) =>
        p &&
        p.timestamp != null &&
        Number.isFinite(p.temperatura) &&
        Number.isFinite(p.humedad),
    )
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp);

  const umbrales = resolverUmbrales(serieValida, opciones);
  const serieClasificada = serieValida.map((p) => ({
    ...p,
    estado: clasificarLectura(p.temperatura, p.humedad, umbrales),
  }));

  const n = ESTADOS_COMPUESTOS.length;
  const conteos = crearMatrizCeros(n);
  const conteosFranjas = FRANJAS_HORARIAS.map(() => crearMatrizCeros(n));

  let transicionesValidas = 0;
  let huecosDescartados = 0;

  for (let k = 0; k < serieClasificada.length - 1; k++) {
    const actual = serieClasificada[k];
    const siguiente = serieClasificada[k + 1];
    const diff = siguiente.timestamp - actual.timestamp;

    if (diff <= 0) continue;
    if (Math.abs(diff - pasoMs) <= toleranciaMs) {
      const i = actual.estado.indice;
      const j = siguiente.estado.indice;
      conteos[i][j] += 1;
      transicionesValidas += 1;

      if (porFranja) {
        const franja = obtenerFranjaIdx(actual.timestamp, offsetMs);
        conteosFranjas[franja][i][j] += 1;
      }
    } else {
      huecosDescartados += 1;
    }
  }

  const matriz = construirMatrizDesdeConteos(conteos, alpha);
  const matricesFranjas = porFranja
    ? FRANJAS_HORARIAS.map((f, idx) => ({
        ...f,
        conteos: conteosFranjas[idx],
        matriz: construirMatrizDesdeConteos(conteosFranjas[idx], alpha, matriz),
      }))
    : null;

  const centroides = calcularCentroides(serieClasificada, umbrales);
  const distribucionEstacionaria = calcularDistribucionEstacionaria(matriz);
  const ultimoPunto = serieClasificada.length
    ? serieClasificada[serieClasificada.length - 1]
    : null;

  const primerPunto = serieClasificada.length ? serieClasificada[0] : null;
  const backtest =
    opciones.calcularBacktest === false
      ? null
      : evaluarBacktest(serieValida, {
          ...opciones,
          pasoMinutos,
          alpha,
          timezone,
          porFranja,
          umbralesFijos: umbrales,
        });

  return {
    config: {
      pasoMinutos,
      pasoMs,
      alpha,
      timezone,
      offsetMs,
      porFranja,
      modoUmbral: umbrales.modoAplicado,
    },
    umbrales: {
      t1: umbrales.t1,
      t2: umbrales.t2,
      h1: umbrales.h1,
      h2: umbrales.h2,
    },
    estados: ESTADOS_COMPUESTOS,
    resumenDatos: {
      totalPuntos: serieClasificada.length,
      transicionesValidas,
      huecosDescartados,
      datosSuficientes: transicionesValidas >= 10,
      rangoReal:
        primerPunto && ultimoPunto
          ? {
              inicio: new Date(primerPunto.timestamp).toISOString(),
              fin: new Date(ultimoPunto.timestamp).toISOString(),
            }
          : null,
    },
    ultimoPunto: ultimoPunto
      ? {
          timestamp: ultimoPunto.timestamp,
          fecha: new Date(ultimoPunto.timestamp).toISOString(),
          temperatura: ultimoPunto.temperatura,
          humedad: ultimoPunto.humedad,
          estado: ultimoPunto.estado,
        }
      : null,
    conteos,
    matriz,
    matricesFranjas,
    centroides,
    distribucionEstacionaria,
    backtest,
    serieReciente: serieClasificada.slice(-24).map((p) => ({
      timestamp: p.timestamp,
      fecha: new Date(p.timestamp).toISOString(),
      temperatura: p.temperatura,
      humedad: p.humedad,
      estadoId: p.estado.id,
      estadoLabel: p.estado.label,
    })),
  };
}

function resolverIndiceEstadoInicial(modelo, estadoInicial) {
  if (estadoInicial == null) {
    if (modelo.ultimoPunto?.estado) {
      return {
        indice: modelo.ultimoPunto.estado.indice,
        origen: "ultimo_observado",
      };
    }
    return { indice: 4, origen: "por_defecto" }; // templado_moderado
  }

  if (typeof estadoInicial === "string") {
    const idx = ESTADOS_COMPUESTOS.findIndex((e) => e.id === estadoInicial);
    if (idx === -1) {
      throw new ValidationError(`Estado inicial desconocido: ${estadoInicial}`);
    }
    return { indice: idx, origen: "estado_seleccionado" };
  }

  if (typeof estadoInicial === "number" && Number.isInteger(estadoInicial)) {
    if (estadoInicial < 0 || estadoInicial >= ESTADOS_COMPUESTOS.length) {
      throw new ValidationError(`Índice de estado fuera de rango: ${estadoInicial}`);
    }
    return { indice: estadoInicial, origen: "estado_seleccionado" };
  }

  if (
    typeof estadoInicial === "object" &&
    estadoInicial.temperatura != null &&
    estadoInicial.humedad != null
  ) {
    const clasificado = clasificarLectura(
      Number(estadoInicial.temperatura),
      Number(estadoInicial.humedad),
      modelo.umbrales,
    );
    return { indice: clasificado.indice, origen: "lectura_personalizada" };
  }

  throw new ValidationError("Formato de estadoInicial inválido");
}

function proyectarValoresNumericos(vectorProb, centroides) {
  let tempEsperada = 0;
  let humEsperada = 0;

  for (let j = 0; j < vectorProb.length; j++) {
    tempEsperada += vectorProb[j] * centroides[j].tempMedia;
    humEsperada += vectorProb[j] * centroides[j].humMedia;
  }

  let varTemp = 0;
  let varHum = 0;
  for (let j = 0; j < vectorProb.length; j++) {
    const p = vectorProb[j];
    const c = centroides[j];
    varTemp += p * (c.tempStd ** 2 + (c.tempMedia - tempEsperada) ** 2);
    varHum += p * (c.humStd ** 2 + (c.humMedia - humEsperada) ** 2);
  }

  const stdTemp = Math.sqrt(varTemp);
  const stdHum = Math.sqrt(varHum);

  return {
    temperaturaEsperada: redondear(tempEsperada, 2),
    humedadEsperada: redondear(humEsperada, 2),
    tempMinBanda: redondear(tempEsperada - stdTemp, 2),
    tempMaxBanda: redondear(tempEsperada + stdTemp, 2),
    humMinBanda: redondear(Math.max(0, humEsperada - stdHum), 2),
    humMaxBanda: redondear(Math.min(100, humEsperada + stdHum), 2),
  };
}

/**
 * Predice la evolución de estados compuestos y valores esperados (T, H) para H pasos.
 */
function predecirHorizonte(modelo, opciones = {}) {
  const horizonte = Number(opciones.horizonte ?? DEFAULT_CONFIG.horizonte);
  if (!Number.isInteger(horizonte) || horizonte < 1 || horizonte > 72) {
    throw new ValidationError("horizonte debe ser un entero entre 1 y 72 pasos");
  }

  const { indice: idxInicial, origen } = resolverIndiceEstadoInicial(
    modelo,
    opciones.estadoInicial,
  );
  const tsBase =
    opciones.timestampInicio != null
      ? Number(opciones.timestampInicio)
      : (modelo.ultimoPunto?.timestamp ?? Date.now());
  if (!Number.isFinite(tsBase)) {
    throw new ValidationError("timestampInicio inválido");
  }

  const usarFranja =
    opciones.porFranja != null
      ? Boolean(opciones.porFranja) && Boolean(modelo.matricesFranjas)
      : Boolean(modelo.config.porFranja && modelo.matricesFranjas);

  const n = ESTADOS_COMPUESTOS.length;
  let vector = Array(n).fill(0);
  vector[idxInicial] = 1;

  const pasos = [];
  for (let k = 1; k <= horizonte; k++) {
    const tsOrigen = tsBase + (k - 1) * modelo.config.pasoMs;
    const tsDestino = tsBase + k * modelo.config.pasoMs;

    let matrizPaso = modelo.matriz;
    let franja = null;
    if (usarFranja) {
      const fIdx = obtenerFranjaIdx(tsOrigen, modelo.config.offsetMs);
      matrizPaso = modelo.matricesFranjas[fIdx].matriz;
      franja = FRANJAS_HORARIAS[obtenerFranjaIdx(tsDestino, modelo.config.offsetMs)].id;
    }

    vector = multiplicarVectorMatriz(vector, matrizPaso);

    const probsDetalladas = ESTADOS_COMPUESTOS.map((estado, j) => ({
      id: estado.id,
      label: estado.label,
      color: estado.color,
      probabilidad: redondear(vector[j], 4),
    }));

    const topEstados = probsDetalladas
      .slice()
      .sort((a, b) => b.probabilidad - a.probabilidad)
      .slice(0, 3);

    const numericos = proyectarValoresNumericos(vector, modelo.centroides);

    pasos.push({
      paso: k,
      timestamp: tsDestino,
      fecha: new Date(tsDestino).toISOString(),
      franja,
      estadoMasProbable: topEstados[0],
      topEstados,
      probabilidades: probsDetalladas,
      ...numericos,
    });
  }

  return {
    estadoInicial: {
      ...ESTADOS_COMPUESTOS[idxInicial],
      indice: idxInicial,
      origen,
    },
    horizonte,
    pasoMinutos: modelo.config.pasoMinutos,
    porFranja: usarFranja,
    pasos,
  };
}

/**
 * Evalúa la capacidad predictiva a 1 paso con división temporal 80/20 (walk-forward).
 */
function evaluarBacktest(serieValida, opciones = {}, ratioTrain = 0.8) {
  if (!Array.isArray(serieValida) || serieValida.length < 15) {
    return {
      disponible: false,
      motivo: "Se requieren al menos 15 puntos temporales válidos para backtesting",
      evaluaciones: 0,
    };
  }

  const corte = Math.max(10, Math.floor(serieValida.length * ratioTrain));
  if (corte >= serieValida.length - 1) {
    return {
      disponible: false,
      motivo: "Segmento de prueba insuficiente para backtesting",
      evaluaciones: 0,
    };
  }

  const train = serieValida.slice(0, corte);
  const test = serieValida.slice(corte);

  const modeloTrain = entrenarModelo(train, {
    ...opciones,
    ...(opciones.umbralesFijos || {}),
    modoUmbral: "fijo",
    calcularBacktest: false,
  });

  const pasoMs = modeloTrain.config.pasoMs;
  const toleranciaMs = Math.min(60000, Math.round(pasoMs * 0.05));

  let evaluaciones = 0;
  let aciertosTop1 = 0;
  let aciertosTop2 = 0;
  let errorAbsTemp = 0;
  let errorAbsHum = 0;

  for (let i = 0; i < test.length - 1; i++) {
    const actual = test[i];
    const siguiente = test[i + 1];
    if (Math.abs(siguiente.timestamp - actual.timestamp - pasoMs) > toleranciaMs) {
      continue;
    }

    const estadoActual = clasificarLectura(
      actual.temperatura,
      actual.humedad,
      modeloTrain.umbrales,
    );
    const estadoRealSig = clasificarLectura(
      siguiente.temperatura,
      siguiente.humedad,
      modeloTrain.umbrales,
    );

    const pred = predecirHorizonte(modeloTrain, {
      estadoInicial: estadoActual.indice,
      horizonte: 1,
      timestampInicio: actual.timestamp,
    }).pasos[0];

    evaluaciones += 1;
    if (pred.estadoMasProbable.id === estadoRealSig.id) {
      aciertosTop1 += 1;
    }
    if (pred.topEstados.slice(0, 2).some((e) => e.id === estadoRealSig.id)) {
      aciertosTop2 += 1;
    }
    errorAbsTemp += Math.abs(siguiente.temperatura - pred.temperaturaEsperada);
    errorAbsHum += Math.abs(siguiente.humedad - pred.humedadEsperada);
  }

  if (evaluaciones === 0) {
    return {
      disponible: false,
      motivo: "Sin transiciones consecutivas válidas en el tramo de prueba",
      evaluaciones: 0,
    };
  }

  return {
    disponible: true,
    muestrasTrain: train.length,
    muestrasTest: test.length,
    evaluaciones,
    accuracyTop1: redondear(aciertosTop1 / evaluaciones, 4),
    accuracyTop2: redondear(aciertosTop2 / evaluaciones, 4),
    maeTemperatura: redondear(errorAbsTemp / evaluaciones, 2),
    maeHumedad: redondear(errorAbsHum / evaluaciones, 2),
  };
}

module.exports = {
  ESTADOS_COMPUESTOS,
  FRANJAS_HORARIAS,
  DEFAULT_UMBRALES,
  DEFAULT_CONFIG,
  ValidationError,
  resolverUmbrales,
  clasificarLectura,
  calcularCentroides,
  construirMatrizDesdeConteos,
  calcularDistribucionEstacionaria,
  entrenarModelo,
  predecirHorizonte,
  evaluarBacktest,
};
