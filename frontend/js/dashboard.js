let pageD = 1,
  chart,
  setPagerD;

const DASH_MARKOV_TTL_MS = 5 * 60 * 1000;
const dashMarkovCache = new Map();
const dashMarkovPending = new Set();

function initDashboard() {
  setPagerD = crearPager("#pager-dash", cargarDashboard);
  chart = new Chart($("#chart-live"), {
    type: "line",
    data: {
      labels: [],
      datasets: [
        {
          label: "Temperatura °C",
          data: [],
          borderColor: "#e4572e",
          yAxisID: "y",
          tension: 0.3,
        },
        {
          label: "Humedad %",
          data: [],
          borderColor: "#1f8a70",
          yAxisID: "y1",
          tension: 0.3,
        },
      ],
    },
    options: {
      maintainAspectRatio: false,
      animation: false,
      scales: {
        y: { position: "left" },
        y1: { position: "right", grid: { drawOnChartArea: false } },
      },
    },
  });
  $("#dash-ir-markov")?.addEventListener("click", () => {
    if (typeof cambiarVista === "function") cambiarVista("markov");
  });
  document.addEventListener("sensor", (e) => nuevoDato(e.detail));
}

function kpis(d) {
  if (d.temperatura != null)
    $("#dash-temp").textContent = val(d.temperatura, "°C");
  if (d.humedad != null) $("#dash-hum").textContent = val(d.humedad, "%");
  if (d.presion != null) $("#dash-pres").textContent = val(d.presion, "hPa");
  actualizarEstadoMarkovDashboard(d);
}

function actualizarEstadoMarkovDashboard(d) {
  const actEl = $("#dash-estado-actual");
  const predEl = $("#dash-estado-pred");
  if (!actEl || !predEl) return;

  const estado = clasificarEstadoLocal(d?.temperatura, d?.humedad);
  if (!estado) return;

  const nodoTxt = d.sensor_id ? ` · <span class="mac">${esc(d.sensor_id)}</span>` : "";
  actEl.innerHTML = `${badgeEstadoMarkov(estado)} <span class="small text-muted ms-1">${d.temperatura} °C · ${d.humedad} %${nodoTxt}</span>`;

  const sensorKey = d.sensor_id || "__todos__";
  const cacheado = dashMarkovCache.get(sensorKey);
  const vigente = cacheado && Date.now() - cacheado.ts < DASH_MARKOV_TTL_MS;

  if (vigente) {
    renderTendenciaDashboard(predEl, cacheado.modelo, estado.id, d.fecha ? new Date(d.fecha).getTime() : Date.now());
  } else {
    cargarModeloDashboard(d.sensor_id, estado.id);
  }
}

function renderTendenciaDashboard(predEl, modelo, estadoId, tsBase) {
  const sim = simularTrayectoriaLocal(modelo, estadoId, 1, tsBase);
  const p1 = sim?.pasos?.[0];
  if (!p1) {
    predEl.innerHTML = '<span class="text-muted small">Sin suficientes transiciones históricas.</span>';
    return;
  }
  const pct = (p1.estadoMasProbable.probabilidad * 100).toFixed(1);
  predEl.innerHTML = `${badgeEstadoMarkov(p1.estadoMasProbable)} <span class="small text-muted ms-1">Prob. <b>${pct}%</b> · ~${p1.temperaturaEsperada} °C · ~${p1.humedadEsperada} %</span>`;
}

async function cargarModeloDashboard(sensorId, estadoId) {
  const sensorKey = sensorId || "__todos__";
  if (dashMarkovPending.has(sensorKey)) return;
  dashMarkovPending.add(sensorKey);

  try {
    const ahora = new Date();
    const inicio = new Date(ahora.getTime() - 30 * 86400000);
    const { data: modelo } = await api.markovModelo({
      sensor: sensorId || "",
      fechaInicio: inicio.toISOString(),
      fechaFin: ahora.toISOString(),
      pasoMinutos: 60,
      horizonte: 1,
      incluirSerie: "false",
    });
    dashMarkovCache.set(sensorKey, { ts: Date.now(), modelo });

    const predEl = $("#dash-estado-pred");
    if (predEl && estadoId) {
      renderTendenciaDashboard(predEl, modelo, estadoId, Date.now());
    }
  } catch (e) {
    const predEl = $("#dash-estado-pred");
    if (predEl) {
      predEl.innerHTML = `<span class="text-muted small">Tendencia no disponible (${esc(e.message)})</span>`;
    }
  } finally {
    dashMarkovPending.delete(sensorKey);
  }
}

function nuevoDato(d) {
  kpis(d);
  chart.data.labels.push(
    new Date(d.fecha || Date.now()).toLocaleTimeString("es-PE"),
  );
  chart.data.datasets[0].data.push(d.temperatura ?? null);
  chart.data.datasets[1].data.push(d.humedad ?? null);
  if (chart.data.labels.length > 40) {
    chart.data.labels.shift();
    chart.data.datasets.forEach((s) => s.data.shift());
  }
  chart.update();
  if (pageD !== 1) return;
  const tbody = $("#tabla-dashboard");
  const tr = document.createElement("tr");
  tr.className = "fila-nueva";
  tr.innerHTML = rowLectura(
    { ...d, fecha: d.fecha || Date.now() },
    `<td><span class="mac">${esc(d.sensor_id)}</span></td><td class="text-muted">En vivo</td>`,
  );
  tbody.prepend(tr);
  if (tbody.children.length > LIMIT_DASHBOARD) tbody.lastChild.remove();
}

async function cargarDashboard(p = 1) {
  pageD = p;
  try {
    const { data, total } = await api.relacional(pageD, LIMIT_DASHBOARD);
    setPagerD(pageD, total ?? data.length, LIMIT_DASHBOARD);
    if (pageD === 1 && data[0]) kpis(data[0]);
    $("#tabla-dashboard").innerHTML = data.length
      ? data
          .map((d) => {
            const c = d.datos_origen?.ciudad
              ? esc(d.datos_origen.ciudad)
              : '<span class="text-muted">Sin asignar</span>';
            return `<tr>${rowLectura(d, `<td><span class="mac">${esc(d.sensor_id)}</span></td><td>${c}</td>`)}</tr>`;
          })
          .join("")
      : `<tr><td colspan="6" class="text-center text-muted py-3">Aún no hay lecturas.</td></tr>`;
  } catch (e) {
    $("#tabla-dashboard").innerHTML =
      `<tr><td colspan="6" class="text-danger py-3">No se pudo cargar: ${esc(e.message)}</td></tr>`;
  }
}
