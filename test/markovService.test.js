const test = require("node:test");
const assert = require("node:assert/strict");
const MarkovService = require("../Services/MarkovService");

function crearSerieHoraria(lecturas, inicioIso = "2026-11-01T00:00:00.000Z") {
  const base = Date.parse(inicioIso);
  return lecturas.map(([temp, hum], idx) => ({
    timestamp: base + idx * 3600 * 1000,
    fecha: new Date(base + idx * 3600 * 1000),
    temperatura: temp,
    humedad: hum,
  }));
}

test("clasificarLectura asigna correctamente los 9 estados compuestos y fronteras", () => {
  const u = MarkovService.DEFAULT_UMBRALES; // t1=15, t2=22, h1=45, h2=70

  assert.equal(MarkovService.clasificarLectura(10, 30, u).id, "frio_seco");
  assert.equal(MarkovService.clasificarLectura(10, 55, u).id, "frio_moderado");
  assert.equal(MarkovService.clasificarLectura(10, 85, u).id, "frio_humedo");

  assert.equal(MarkovService.clasificarLectura(15, 45, u).id, "templado_moderado");
  assert.equal(MarkovService.clasificarLectura(22, 70, u).id, "templado_moderado");
  assert.equal(MarkovService.clasificarLectura(18, 30, u).id, "templado_seco");
  assert.equal(MarkovService.clasificarLectura(18, 80, u).id, "templado_humedo");

  assert.equal(MarkovService.clasificarLectura(25, 40, u).id, "calido_seco");
  assert.equal(MarkovService.clasificarLectura(25, 60, u).id, "calido_moderado");
  assert.equal(MarkovService.clasificarLectura(25, 85, u).id, "calido_humedo");
});

test("resolverUmbrales usa umbrales fijos por defecto, valida rangos y soporta cuantiles", () => {
  const uFijos = MarkovService.resolverUmbrales([]);
  assert.deepEqual(uFijos, {
    t1: 15,
    t2: 22,
    h1: 45,
    h2: 70,
    modoAplicado: "fijo",
  });

  assert.throws(
    () => MarkovService.resolverUmbrales([], { t1: 22, t2: 15 }),
    /t1 debe ser menor que t2/,
  );
  assert.throws(
    () => MarkovService.resolverUmbrales([], { h1: 50, h2: 110 }),
    /0 <= h1 < h2 <= 100/,
  );

  const serie = crearSerieHoraria([
    [8, 30],
    [10, 40],
    [12, 50],
    [14, 60],
    [16, 70],
    [18, 80],
  ]);
  const uCuantiles = MarkovService.resolverUmbrales(serie, { modoUmbral: "cuantiles" });
  assert.equal(uCuantiles.modoAplicado, "cuantiles");
  assert.ok(uCuantiles.t1 < uCuantiles.t2);
  assert.ok(uCuantiles.h1 < uCuantiles.h2);
});

test("entrenarModelo descarta huecos temporales y construye matriz estocástica", () => {
  const base = Date.parse("2026-11-01T10:00:00.000Z");
  // t=0h: frio_seco -> t=1h: frio_humedo (válida)
  // salto a t=4h (hueco de 3h -> descartado)
  // t=4h: calido_seco -> t=5h: calido_seco (válida)
  const serie = [
    { timestamp: base, temperatura: 10, humedad: 30 },
    { timestamp: base + 1 * 3600000, temperatura: 11, humedad: 80 },
    { timestamp: base + 4 * 3600000, temperatura: 26, humedad: 35 },
    { timestamp: base + 5 * 3600000, temperatura: 27, humedad: 30 },
  ];

  const modelo = MarkovService.entrenarModelo(serie, {
    alpha: 0.1,
    calcularBacktest: false,
  });

  assert.equal(modelo.config.pasoMinutos, 60);
  assert.equal(modelo.resumenDatos.totalPuntos, 4);
  assert.equal(modelo.resumenDatos.transicionesValidas, 2);
  assert.equal(modelo.resumenDatos.huecosDescartados, 1);

  // frio_seco (0) -> frio_humedo (2) = 1 conteo
  assert.equal(modelo.conteos[0][2], 1);
  // calido_seco (6) -> calido_seco (6) = 1 conteo
  assert.equal(modelo.conteos[6][6], 1);

  // Todas las filas de la matriz deben sumar ~1
  for (const fila of modelo.matriz) {
    const suma = fila.reduce((s, p) => s + p, 0);
    assert.ok(Math.abs(suma - 1) < 1e-4, `Fila suma ${suma}`);
  }

  // Distribución estacionaria debe sumar ~1
  const sumaEst = modelo.distribucionEstacionaria.reduce(
    (s, e) => s + e.probabilidad,
    0,
  );
  assert.ok(Math.abs(sumaEst - 1) < 1e-2);
});

test("predecirHorizonte genera 12 pasos por defecto con probabilidades y bandas válidas", () => {
  // Ciclo realista de 36 horas alternando frío húmedo nocturno y templado moderado diurno
  const lecturas = [];
  for (let h = 0; h < 36; h++) {
    const esNoche = h % 24 < 8 || h % 24 >= 20;
    lecturas.push(esNoche ? [11 + (h % 2), 82] : [18 + (h % 3), 55]);
  }
  const serie = crearSerieHoraria(lecturas);

  const modelo = MarkovService.entrenarModelo(serie, { porFranja: true });
  assert.equal(modelo.matricesFranjas.length, 4);
  assert.equal(modelo.backtest.disponible, true);
  assert.ok(modelo.backtest.evaluaciones > 0);

  const pred = MarkovService.predecirHorizonte(modelo, {
    estadoInicial: "frio_humedo",
  });

  assert.equal(pred.horizonte, 12);
  assert.equal(pred.estadoInicial.id, "frio_humedo");
  assert.equal(pred.pasos.length, 12);
  assert.equal(pred.porFranja, true);

  for (const p of pred.pasos) {
    const suma = p.probabilidades.reduce((s, x) => s + x.probabilidad, 0);
    assert.ok(Math.abs(suma - 1) < 1e-2);
    assert.ok(p.tempMinBanda <= p.temperaturaEsperada);
    assert.ok(p.temperaturaEsperada <= p.tempMaxBanda);
    assert.ok(p.humMinBanda >= 0 && p.humMaxBanda <= 100);
    assert.ok(p.humMinBanda <= p.humedadEsperada);
    assert.ok(p.humedadEsperada <= p.humMaxBanda);
  }
});

test("entrenarModelo maneja serie vacía sin lanzar excepciones", () => {
  const modelo = MarkovService.entrenarModelo([]);
  assert.equal(modelo.resumenDatos.totalPuntos, 0);
  assert.equal(modelo.resumenDatos.transicionesValidas, 0);
  assert.equal(modelo.resumenDatos.datosSuficientes, false);
  assert.equal(modelo.backtest.disponible, false);

  const pred = MarkovService.predecirHorizonte(modelo, {
    estadoInicial: { temperatura: 12, humedad: 80 },
    horizonte: 6,
  });
  assert.equal(pred.estadoInicial.id, "frio_humedo");
  assert.equal(pred.pasos.length, 6);
});
