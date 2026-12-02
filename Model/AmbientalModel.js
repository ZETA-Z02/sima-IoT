const { MongoClient } = require("mongodb");

class AmbientalModel {
  constructor(options = {}) {
    if (options.collection) {
      this.collection = options.collection;
      this.db = options.db || null;
      this.client = options.client || null;
      return;
    }

    this.client = new MongoClient(options.mongoUrl || process.env.MONGO_URL);
    this.db = this.client.db(options.database || process.env.DATABASE);
    this.collection = this.db.collection("ambientalData");
  }

  async connect() {
    if (this.client) {
      await this.client.connect();
    }
    await this.ensureIndexes();
  }

  /**
   * Crea de forma idempotente los índices necesarios para consultas sobre >1M documentos.
   * { sensor_id: 1, fecha: 1 } acelera filtros por nodo y series cronológicas;
   * { fecha: -1 } acelera listados y agregaciones globales por rango de fechas.
   */
  async ensureIndexes() {
    if (!this.collection || typeof this.collection.createIndex !== "function") {
      return [];
    }

    const inicio = Date.now();
    try {
      const nombres = await Promise.all([
        this.collection.createIndex(
          { sensor_id: 1, fecha: 1 },
          { name: "idx_sensor_fecha" },
        ),
        this.collection.createIndex({ fecha: -1 }, { name: "idx_fecha_desc" }),
      ]);
      const ms = Date.now() - inicio;
      console.log(`Índices de ambientalData verificados (${nombres.join(", ")}) en ${ms} ms`);
      return nombres;
    } catch (error) {
      console.warn("No se pudieron verificar/crear índices en ambientalData:", error.message);
      return [];
    }
  }

  estructuraAmbiental(data) {
    return {
      sensor_id: data.sensor_id, // Este será el enlace con la colección nodos_sensores
      topico: data.topico || data.topic,
      temperatura: data.temperatura,
      humedad: data.humedad,
      presion: data.presion,
      fecha: data.fecha ? new Date(data.fecha) : new Date(),
    };
  }

  // PAGINACIÓN APLICADA: skip y limit dinámicos
  async getAmbiental(page = 1, limit = 20) {
    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.max(1, parseInt(limit) || 20);
    const skip = (pageNum - 1) * limitNum;
    return await this.collection
      .find({})
      .sort({ fecha: -1 })
      .skip(skip)
      .limit(limitNum)
      .toArray();
  }

  async insertAmbiental(data) {
    const document = this.estructuraAmbiental(data);
    await this.collection.insertOne(document);
  }

  // BÚSQUEDA CONDICIONAL CON PAGINACIÓN (sensor, fechas, temperatura, etc.)
  async findAmbiental(query = {}, page = null, limit = null) {
    let cursor = this.collection.find(query).sort({ fecha: -1 });
    if (page !== null && limit !== null) {
      const pageNum = Math.max(1, parseInt(page) || 1);
      const limitNum = Math.max(1, parseInt(limit) || 10);
      const skip = (pageNum - 1) * limitNum;
      cursor = cursor.skip(skip).limit(limitNum);
    }
    return await cursor.toArray();
  }

  // TOTAL DE DOCUMENTOS SEGÚN FILTRO (Para cálculo de total de páginas)
  async countAmbiental(query = {}) {
    return await this.collection.countDocuments(query);
  }

