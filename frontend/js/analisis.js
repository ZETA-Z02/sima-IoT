const charts = {};
let filas = [];
let rangoSeleccionado = "24h";

const METRICAS = [
  { id: "c-temp", key: "temperatura", unidad: "°C", color: "#e4572e", label: "Temperatura" },
  { id: "c-hum", key: "humedad", unidad: "%", color: "#1f8a70", label: "Humedad" },
  { id: "c-pres", key: "presion", unidad: "hPa", color: "#4c5fd5", label: "Presión" },
];

function initAnalisis() {
  const form = $("#form-filtros");
  if (!form) return;

  // Enviar formulario (Aplicar filtros)
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    aplicar();
  });

  // Limpiar filtros y regresar a vista predeterminada (24 horas)
  $("#f-limpiar")?.addEventListener("click", () => {
    form.reset();
    marcarRangoActivo("24h");
    configurarRango("24h");
    aplicar();
  });

  // Descargar CSV
  $("#f-csv")?.addEventListener("click", descargarCSV);

  // Cambios reactivos en sensor o modo de agrupación
  $("#f-sensor")?.addEventListener("change", () => aplicar());
  $("#f-agrupacion")?.addEventListener("change", () => aplicar());

  // Si el usuario cambia las fechas manualmente, desmarcamos los botones rápidos
  $("#f-desde")?.addEventListener("change", () => marcarRangoActivo(null));
  $("#f-hasta")?.addEventListener("change", () => marcarRangoActivo(null));

  // Botones de rangos rápidos (1h, hoy, 24h, 7d, 30d)
  document.querySelectorAll("[data-rango]").forEach((b) => {
    b.addEventListener("click", () => {
      const r = b.dataset.rango;
      marcarRangoActivo(r);
      configurarRango(r);
      aplicar();
    });
  });
}

function marcarRangoActivo(rango) {
  rangoSeleccionado = rango;
  document.querySelectorAll("[data-rango]").forEach((btn) => {
    if (btn.dataset.rango === rango) {
      btn.classList.add("btn-dark", "text-white");
      btn.classList.remove("btn-outline-dark");
    } else {
      btn.classList.remove("btn-dark", "text-white");
      btn.classList.add("btn-outline-dark");
    }
  });
}

function configurarRango(r) {
  const ahora = new Date();
  const ini = new Date(ahora);

  if (r === "1h") {
    ini.setHours(ini.getHours() - 1);
    if ($("#f-agrupacion")) $("#f-agrupacion").value = "hora";
  } else if (r === "hoy") {
    ini.setHours(0, 0, 0, 0);
    if ($("#f-agrupacion")) $("#f-agrupacion").value = "hora";
  } else if (r === "24h") {
    ini.setHours(ini.getHours() - 24);
    if ($("#f-agrupacion")) $("#f-agrupacion").value = "hora";
  } else if (r === "7d") {
    ini.setDate(ini.getDate() - 7);
    if ($("#f-agrupacion")) $("#f-agrupacion").value = "dia";
  } else if (r === "30d") {
    ini.setDate(ini.getDate() - 30);
    if ($("#f-agrupacion")) $("#f-agrupacion").value = "dia";
  }

  const desdeEl = $("#f-desde");
  const hastaEl = $("#f-hasta");
  if (desdeEl) desdeEl.value = toLocalInput(ini);
  if (hastaEl) hastaEl.value = toLocalInput(ahora);
}

async function cargarAnalisis() {
  try {
    const { data } = await api.nodos();
    const sel = $("#f-sensor");
    if (sel && data) {
      const actual = sel.value;
      sel.innerHTML =
        '<option value="">Todos los nodos</option>' +
        data.map((n) => `<option value="${esc(n.mac_address)}">${esc(n.mac_address)} (${esc(n.ciudad || "Sin ciudad")})</option>`).join("");
      sel.value = actual;
    }
  } catch (e) {
    console.warn("No se pudieron cargar nodos para el filtro:", e);
  }

  // Si aún no hay fechas configuradas, inicializar con las últimas 24 horas
  if (!$("#f-desde")?.value && !$("#f-hasta")?.value) {
    marcarRangoActivo("24h");
    configurarRango("24h");
  }

  await aplicar();
}

