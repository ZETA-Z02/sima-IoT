const express = require("express");
const MarkovService = require("./MarkovService");

function parseBool(val, def = false) {
  if (val === undefined || val === null || val === "") return def;
  if (typeof val === "boolean") return val;
  return val === "true" || val === "1";
}

function parseNum(val, def) {
  if (val === undefined || val === null || val === "") return def;
  return Number(val);
}

function parseMarkovParams(src = {}) {
  const umbrales = src.umbrales && typeof src.umbrales === "object" ? src.umbrales : {};
  return {
    sensor: src.sensor,
    fechaInicio: src.fechaInicio,
    fechaFin: src.fechaFin,
    permitirTodo: parseBool(src.permitirTodo, false),
    pasoMinutos: parseNum(src.pasoMinutos, MarkovService.DEFAULT_CONFIG.pasoMinutos),
    horizonte: parseNum(src.horizonte, MarkovService.DEFAULT_CONFIG.horizonte),
    modoUmbral: src.modoUmbral || MarkovService.DEFAULT_CONFIG.modoUmbral,
    t1: parseNum(src.t1 ?? umbrales.t1, MarkovService.DEFAULT_UMBRALES.t1),
    t2: parseNum(src.t2 ?? umbrales.t2, MarkovService.DEFAULT_UMBRALES.t2),
    h1: parseNum(src.h1 ?? umbrales.h1, MarkovService.DEFAULT_UMBRALES.h1),
    h2: parseNum(src.h2 ?? umbrales.h2, MarkovService.DEFAULT_UMBRALES.h2),
    alpha: parseNum(src.alpha, MarkovService.DEFAULT_CONFIG.alpha),
    porFranja: parseBool(src.porFranja, MarkovService.DEFAULT_CONFIG.porFranja),
    timezone: src.timezone || MarkovService.DEFAULT_CONFIG.timezone,
  };
}

function responderErrorMarkov(res, error, contexto) {
  const esValidacion =
    error instanceof MarkovService.ValidationError ||
    /pasoMinutos|Timezone|fechaInicio|fechaFin/i.test(error.message);
  const status = esValidacion ? 400 : 500;
  res.status(status).json({ error: `${contexto}: ${error.message}` });
}

