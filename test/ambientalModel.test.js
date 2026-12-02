const test = require("node:test");
const assert = require("node:assert/strict");
const AmbientalModel = require("../Model/AmbientalModel");

test("parseTimezoneOffsetMs convierte offsets válidos y rechaza inválidos", () => {
  assert.equal(AmbientalModel.parseTimezoneOffsetMs("-05:00"), -5 * 60 * 60 * 1000);
  assert.equal(AmbientalModel.parseTimezoneOffsetMs("+02:30"), 2.5 * 60 * 60 * 1000);
  assert.equal(AmbientalModel.parseTimezoneOffsetMs("Z"), 0);
  assert.equal(AmbientalModel.parseTimezoneOffsetMs("UTC"), 0);

  assert.throws(() => AmbientalModel.parseTimezoneOffsetMs("America/Lima"), /Timezone inválido/);
  assert.throws(() => AmbientalModel.parseTimezoneOffsetMs("+15:00"), /fuera de rango/);
});

test("ensureIndexes crea los índices idx_sensor_fecha e idx_fecha_desc", async () => {
  const creados = [];
  const fakeCollection = {
    async createIndex(keys, opts) {
      creados.push({ keys, opts });
      return opts.name;
    },
  };

  const model = new AmbientalModel({ collection: fakeCollection });
  const nombres = await model.ensureIndexes();

  assert.deepEqual(nombres, ["idx_sensor_fecha", "idx_fecha_desc"]);
  assert.deepEqual(creados, [
    { keys: { sensor_id: 1, fecha: 1 }, opts: { name: "idx_sensor_fecha" } },
    { keys: { fecha: -1 }, opts: { name: "idx_fecha_desc" } },
  ]);
});

test("ensureIndexes no falla si createIndex lanza error", async () => {
  const fakeCollection = {
    async createIndex() {
      throw new Error("not authorized");
    },
  };

  const model = new AmbientalModel({ collection: fakeCollection });
  const nombres = await model.ensureIndexes();
  assert.deepEqual(nombres, []);
});

test("buildSerieMarkovPipeline aplica ventana segura de 30 días por defecto y filtros indexables", () => {
  const ahora = new Date("2026-12-01T18:00:00.000Z");
  const { pipeline, meta } = AmbientalModel.buildSerieMarkovPipeline({
    sensor: "ESP32_01",
    ahora,
  });

  assert.equal(meta.pasoMinutos, 60);
  assert.equal(meta.pasoMs, 3600000);
  assert.equal(meta.fechaFin.toISOString(), "2026-12-01T18:00:00.000Z");
  assert.equal(meta.fechaInicio.toISOString(), "2026-11-01T18:00:00.000Z");

  assert.equal(pipeline.length, 3);
  const match = pipeline[0].$match;
  assert.equal(match.sensor_id, "ESP32_01");
  assert.equal(match.$expr, undefined);
  assert.deepEqual(match.temperatura, { $type: "number", $gte: -50, $lte: 85 });
  assert.deepEqual(match.humedad, { $type: "number", $gte: 0, $lte: 100 });
  assert.deepEqual(pipeline[2], { $sort: { _id: 1 } });
});

test("buildSerieMarkovPipeline permite omitir rango con permitirTodo=true y valida parámetros", () => {
  const { pipeline } = AmbientalModel.buildSerieMarkovPipeline({
    sensor: "Todos",
    permitirTodo: true,
    pasoMinutos: 180,
    timezone: "Z",
  });

  const match = pipeline[0].$match;
  assert.equal(match.sensor_id, undefined);
  assert.deepEqual(match.fecha, { $type: "date" });
  assert.deepEqual(pipeline[1].$group._id, {
    $subtract: [
      { $toLong: "$fecha" },
      { $mod: [{ $toLong: "$fecha" }, 180 * 60 * 1000] },
    ],
  });

  assert.throws(
    () => AmbientalModel.buildSerieMarkovPipeline({ pasoMinutos: 0 }),
    /pasoMinutos/,
  );
  assert.throws(
    () => AmbientalModel.buildSerieMarkovPipeline({ fechaInicio: "no-es-fecha" }),
    /fechaInicio inválida/,
  );
  assert.throws(
    () =>
      AmbientalModel.buildSerieMarkovPipeline({
        fechaInicio: "2026-12-02T00:00:00Z",
        fechaFin: "2026-12-01T00:00:00Z",
      }),
    /posterior a fechaFin/,
  );
});

test("getSerieMarkov usa allowDiskUse:true y formatea los puntos de salida", async () => {
  let receivedOptions = null;
  const ts1 = Date.parse("2026-12-01T15:00:00.000Z");
  const ts2 = Date.parse("2026-12-01T16:00:00.000Z");

  const fakeCollection = {
    aggregate(pipeline, options) {
      receivedOptions = options;
      return {
        async toArray() {
          return [
            {
              _id: ts1,
              temperatura: 14.3456,
              humedad: 78.912,
              minTemp: 13.9,
              maxTemp: 14.8,
              minHum: 77.0,
              maxHum: 80.5,
              totalLecturas: 120,
            },
            {
              _id: ts2,
              temperatura: 16.0,
              humedad: 65.4,
              minTemp: 15.5,
              maxTemp: 16.5,
              minHum: 64.0,
              maxHum: 67.0,
              totalLecturas: 118,
            },
          ];
        },
      };
    },
  };

  const model = new AmbientalModel({ collection: fakeCollection });
  const serie = await model.getSerieMarkov({
    sensor: "ESP32_01",
    fechaInicio: "2026-12-01T14:00:00.000Z",
    fechaFin: "2026-12-01T18:00:00.000Z",
  });

  assert.deepEqual(receivedOptions, { allowDiskUse: true });
  assert.equal(serie.length, 2);
  assert.deepEqual(serie[0], {
    timestamp: ts1,
    fecha: new Date(ts1),
    temperatura: 14.35,
    humedad: 78.91,
    minTemp: 13.9,
    maxTemp: 14.8,
    minHum: 77,
    maxHum: 80.5,
    totalLecturas: 120,
  });
});

test("getDatosAgrupados incluye allowDiskUse:true para soportar >1M documentos", async () => {
  let receivedOptions = null;
  const fakeCollection = {
    aggregate(pipeline, options) {
      receivedOptions = options;
      return {
        async toArray() {
          return [];
        },
      };
    },
  };

  const model = new AmbientalModel({ collection: fakeCollection });
  const res = await model.getDatosAgrupados({ sensor: "ESP32_01" });
  assert.deepEqual(res, []);
  assert.deepEqual(receivedOptions, { allowDiskUse: true });
});