async function aplicar() {
  const desde = $("#f-desde")?.value || "";
  const hasta = $("#f-hasta")?.value || "";
  const sensor = $("#f-sensor")?.value || "";
  const tempMin = $("#f-tempmin")?.value || "";
  const horaInicio = $("#f-hdesde")?.value || "";
  const horaFin = $("#f-hhasta")?.value || "";
  let agrupacion = $("#f-agrupacion")?.value || "auto";

  // Determinar agrupación automática si corresponde
  if (agrupacion === "auto") {
    if (desde && hasta) {
      const diffHoras = (new Date(hasta) - new Date(desde)) / (1000 * 60 * 60);
      agrupacion = diffHoras <= 36 ? "hora" : "dia";
    } else if (rangoSeleccionado === "7d" || rangoSeleccionado === "30d") {
      agrupacion = "dia";
    } else {
      agrupacion = "hora";
    }
  }

  // Actualizar badge informativo en pantalla
  actualizarBadgesYSubtitulos(agrupacion);

  const params = {
    sensor,
    tempMin,
    horaInicio,
    horaFin,
  };

  if (desde) params.fechaInicio = new Date(desde).toISOString();
  if (hasta) params.fechaFin = new Date(hasta).toISOString();

  const aviso = $("#an-aviso");
  if (aviso) aviso.textContent = "Consultando datos de sensores...";

  try {
    let rows = [];
    let totalMuestras = 0;

    if (agrupacion === "raw") {
      params.limit = LIMIT_ANALISIS || 1000;
      const res = await api.filtrar(params);
      rows = (res.data || []).slice().sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
      totalMuestras = res.total || rows.length;
    } else {
      params.agrupacion = agrupacion;
      const res = await api.agrupado(params);
      const resData = res.data;
      rows = Array.isArray(resData) ? resData : (resData?.data || []);
      totalMuestras = resData?.totalLecturas ?? res.total ?? rows.reduce((s, r) => s + (r.totalLecturas || 1), 0);
    }

    filas = rows;
    const btnCsv = $("#f-csv");
    if (btnCsv) btnCsv.disabled = rows.length === 0;

    if (!rows.length) {
      if (aviso) {
        aviso.textContent = "No hay lecturas disponibles para los filtros seleccionados. Prueba ampliar el rango de fechas.";
      }
      limpiarGraficos();
      return;
    }

    const descAgrup = agrupacion === "hora" ? "horas" : (agrupacion === "dia" ? "días" : "lecturas");
    const descProm = agrupacion === "raw" ? "" : ` (promedios calculados a partir de ${totalMuestras} lecturas registradas)`;
    if (aviso) {
      aviso.textContent = `Mostrando ${rows.length} ${descAgrup}${descProm}.`;
    }

    mostrarEstadisticas(rows);
    dibujar(rows, agrupacion);
  } catch (e) {
    if (aviso) aviso.textContent = "Error al consultar los datos: " + e.message;
    toast("No se pudo consultar: " + e.message, true);
  }
}

function actualizarBadgesYSubtitulos(agrupacion) {
  const badge = $("#badge-agrupacion");
  let textoModo = "";
  let claseBadge = "badge px-3 py-2 ";

  if (agrupacion === "hora") {
    textoModo = "Promedio por hora";
    claseBadge += "bg-primary";
  } else if (agrupacion === "dia") {
    textoModo = "Promedio por día";
    claseBadge += "bg-success";
  } else {
    textoModo = "Lecturas individuales (sin agrupar)";
    claseBadge += "bg-secondary";
  }

  if (badge) {
    badge.textContent = textoModo;
    badge.className = claseBadge;
  }

  const subTexto = agrupacion === "hora" ? "Promedio por hora" : (agrupacion === "dia" ? "Promedio por día" : "Lecturas individuales");
  const st = $("#sub-temp"), sh = $("#sub-hum"), sp = $("#sub-pres");
  if (st) st.textContent = subTexto;
  if (sh) sh.textContent = subTexto;
  if (sp) sp.textContent = subTexto;
}

function mostrarEstadisticas(rows) {
  const cont = $("#an-stats");
  if (!cont) return;
  cont.innerHTML = "";

  METRICAS.forEach((m) => {
    const vals = rows.map((r) => r[m.key]).filter((v) => typeof v === "number" && !isNaN(v));
    if (vals.length) {
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
      const min = Math.min(...vals);
      const max = Math.max(...vals);
      cont.insertAdjacentHTML(
        "beforeend",
        `<div class="col-md-4">
          <div class="stat" style="--c:${m.color}">
            <small class="fw-semibold">${m.label}</small>
            <div class="mt-1">
              Mín <b>${min.toFixed(1)}</b> · Prom <b>${avg.toFixed(1)}</b> · Máx <b>${max.toFixed(1)}</b> ${m.unidad}
            </div>
          </div>
        </div>`,
      );
    }
  });
}