// Recibimos un objeto con los tres modelos instanciados
function apiRouter({ ambiental, nodos, usuarios }) {
  const router = express.Router();

  // ==========================================
  // 1. LECTURAS AMBIENTALES (Paginación y Filtros)
  // ==========================================

  router.get("/datos", async (req, res) => {
    try {
      const page = parseInt(req.query.page) || 1;
      const limit = parseInt(req.query.limit) || 20;
      const [datos, total] = await Promise.all([
        ambiental.getAmbiental(page, limit),
        ambiental.countAmbiental({})
      ]);
      res.set("X-Total-Count", total.toString());
      res.json(datos);
    } catch (error) {
      res.status(500).json({ error: "Error interno: " + error.message });
    }
  });

  router.get("/datos/filtrar", async (req, res) => {
    try {
      const {
        sensor,
        tempMin,
        tempMax,
        fechaInicio,
        fechaFin,
        horaInicio,
        horaFin,
        page,
        limit,
      } = req.query;
      let condiciones = [];

      if (sensor && sensor !== "Todos") {
        condiciones.push({ sensor_id: sensor });
      }

      if (tempMin !== undefined && tempMin !== "" && !isNaN(tempMin)) {
        condiciones.push({ temperatura: { $gte: parseFloat(tempMin) } });
      }

      if (tempMax !== undefined && tempMax !== "" && !isNaN(tempMax)) {
        condiciones.push({ temperatura: { $lte: parseFloat(tempMax) } });
      }

      if (fechaInicio || fechaFin) {
        const filtroFecha = {};
        if (fechaInicio) filtroFecha.$gte = new Date(fechaInicio);
        if (fechaFin) filtroFecha.$lte = new Date(fechaFin);
        condiciones.push({ fecha: filtroFecha });
      }

      if (horaInicio && horaFin) {
        const [h1, m1] = horaInicio.split(":").map(Number);
        const [h2, m2] = horaFin.split(":").map(Number);
        const min1 = h1 * 60 + m1;
        const min2 = h2 * 60 + m2;
        const exprMinutos = {
          $add: [
            { $multiply: [{ $hour: { date: "$fecha", timezone: "-05:00" } }, 60] },
            { $minute: { date: "$fecha", timezone: "-05:00" } },
          ],
        };

        if (min1 <= min2) {
          condiciones.push({
            $expr: {
              $and: [
                { $gte: [exprMinutos, min1] },
                { $lte: [exprMinutos, min2] },
              ],
            },
          });
        } else {
          condiciones.push({
            $expr: {
              $or: [
                { $gte: [exprMinutos, min1] },
                { $lte: [exprMinutos, min2] },
              ],
            },
          });
        }
      }

      const query = condiciones.length > 0 ? { $and: condiciones } : {};
      const pageNum = page !== undefined ? parseInt(page) : null;
      const limitNum = limit !== undefined ? parseInt(limit) : null;

      const [datos, total] = await Promise.all([
        ambiental.findAmbiental(query, pageNum, limitNum),
        ambiental.countAmbiental(query),
      ]);

      res.set("X-Total-Count", total.toString());
      res.json(datos);
    } catch (error) {
      res
        .status(500)
        .json({ error: "Error filtrando datos: " + error.message });
    }
  });

  router.get("/datos/agrupado", async (req, res) => {
    try {
      const {
        sensor,
        tempMin,
        tempMax,
        fechaInicio,
        fechaFin,
        horaInicio,
        horaFin,
        agrupacion = "auto",
        timezone = "-05:00",
      } = req.query;

      // Determinar agrupación automática si es necesario
      let modoAgrupacion = agrupacion;
      if (modoAgrupacion === "auto") {
        if (fechaInicio && fechaFin) {
          const diffMs = new Date(fechaFin) - new Date(fechaInicio);
          const diffHoras = diffMs / (1000 * 60 * 60);
          modoAgrupacion = diffHoras <= 36 ? "hora" : "dia";
        } else {
          modoAgrupacion = "hora";
        }
      }

      const datos = await ambiental.getDatosAgrupados({
        sensor,
        tempMin,
        tempMax,
        fechaInicio,
        fechaFin,
        horaInicio,
        horaFin,
        agrupacion: modoAgrupacion,
        timezone,
      });

      const totalLecturas = datos.reduce(
        (acc, curr) => acc + (curr.totalLecturas || 0),
        0
      );

      res.set("X-Total-Count", totalLecturas.toString());
      res.json({
        agrupacion: modoAgrupacion,
        totalLecturas,
        puntos: datos.length,
        data: datos,
      });
    } catch (error) {
      res
        .status(500)
        .json({ error: "Error obteniendo datos agrupados: " + error.message });
    }
  });

  router.get("/datos/relacional", async (req, res) => {
    try {
      const page = parseInt(req.query.page) || 1;
      const limit = parseInt(req.query.limit) || 20;
      const [datos, total] = await Promise.all([
        ambiental.getLecturasConOrigen({}, page, limit),
        ambiental.countAmbiental({})
      ]);
      res.set("X-Total-Count", total.toString());
      res.json(datos);
    } catch (error) {
      res
        .status(500)
        .json({ error: "Error en cruce relacional: " + error.message });
    }
  });

  // ==========================================
  // 2. CRUD DE DISPOSITIVOS (Nodos Sensores)
  // ==========================================

  router.post("/nodos", async (req, res) => {
    try {
      const result = await nodos.insertNodo(req.body);
      res.status(201).json({ mensaje: "Nodo creado", id: result.insertedId });
    } catch (error) {
      res.status(500).json({ error: "Error creando nodo: " + error.message });
    }
  });

  router.get("/nodos", async (req, res) => {
    try {
      const { ciudad } = req.query;
      let query = {};
      if (ciudad) {
        query.ciudad = { $regex: new RegExp(ciudad, "i") };
      }
      const listaNodos = await nodos.getNodos(query);
      res.json(listaNodos);
    } catch (error) {
      res
        .status(500)
        .json({ error: "Error obteniendo nodos: " + error.message });
    }
  });

  router.put("/nodos/:id", async (req, res) => {
    try {
      const { id } = req.params;
      await nodos.updateNodo(id, req.body);
      res.json({ mensaje: "Nodo actualizado correctamente" });
    } catch (error) {
      res
        .status(500)
        .json({ error: "Error actualizando nodo: " + error.message });
    }
  });

  router.delete("/nodos/:id", async (req, res) => {
    try {
      const { id } = req.params;
      await nodos.deleteNodo(id);
      res.json({ mensaje: "Nodo dado de baja (inactivo)" });
    } catch (error) {
      res
        .status(500)
        .json({ error: "Error eliminando nodo: " + error.message });
    }
  });

  // ==========================================
  // 3. CRUD DE USUARIOS (NUEVO)
  // ==========================================

  // CREATE: POST /api/usuarios
  router.post("/usuarios", async (req, res) => {
    try {
      const result = await usuarios.insertUsuario(req.body);
      res
        .status(201)
        .json({ mensaje: "Usuario creado", id: result.insertedId });
    } catch (error) {
      res
        .status(500)
        .json({ error: "Error creando usuario: " + error.message });
    }
  });

  // READ: GET /api/usuarios
  router.get("/usuarios", async (req, res) => {
    try {
      const listaUsuarios = await usuarios.getUsuarios();
      res.json(listaUsuarios);
    } catch (error) {
      res
        .status(500)
        .json({ error: "Error obteniendo usuarios: " + error.message });
    }
  });

  // UPDATE: PUT /api/usuarios/:id
  router.put("/usuarios/:id", async (req, res) => {
    try {
      const { id } = req.params;
      await usuarios.updateUsuario(id, req.body);
      res.json({ mensaje: "Usuario actualizado correctamente" });
    } catch (error) {
      res
        .status(500)
        .json({ error: "Error actualizando usuario: " + error.message });
    }
  });

  // DELETE: DELETE /api/usuarios/:id
  router.delete("/usuarios/:id", async (req, res) => {
    try {
      const { id } = req.params;
      await usuarios.deleteUsuario(id);
      res.json({ mensaje: "Usuario eliminado" });
    } catch (error) {
      res
        .status(500)
        .json({ error: "Error eliminando usuario: " + error.message });
    }
  });

  // ==========================================
  // 4. CADENAS DE MARKOV (Estados compuestos T x H)
  // ==========================================

  async function obtenerModeloDesdeParams(params) {
    const queryUltima = {
      temperatura: { $type: "number", $gte: -50, $lte: 85 },
      humedad: { $type: "number", $gte: 0, $lte: 100 },
    };
    if (params.sensor && params.sensor !== "Todos") {
      queryUltima.sensor_id = params.sensor;
    }

    const [serie, ultimasRaw] = await Promise.all([
      ambiental.getSerieMarkov({
        sensor: params.sensor,
        fechaInicio: params.fechaInicio,
        fechaFin: params.fechaFin,
        permitirTodo: params.permitirTodo,
        pasoMinutos: params.pasoMinutos,
        timezone: params.timezone,
      }),
      typeof ambiental.findAmbiental === "function"
        ? ambiental.findAmbiental(queryUltima, 1, 1)
        : Promise.resolve([]),
    ]);

    const modelo = MarkovService.entrenarModelo(serie, params);
    const lecturaRaw = ultimasRaw && ultimasRaw[0];
    const lecturaActual = lecturaRaw
      ? {
          sensor_id: lecturaRaw.sensor_id,
          fecha: lecturaRaw.fecha ? new Date(lecturaRaw.fecha).toISOString() : null,
          timestamp: lecturaRaw.fecha ? new Date(lecturaRaw.fecha).getTime() : null,
          temperatura: Number(lecturaRaw.temperatura.toFixed(2)),
          humedad: Number(lecturaRaw.humedad.toFixed(2)),
          estado: MarkovService.clasificarLectura(
            lecturaRaw.temperatura,
            lecturaRaw.humedad,
            modelo.umbrales,
          ),
        }
      : null;

    return { modelo, lecturaActual };
  }

  // GET /api/markov/modelo
  router.get("/markov/modelo", async (req, res) => {
    try {
      const params = parseMarkovParams(req.query);
      const incluirSerie = parseBool(req.query.incluirSerie, true);
      const { modelo, lecturaActual } = await obtenerModeloDesdeParams(params);

      const estadoInicial = lecturaActual
        ? lecturaActual.estado.id
        : modelo.ultimoPunto?.estado?.id;
      const timestampInicio =
        lecturaActual?.timestamp ?? modelo.ultimoPunto?.timestamp ?? Date.now();

      const prediccion = MarkovService.predecirHorizonte(modelo, {
        estadoInicial,
        horizonte: params.horizonte,
        timestampInicio,
        porFranja: params.porFranja,
      });

      const respuesta = {
        ...modelo,
        lecturaActual,
        prediccion,
      };
      if (!incluirSerie) {
        delete respuesta.serieReciente;
      }

      res.json(respuesta);
    } catch (error) {
      responderErrorMarkov(res, error, "Error generando modelo Markov");
    }
  });

  // POST /api/markov/simular
  router.post("/markov/simular", async (req, res) => {
    try {
      const body = req.body || {};
      const params = parseMarkovParams(body);
      const { modelo, lecturaActual } = await obtenerModeloDesdeParams(params);

      const estadoInicial =
        body.estadoInicial !== undefined && body.estadoInicial !== ""
          ? body.estadoInicial
          : (lecturaActual?.estado?.id ?? modelo.ultimoPunto?.estado?.id);
      const timestampInicio =
        body.timestampInicio ??
        lecturaActual?.timestamp ??
        modelo.ultimoPunto?.timestamp ??
        Date.now();

      const prediccion = MarkovService.predecirHorizonte(modelo, {
        estadoInicial,
        horizonte: params.horizonte,
        timestampInicio,
        porFranja: params.porFranja,
      });

      res.json({
        config: modelo.config,
        umbrales: modelo.umbrales,
        resumenDatos: modelo.resumenDatos,
        lecturaActual,
        prediccion,
      });
    } catch (error) {
      responderErrorMarkov(res, error, "Error simulando predicción Markov");
    }
  });

  return router;
}

module.exports = apiRouter;
