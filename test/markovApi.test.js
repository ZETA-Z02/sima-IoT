const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const apiRouter = require("../Services/Api");

function crearSerieMock() {
  const base = Date.parse("2026-11-25T00:00:00.000Z");
  const puntos = [];
  for (let i = 0; i < 30; i++) {
    const frio = i % 24 < 9;
    puntos.push({
      timestamp: base + i * 3600000,
      fecha: new Date(base + i * 3600000),
      temperatura: frio ? 12.5 : 19.5,
      humedad: frio ? 78 : 52,
      minTemp: 11,
      maxTemp: 21,
      minHum: 48,
      maxHum: 82,
      totalLecturas: 60,
    });
  }
  return puntos;
}

async function iniciarServidorMock() {
  const serie = crearSerieMock();
  const fakeAmbiental = {
    async getSerieMarkov() {
      return serie;
    },
    async findAmbiental() {
      return [
        {
          sensor_id: "ESP32_01",
          fecha: new Date("2026-11-26T05:15:00.000Z"),
          temperatura: 12.2,
          humedad: 81.5,
        },
      ];
    },
  };

  const app = express();
  app.use(express.json());
  app.use("/api", apiRouter({ ambiental: fakeAmbiental, nodos: {}, usuarios: {} }));

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}/api`,
    cerrar: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("GET /api/markov/modelo retorna modelo 1h, horizonte 12h y umbrales fijos por defecto", async () => {
  const srv = await iniciarServidorMock();
  try {
    const res = await fetch(`${srv.baseUrl}/markov/modelo?sensor=ESP32_01&incluirSerie=false`);
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(body.config.pasoMinutos, 60);
    assert.equal(body.config.modoUmbral, "fijo");
    assert.deepEqual(body.umbrales, { t1: 15, t2: 22, h1: 45, h2: 70 });
    assert.equal(body.lecturaActual.estado.id, "frio_humedo");
    assert.equal(body.prediccion.horizonte, 12);
    assert.equal(body.prediccion.pasos.length, 12);
    assert.equal(body.serieReciente, undefined);
    assert.equal(body.backtest.disponible, true);
  } finally {
    await srv.cerrar();
  }
});

test("GET /api/markov/modelo devuelve HTTP 400 ante umbrales o parámetros inválidos", async () => {
  const srv = await iniciarServidorMock();
  try {
    const res = await fetch(`${srv.baseUrl}/markov/modelo?t1=25&t2=20`);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.match(body.error, /t1 debe ser menor que t2/);
  } finally {
    await srv.cerrar();
  }
});

test("POST /api/markov/simular permite simular desde un estado compuesto elegido", async () => {
  const srv = await iniciarServidorMock();
  try {
    const res = await fetch(`${srv.baseUrl}/markov/simular`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sensor: "ESP32_01",
        estadoInicial: "frio_seco",
        horizonte: 6,
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(body.prediccion.estadoInicial.id, "frio_seco");
    assert.equal(body.prediccion.horizonte, 6);
    assert.equal(body.prediccion.pasos.length, 6);
  } finally {
    await srv.cerrar();
  }
});