function formatearEtiqueta(r, agrupacion, totalPuntos) {
  const fechaObj = new Date(r.fecha || (r.periodo ? r.periodo.replace(" ", "T") + ":00" : Date.now()));

  if (agrupacion === "dia") {
    // Para días: "12 nov" o "12/11"
    return fechaObj.toLocaleDateString("es-PE", { day: "2-digit", month: "short" });
  }

  if (agrupacion === "hora") {
    // Si hay más de 30 horas, incluir fecha corta + hora: "12/11 14:00"
    if (totalPuntos > 30) {
      return fechaObj.toLocaleDateString("es-PE", { day: "2-digit", month: "2-digit" }) +
        " " +
        fechaObj.toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit" });
    }
    // Para 24 horas: "14:00"
    return fechaObj.toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit" });
  }

  // Lecturas crudas
  return fechaObj.toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function formatearTooltipTitulo(r, agrupacion) {
  const fechaObj = new Date(r.fecha || (r.periodo ? r.periodo.replace(" ", "T") + ":00" : Date.now()));

  if (agrupacion === "dia") {
    return fechaObj.toLocaleDateString("es-PE", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  }

  if (agrupacion === "hora") {
    return fechaObj.toLocaleDateString("es-PE", {
      day: "numeric",
      month: "short",
      year: "numeric",
    }) + " a las " + fechaObj.toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit" }) + " h";
  }

  return fechaObj.toLocaleString("es-PE");
}

function dibujar(rows, agrupacion) {
  const labels = rows.map((r) => formatearEtiqueta(r, agrupacion, rows.length));

  METRICAS.forEach((m) => {
    const canvas = $("#" + m.id);
    if (!canvas) return;

    charts[m.id]?.destroy();

    const dataPoints = rows.map((r) => r[m.key] ?? null);

    charts[m.id] = new Chart(canvas, {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: `${m.label} (${m.unidad})`,
            data: dataPoints,
            borderColor: m.color,
            backgroundColor: m.color + "22",
            fill: true,
            pointRadius: rows.length > 80 ? 1 : 4,
            pointHoverRadius: 6,
            pointBackgroundColor: m.color,
            tension: 0.25,
            spanGaps: true,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 300 },
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: (context) => {
                const idx = context[0]?.dataIndex;
                if (idx != null && rows[idx]) {
                  return formatearTooltipTitulo(rows[idx], agrupacion);
                }
                return context[0]?.label || "";
              },
              label: (context) => {
                const idx = context.dataIndex;
                const r = rows[idx];
                const valor = context.parsed.y;
                if (valor == null) return "Sin datos";

                const descModo = agrupacion === "hora" ? "Promedio por hora" : (agrupacion === "dia" ? "Promedio por día" : "Lectura");
                return ` ${descModo}: ${valor.toFixed(1)} ${m.unidad}`;
              },
              afterLabel: (context) => {
                const idx = context.dataIndex;
                const r = rows[idx];
                const extras = [];

                if (r?.totalLecturas && agrupacion !== "raw") {
                  extras.push(` Muestras promediadas: ${r.totalLecturas}`);
                }
                if (m.key === "temperatura" && r?.minTemp != null && r?.maxTemp != null) {
                  extras.push(` Rango registrado: ${r.minTemp}°C - ${r.maxTemp}°C`);
                }
                return extras;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              maxTicksLimit: agrupacion === "dia" ? 15 : 12,
              maxRotation: 0,
            },
          },
          y: {
            grid: { color: "#eef2f5" },
            ticks: {
              callback: (v) => `${v} ${m.unidad}`,
            },
          },
        },
      },
    });
  });
}

function limpiarGraficos() {
  $("#an-stats").innerHTML = "";
  METRICAS.forEach((m) => {
    charts[m.id]?.destroy();
    const canvas = $("#" + m.id);
    if (canvas) {
      charts[m.id] = new Chart(canvas, {
        type: "line",
        data: { labels: [], datasets: [] },
        options: {
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
        },
      });
    }
  });
}

function descargarCSV() {
  if (!filas.length) return;

  const esAgrupado = filas[0].periodo !== undefined;
  let cabecera = "";
  let lineas = [];

  if (esAgrupado) {
    cabecera = "periodo,fecha_referencia,temperatura_promedio,humedad_promedio,presion_promedio,total_lecturas\n";
    lineas = filas.map((r) =>
      [
        r.periodo,
        r.fecha ? new Date(r.fecha).toISOString() : "",
        r.temperatura ?? "",
        r.humedad ?? "",
        r.presion ?? "",
        r.totalLecturas ?? "",
      ].join(","),
    );
  } else {
    cabecera = "fecha,sensor_id,temperatura,humedad,presion\n";
    lineas = filas.map((r) =>
      [
        new Date(r.fecha).toISOString(),
        r.sensor_id ?? "",
        r.temperatura ?? "",
        r.humedad ?? "",
        r.presion ?? "",
      ].join(","),
    );
  }

  const csvContent = cabecera + lineas.join("\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const a = Object.assign(document.createElement("a"), {
    href: URL.createObjectURL(blob),
    download: `sima_iot_analisis_${new Date().toISOString().slice(0, 10)}.csv`,
  });
  a.click();
  URL.revokeObjectURL(a.href);
}