  // OBTENER LECTURAS AGRUPADAS POR HORA O DÍA (Promedios para análisis)
  async getDatosAgrupados({
    sensor,
    tempMin,
    tempMax,
    fechaInicio,
    fechaFin,
    horaInicio,
    horaFin,
    agrupacion = "hora",
    timezone = "-05:00",
  } = {}) {
    const match = {};

    if (sensor && sensor !== "Todos") {
      match.sensor_id = sensor;
    }

    if (tempMin !== undefined && tempMin !== "" && !isNaN(tempMin)) {
      match.temperatura = match.temperatura || {};
      match.temperatura.$gte = parseFloat(tempMin);
    }

    if (tempMax !== undefined && tempMax !== "" && !isNaN(tempMax)) {
      match.temperatura = match.temperatura || {};
      match.temperatura.$lte = parseFloat(tempMax);
    }

    if (fechaInicio || fechaFin) {
      match.fecha = {};
      if (fechaInicio) match.fecha.$gte = new Date(fechaInicio);
      if (fechaFin) match.fecha.$lte = new Date(fechaFin);
    }

    const exprConditions = [];

    // Filtro por hora del día (ej. "08:00" a "18:00")
    if (horaInicio && horaFin) {
      const [h1, m1] = horaInicio.split(":").map(Number);
      const [h2, m2] = horaFin.split(":").map(Number);
      const min1 = h1 * 60 + m1;
      const min2 = h2 * 60 + m2;

      const minutoDelDiaExpr = {
        $add: [
          { $multiply: [{ $hour: { date: "$fecha", timezone } }, 60] },
          { $minute: { date: "$fecha", timezone } },
        ],
      };

      if (min1 <= min2) {
        exprConditions.push({
          $and: [
            { $gte: [minutoDelDiaExpr, min1] },
            { $lte: [minutoDelDiaExpr, min2] },
          ],
        });
      } else {
        // Rango nocturno (ej. 22:00 a 06:00)
        exprConditions.push({
          $or: [
            { $gte: [minutoDelDiaExpr, min1] },
            { $lte: [minutoDelDiaExpr, min2] },
          ],
        });
      }
    }

    if (exprConditions.length > 0) {
      match.$expr =
        exprConditions.length === 1
          ? exprConditions[0]
          : { $and: exprConditions };
    }

    const formatStr =
      agrupacion === "dia" ? "%Y-%m-%d" : "%Y-%m-%d %H:00";

    const pipeline = [
      { $match: match },
      {
        $group: {
          _id: {
            $dateToString: {
              format: formatStr,
              date: "$fecha",
              timezone,
            },
          },
          fechaRef: { $min: "$fecha" },
          temperatura: { $avg: "$temperatura" },
          humedad: { $avg: "$humedad" },
          presion: { $avg: "$presion" },
          minTemp: { $min: "$temperatura" },
          maxTemp: { $max: "$temperatura" },
          minHum: { $min: "$humedad" },
          maxHum: { $max: "$humedad" },
          minPres: { $min: "$presion" },
          maxPres: { $max: "$presion" },
          totalLecturas: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ];

    const resultados = await this.collection
      .aggregate(pipeline, { allowDiskUse: true })
      .toArray();

    return resultados.map((r) => ({
      periodo: r._id,
      fecha: r.fechaRef,
      temperatura:
        r.temperatura != null ? Number(r.temperatura.toFixed(2)) : null,
      humedad: r.humedad != null ? Number(r.humedad.toFixed(2)) : null,
      presion: r.presion != null ? Number(r.presion.toFixed(2)) : null,
      minTemp: r.minTemp != null ? Number(r.minTemp.toFixed(2)) : null,
      maxTemp: r.maxTemp != null ? Number(r.maxTemp.toFixed(2)) : null,
      minHum: r.minHum != null ? Number(r.minHum.toFixed(2)) : null,
      maxHum: r.maxHum != null ? Number(r.maxHum.toFixed(2)) : null,
      minPres: r.minPres != null ? Number(r.minPres.toFixed(2)) : null,
      maxPres: r.maxPres != null ? Number(r.maxPres.toFixed(2)) : null,
      totalLecturas: r.totalLecturas,
    }));
  }

  // BÚSQUEDA MIXTA Y RELACIÓN (Cumple con "¿Cómo se relacionan las tablas en NoSQL?")
  // Une las lecturas con el origen de la ciudad consultando la tabla nodos_sensores
  async getLecturasConOrigen(query = {}, page = 1, limit = 20) {
    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.max(1, parseInt(limit) || 20);
    const skip = (pageNum - 1) * limitNum;
    return await this.collection
      .aggregate([
        { $match: query }, // Filtra primero (Ej. por fecha o humedad)
        {
          $lookup: {
            from: "nodos_sensores", // Colección a unir
            localField: "sensor_id", // Llave local
            foreignField: "mac_address", // Llave foránea
            as: "datos_origen", // Nombre del nuevo objeto anidado
          },
        },
        {
          $unwind: { path: "$datos_origen", preserveNullAndEmptyArrays: true },
        },
        { $sort: { fecha: -1 } },
        { $skip: skip },
        { $limit: limitNum },
      ])
      .toArray();
  }

  /**
   * Convierte un offset horario ("-05:00", "+02:00", "Z", "UTC") a milisegundos.
   */
  static parseTimezoneOffsetMs(timezone = "-05:00") {
    if (!timezone || timezone === "Z" || timezone === "UTC") {
      return 0;
    }

    const match = /^([+-])(\d{2}):(\d{2})$/.exec(String(timezone).trim());
    if (!match) {
      throw new Error(`Timezone inválido: ${timezone}`);
    }

    const signo = match[1] === "-" ? -1 : 1;
    const horas = parseInt(match[2], 10);
    const minutos = parseInt(match[3], 10);

    if (horas > 14 || minutos >= 60 || (horas === 14 && minutos > 0)) {
      throw new Error(`Timezone fuera de rango: ${timezone}`);
    }

    return signo * (horas * 60 + minutos) * 60 * 1000;
  }

  /**
   * Construye el pipeline de agregación para obtener una serie regular de
   * temperatura y humedad orientada a Cadenas de Markov sobre colecciones grandes.
   */
  static buildSerieMarkovPipeline({
    sensor,
    fechaInicio,
    fechaFin,
    pasoMinutos = 60,
    timezone = "-05:00",
    diasDefecto = 30,
    permitirTodo = false,
    ahora = new Date(),
  } = {}) {
    const paso = Number(pasoMinutos);
    if (!Number.isInteger(paso) || paso < 1 || paso > 1440) {
      throw new Error("pasoMinutos debe ser un entero entre 1 y 1440");
    }

    const offsetMs = AmbientalModel.parseTimezoneOffsetMs(timezone);
    const pasoMs = paso * 60 * 1000;

    const match = {};
    if (sensor && sensor !== "Todos") {
      match.sensor_id = sensor;
    }

    let inicioDate = null;
    let finDate = null;

    if (fechaInicio) {
      inicioDate = new Date(fechaInicio);
      if (isNaN(inicioDate.getTime())) {
        throw new Error(`fechaInicio inválida: ${fechaInicio}`);
      }
    }

    if (fechaFin) {
      finDate = new Date(fechaFin);
      if (isNaN(finDate.getTime())) {
        throw new Error(`fechaFin inválida: ${fechaFin}`);
      }
    }

    if (inicioDate && finDate && inicioDate > finDate) {
      throw new Error("fechaInicio no puede ser posterior a fechaFin");
    }

    // Protección ante >1M documentos si no se envía rango explícito
    if (!inicioDate && !finDate && !permitirTodo) {
      const dias = Math.max(1, Number(diasDefecto) || 30);
      finDate = new Date(ahora);
      inicioDate = new Date(finDate.getTime() - dias * 24 * 60 * 60 * 1000);
    }

    if (inicioDate || finDate) {
      match.fecha = {};
      if (inicioDate) match.fecha.$gte = inicioDate;
      if (finDate) match.fecha.$lte = finDate;
    } else {
      match.fecha = { $type: "date" };
    }

    // Excluir nulos, strings, NaN y lecturas físicamente inválidas de sensores
    match.temperatura = { $type: "number", $gte: -50, $lte: 85 };
    match.humedad = { $type: "number", $gte: 0, $lte: 100 };

    const fechaMs = { $toLong: "$fecha" };
    const localMs = offsetMs === 0 ? fechaMs : { $add: [fechaMs, offsetMs] };
    const bucketLocalMs = {
      $subtract: [localMs, { $mod: [localMs, pasoMs] }],
    };
    const bucketUtcMs =
      offsetMs === 0 ? bucketLocalMs : { $subtract: [bucketLocalMs, offsetMs] };

    return {
      pipeline: [
        { $match: match },
        {
          $group: {
            _id: bucketUtcMs,
            temperatura: { $avg: "$temperatura" },
            humedad: { $avg: "$humedad" },
            minTemp: { $min: "$temperatura" },
            maxTemp: { $max: "$temperatura" },
            minHum: { $min: "$humedad" },
            maxHum: { $max: "$humedad" },
            totalLecturas: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ],
      meta: {
        pasoMinutos: paso,
        pasoMs,
        timezone,
        fechaInicio: inicioDate,
        fechaFin: finDate,
      },
    };
  }

  /**
   * Obtiene la serie temporal agregada en cubetas regulares (por defecto 1h)
   * con temperatura y humedad válidas para entrenar/evaluar Cadenas de Markov.
   */
  async getSerieMarkov(opciones = {}) {
    const { pipeline } = AmbientalModel.buildSerieMarkovPipeline(opciones);
    const resultados = await this.collection
      .aggregate(pipeline, { allowDiskUse: true })
      .toArray();

    return resultados.map((r) => ({
      timestamp: r._id,
      fecha: new Date(r._id),
      temperatura:
        r.temperatura != null ? Number(r.temperatura.toFixed(2)) : null,
      humedad: r.humedad != null ? Number(r.humedad.toFixed(2)) : null,
      minTemp: r.minTemp != null ? Number(r.minTemp.toFixed(2)) : null,
      maxTemp: r.maxTemp != null ? Number(r.maxTemp.toFixed(2)) : null,
      minHum: r.minHum != null ? Number(r.minHum.toFixed(2)) : null,
      maxHum: r.maxHum != null ? Number(r.maxHum.toFixed(2)) : null,
      totalLecturas: r.totalLecturas,
    }));
  }
}

module.exports = AmbientalModel;
