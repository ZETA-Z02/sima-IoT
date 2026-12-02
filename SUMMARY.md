# Resumen del Proyecto: sima-IoT

**sima-IoT** es una plataforma integral de Internet de las Cosas (IoT) diseñada para la recolección, almacenamiento, visualización y gestión de datos de sensores ambientales (como temperatura) en tiempo real.

## Arquitectura del Sistema

El proyecto se divide en tres componentes principales:

### 1. Backend (Servidor Node.js)
Ubicado en el archivo raíz e `index.js`, utiliza las siguientes tecnologías:
- **Express:** Para manejar la API REST.
- **MongoDB:** Para el almacenamiento persistente de datos (lecturas, nodos y usuarios).
- **MQTT:** Protocolo de comunicación ligero utilizado para recibir datos de los dispositivos ESP32.
- **Socket.io:** Para la comunicación bidireccional en tiempo real con el frontend.

**Funcionalidades Clave:**
- Escucha mensajes MQTT y los procesa (soporta JSON y valores numéricos simples).
- Almacena automáticamente las lecturas en la base de datos.
- Notifica al frontend en tiempo real cuando llega un nuevo dato.
- Ofrece una API REST robusta con soporte para paginación, filtrado avanzado (por sensor, temperatura, fecha y hora) y agregación de datos.

### 2. Frontend (Panel de Control)
Ubicado en la carpeta `frontend/`:
- **Interfaz Web:** Desarrollada con HTML, CSS y JavaScript.
- **Visualización:** Paneles para ver datos en tiempo real, análisis histórico y gestión de dispositivos.
- **Módulos JS:** Organizados por funcionalidad (`api.js`, `dashboard.js`, `nodos.js`, `usuarios.js`, etc.).

### 3. Dispositivos (ESP32)
Ubicado en la carpeta `esp32/`:
- **Firmware:** Archivos `.ino` (Arduino) que configuran los microcontroladores ESP32 para leer sensores y publicar los datos en un broker MQTT.

## Modelos de Datos
- **Ambiental:** Registra lecturas de sensores (temperatura, humedad, ID del sensor, fecha/hora).
- **NodoSensor:** Gestiona la información de los dispositivos físicos (ubicación, estado, nombre).
- **Usuario:** Maneja el registro y gestión de usuarios del sistema.

## API Endpoints Principales
- `GET /api/datos`: Obtiene lecturas ambientales (con paginación).
- `GET /api/datos/filtrar`: Filtros avanzados de datos históricos.
- `GET /api/datos/agrupado`: Estadísticas agrupadas por tiempo.
- `CRUD /api/nodos`: Gestión de dispositivos sensores.
- `CRUD /api/usuarios`: Gestión de usuarios.

## Flujo de Datos
1. El **ESP32** lee el sensor y publica vía **MQTT**.
2. El **Backend** recibe el mensaje, lo limpia y lo guarda en **MongoDB**.
3. El **Backend** emite un evento vía **Socket.io**.
4. El **Frontend** recibe el evento y actualiza la gráfica/tabla al instante sin recargar la página.
