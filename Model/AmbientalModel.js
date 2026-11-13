const { MongoClient } = require("mongodb");

class AmbientalModel {
  constructor() {
    this.client = new MongoClient(process.env.MONGO_URL);
    this.db = this.client.db(process.env.DATABASE);
    this.collection = this.db.collection("ambientalData");
  }

  async connect() {
    await this.client.connect();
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

    const resultados = await this.collection.aggregate(pipeline).toArray();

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
}

module.exports = AmbientalModel;
