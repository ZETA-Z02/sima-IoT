// =====================================================================
// CONFIGURACIÓN DE CONEXIÓN AL BACKEND
// Si la app se sirve desde el mismo servidor Node (puerto 3000),
// se autodetecta. Si se sirve desde Apache u otro servidor web,
// ajusta BACKEND_HOST y BACKEND_PORT manualmente.
// =====================================================================
const BACKEND_PORT = "3000";
const USE_HTTPS    = false;

// Autodetección: si la página se carga desde el puerto 3000 (Node),
// usa el mismo host y puerto. Si viene de otro puerto (ej. Apache 80),
// sigue usando el mismo hostname pero con el puerto del backend.
const _host = (typeof window !== "undefined" && window.location.hostname) || "localhost";
const _currentPort = (typeof window !== "undefined" && window.location.port) || "";

const proto   = USE_HTTPS ? "https" : "http";
const BASE_URL = `${proto}://localhost:${BACKEND_PORT}`;
const API_URL  = `${BASE_URL}/api`;

const LIMIT_DASHBOARD = 15;
const LIMIT_NODO      = 10;
const LIMIT_ANALISIS  = 1000; // máx. lecturas crudas por consulta
