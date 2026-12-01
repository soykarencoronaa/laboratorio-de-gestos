# Makasan · Laboratorio de gestos

Aplicación web independiente para interpretar gestos de ambas manos con la cámara del navegador y enviar órdenes a la API de Vehículos IoT. La cámara y el análisis de imagen se ejecutan localmente en el navegador; la página no transmite fotografías ni video. Las órdenes se mandan a la API por HTTP REST y las señales/eventos se reciben por WebSocket seguro (WSS).

> **Importante:** este laboratorio puede enviar órdenes al vehículo que selecciones. El control comienza desactivado y requiere activación manual. Prueba únicamente en una zona despejada y con el vehículo inmovilizado durante la configuración.

## Contenido

- [Qué incluye](#qué-incluye)
- [Estructura del proyecto](#estructura-del-proyecto)
- [Requisitos](#requisitos)
- [Ejecución local](#ejecución-local)
- [Uso de la interfaz](#uso-de-la-interfaz)
- [Tabla de gestos y movimientos](#tabla-de-gestos-y-movimientos)
- [Comunicación con la API](#comunicación-con-la-api)
- [Publicación en IIS](#publicación-en-iis)
- [Privacidad y seguridad](#privacidad-y-seguridad)
- [Solución de problemas](#solución-de-problemas)

## Qué incluye

- Seguimiento de hasta dos manos con MediaPipe Tasks Vision.
- Clasificación geométrica local de posturas e inclinaciones.
- Calibración de postura neutra para las dos manos.
- Vista en vivo con estado de detección, gesto reconocido y movimiento más reciente.
- Catálogos de vehículos, comandos y demos obtenidos desde la API.
- Envío de movimientos y demos por REST.
- Recepción de eventos del vehículo por WSS.
- Pestaña **Movimientos e historial** con la tabla de gestos, eventos y último mensaje WSS.
- Interfaz fija, sin desplazamiento general, adaptada a escritorio y pantallas pequeñas.

## Estructura del proyecto

```text
laboratorio-de-gestos/
├── index.html              # Estructura de la página y pestañas
├── favicon.svg             # Icono del laboratorio
├── web.config              # Tipos MIME para módulos JavaScript en IIS
├── package.json            # Metadatos y comando opcional para pruebas
├── serve-local.mjs         # Servidor HTTP local sin dependencias
├── README.md               # Esta documentación
├── css/
│   └── app.css              # Diseño, distribución fija y estilos responsivos
├── js/
│   ├── app.js               # Estado de interfaz y coordinación del flujo
│   ├── api-client.js        # Solicitudes REST y validación de respuestas
│   ├── camera.js            # Permisos y ciclo de vida de la cámara
│   ├── config.js            # Host API, modelo y umbrales de gestos
│   ├── gesture-engine.js    # Calibración, rasgos y clasificación de gestos
│   ├── hand-tracker.js      # MediaPipe, detección y dibujo de landmarks
│   ├── ui.js                # Estado visual, mensajes e historial
│   └── ws-client.js         # Conexión WSS, filtrado y reconexión
└── tests/
    ├── api-ws.test.js       # Pruebas unitarias del cliente WebSocket/API
    └── gesture-engine.test.js # Pruebas de clasificación geométrica
```

El proyecto es estático y no tiene compilación. `serve-local.mjs` sirve los archivos durante el desarrollo; IIS sirve directamente `index.html`, `css/`, `js/` y `web.config`.

## Requisitos

- Node.js instalado para el servidor local (no se necesitan paquetes npm para servir la página).
- Navegador moderno con permiso de cámara y soporte WebGL.
- Conexión a internet para cargar Bootstrap, MediaPipe/WASM y el modelo desde sus CDN.
- Cámara visible para el navegador.
- API accesible por HTTPS y WSS.

La cámara funciona en un contexto seguro: `localhost` durante desarrollo o una página publicada con HTTPS.

## Ejecución local

Abre la carpeta del repositorio en Visual Studio Code. En la terminal integrada ejecuta:

```powershell
node .\serve-local.mjs
```

Abre `http://127.0.0.1:5500/`. Si el puerto 5500 ya está ocupado, inicia el servidor en el 5501:

```powershell
$env:PORT = "5501"
node .\serve-local.mjs
```

Luego abre `http://127.0.0.1:5501/`. Para detener el servidor, vuelve a su terminal y pulsa `Ctrl+C`.

## Uso de la interfaz

1. Abre **Control en vivo**.
2. Pulsa **Conectar API** y selecciona el vehículo. La página consulta los comandos y demos disponibles y abre WSS para ese vehículo.
3. Pulsa **Iniciar cámara** y coloca las dos manos completas dentro del encuadre.
4. Con ambas palmas abiertas en una postura cómoda, pulsa **Calibrar neutro**. La inclinación se mide con respecto a esta postura.
5. Si ejecutarás una demo, selecciónala en el campo **Demo**.
6. Confirma que los indicadores de API y WSS estén disponibles/en línea y que se detecten **2 manos**.
7. Pulsa **Activar control**. Los gestos solo envían órdenes cuando el modo API está conectado y el control está activado.
8. Consulta la pestaña **Movimientos e historial** para ver las posturas, la actividad reciente y el último mensaje recibido por WSS.

Los movimientos direccionales deben mantenerse estables aproximadamente 350 ms; LED/sonido, 600 ms; la doble pinza, 900 ms. Dos puños detienen el movimiento activo o cancelan una demo. Al volver a neutro o perder el seguimiento durante una acción, la página intenta enviar DETENER.

## Tabla de gestos y movimientos

Se requieren ambas manos visibles. Para los ocho movimientos individuales, una mano realiza la inclinación y la otra debe permanecer en neutro. Las etiquetas corresponden a la mano física clasificada por MediaPipe; la vista frontal está espejada para que el movimiento se vea como en un espejo.

| Mano que actúa | Postura | Acción de la excavadora | Código API |
|---|---|---|---:|
| Izquierda | Palma abierta; inclinar hacia delante | Avanzar | `0` |
| Izquierda | Palma abierta; inclinar hacia atrás | Retroceder | `2` |
| Izquierda | Palma abierta; inclinar a la izquierda | Girar izquierda | `3` |
| Izquierda | Palma abierta; inclinar a la derecha | Girar derecha | `4` |
| Derecha | Palma abierta; inclinar hacia delante | Subir brazo | `5` |
| Derecha | Palma abierta; inclinar hacia atrás | Bajar brazo | `6` |
| Derecha | Palma abierta; inclinar a la izquierda | Abrir pala | `7` |
| Derecha | Palma abierta; inclinar a la derecha | Cerrar pala | `8` |
| Ambas | Cerrar los dos puños | Detener / cancelar demo | `9` |
| Izquierda | Puño; derecha abierta y neutra | LED | `10` |
| Derecha | Puño; izquierda abierta y neutra | Sonido/volumen | `11` |
| Ambas | Hacer pinza pulgar–índice con ambas manos | Ejecutar demo seleccionada | Ruta de ejecución de demos |

Los códigos de la tabla son los valores `codigo` del catálogo de la API; **no son necesariamente el `id_comando` de la base de datos**. La página obtiene el `id_comando` correspondiente del catálogo activo y envía ese ID en el cuerpo REST.

## Comunicación con la API

La URL base está configurada en `js/config.js`:

```text
https://vehiculo-iot-corona.duckdns.org
```

El laboratorio usa estas operaciones:

| Método | Ruta | Uso |
|---|---|---|
| `GET` | `/` | Comprobar disponibilidad de la API |
| `GET` | `/api/vehiculos` | Cargar vehículos |
| `GET` | `/api/vehiculos/{id}/comandos` | Cargar comandos del vehículo |
| `GET` | `/api/vehiculos/{id}/demos` | Cargar demos del vehículo |
| `POST` | `/api/vehiculos/{id}/estado` | Enviar movimiento, LED, sonido o DETENER |
| `POST` | `/api/vehiculos/{id}/demos/{demo_id}/ejecutar` | Ejecutar una demo |
| `POST` | `/api/vehiculos/{id}/demos/cancelar` | Cancelar la demo activa y detener |
| `WS` | `/ws?id_vehiculo={id}` | Recibir eventos del vehículo por WSS |

El flujo de las órdenes es **gesto → clasificación en el navegador → solicitud REST a la API → evento publicado por la API → recepción en WSS**. El cliente WSS de esta página solo recibe eventos; no envía movimientos por el socket.

Postman conectado a `/ws?id_vehiculo=1` muestra los eventos que la API transmite, no funciona como inspector de las solicitudes REST del navegador. Para inspeccionar un `POST`, abre las herramientas del navegador, pestaña **Red**, filtro **Fetch/XHR**. Para ver mensajes difundidos, usa la conexión WebSocket de Postman.

El navegador debe tener permitido por CORS el origen exacto desde el que se sirve la página, y el servidor debe aceptar ese origen en el handshake de `/ws`. Para el dominio previsto, el origen es `https://vision-iot-karen.duckdns.org`. Los cambios de CORS/orígenes se hacen en el backend y requieren volver a desplegar/reiniciar la API.

## Publicación en IIS

1. Crea una carpeta independiente para el sitio, por ejemplo `C:\inetpub\wwwroot\makasan-cv-lab`.
2. Copia a la raíz de esa carpeta `index.html`, `favicon.svg`, `web.config` y las carpetas `css/` y `js/`.
3. En IIS crea un sitio nuevo con esa ruta física y una vinculación HTTP en puerto 80 para el host `vision-iot-karen.duckdns.org`.
4. Asegura que DuckDNS apunte a la IP pública vigente de EC2 y que los puertos TCP 80 y 443 estén permitidos en el grupo de seguridad de AWS y el firewall de Windows.
5. Obtén/instala un certificado TLS válido para `vision-iot-karen.duckdns.org` y agrega el enlace HTTPS en puerto 443. Si comparte IP/puerto con otro sitio HTTPS, usa SNI y el certificado correcto.
6. Abre `https://vision-iot-karen.duckdns.org`, recarga con `Ctrl+F5` y revisa que los recursos de `js/` y `css/` respondan correctamente.

`web.config` declara los tipos MIME `text/javascript` para `.js` y `.mjs`, necesarios para servir módulos en IIS. No se debe publicar `serve-local.mjs` como servidor ni copiar la aplicación dentro de la carpeta de archivos estáticos de la API.

## Privacidad y seguridad

- El video y los landmarks se procesan localmente y no se envían a la API.
- La página no incorpora credenciales de usuario ni tokens de dispositivo.
- Las peticiones HTTP operativas se hacen sin cookies (`credentials: omit`). La disponibilidad de cada ruta depende de la configuración y permisos del backend desplegado.
- El botón **Activar control** es una protección de la interfaz, no un mecanismo de autorización del servidor. CORS limita navegadores, pero no autentica clientes externos.
- No publiques tokens, contraseñas ni secretos del puente ESP en GitHub. El firmware/puente y las credenciales de infraestructura no forman parte de este repositorio.
- Una página con API pública para órdenes debe probarse considerando que clientes fuera de esta interfaz podrían intentar llamar directamente al backend; la validación real debe existir también en el servidor.

## Solución de problemas

### La cámara aparece pero marca `0 manos`

Coloca las manos completas dentro del área visible, con buena iluminación y separadas del rostro/fondo. El laboratorio necesita reconocer las dos manos simultáneamente.

### Se reconoce el gesto pero no aparece un `POST`

Confirma **Conectar API**, vehículo seleccionado, WSS en línea y **Activar control**. En Red → Fetch/XHR debe aparecer `POST /api/vehiculos/{id}/estado` o la ruta de demo. La pantalla **Estado en vivo** indica cuándo falta alguna condición.

### API o WSS falla desde el dominio publicado

Revisa consola y Red por errores CORS, respuesta HTTP o handshake WSS 403. Confirma que la versión de API desplegada permite el origen HTTPS exacto y el mismo `id_vehiculo` que usa la página/Postman.

### Funciona en local pero no abre la cámara publicada

Usa HTTPS y concede permiso de cámara al navegador. Las páginas HTTP públicas no se consideran un contexto seguro para `getUserMedia`.

### El evento llega a Postman, pero no hay movimiento físico

La recepción WSS confirma que la API publicó el evento, no que la ESP lo ejecutó. Verifica por separado que el puente USB esté conectado, autenticado para ese vehículo y escuchando los comandos en el servidor.

## Desarrollo y pruebas

El servidor local usa módulos nativos de Node.js. No requiere `npm install`. El proyecto incluye pruebas con el ejecutor integrado de Node (`node --test`), que se pueden correr desde la raíz del repositorio con:

```powershell
npm test
```
