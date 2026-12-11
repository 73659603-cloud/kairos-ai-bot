# ⚡ KAIROS AI — Asistente de Productividad y Google Calendar en Telegram

Bot de Telegram desarrollado en **Node.js** que integra **Google Calendar**, **Gemini AI** y **Firebase Firestore** para organizar horarios, registrar hábitos diarios y medir consistencia real mediante mensajes de texto, notas de voz o imágenes. Diseñado con arquitectura modular multiusuario para operar 24/7 en infraestructura gratuita (**Oracle Cloud VPS** + capa gratuita de Gemini/Firebase).

🤖 **Probar bot en Telegram:** [@KairosAIBot](https://t.me/KairosAI_peru_bot) *(cada usuario conecta su propio Google Calendar y su API Key gratuita de Gemini)*

---

## 📸 Vista Previa

| Guía Rápida y Comandos | Gestión de Cuenta y Módulos |
| :---: | :---: |
| <img src="capturas/guia.jpeg" width="270" alt="Guía rápida KAIROS AI"> | <img src="capturas/cuenta.jpeg" width="270" alt="Cuenta activa KAIROS AI"> |

---

## ✨ Características Principales

* **Gestión Completa de Google Calendar (Voz, Texto e Imagen):** Creación, edición y eliminación de bloques horarios en lenguaje natural (ej. *"Agenda estudiar mañana de 4pm a 6pm"* o enviando una foto de un horario), con detección de cruces, etiquetas de color y confirmación previa con botones interactivos.
* **Arquitectura Multiusuario y Privacidad (BYOK):** Cada usuario vincula su propio correo de Calendar y su propia clave gratuita de Google AI Studio. Las API Keys se cifran en reposo con **AES-256-CBC** en Firebase y el mensaje original se elimina del chat automáticamente al registrarse.
* **7 Hábitos y Contadores Opcionales (`/modulos`):** Seguimiento personalizable por botones o plantilla rápida de **Calorías por rango inteligente** (ej. `1700–1900 kcal`), **Proteína**, **Agua**, **Ejercicio**, **Sueño**, **Lectura** y **Bloques de enfoque**, con soporte para correcciones y restas en lenguaje natural.
* **Consistencia Real y Balance Semanal (`/progreso`):** Cálculo acumulado de cumplimiento sin rachas frágiles, registro de avance por áreas/proyectos en ventana móvil de 7 días y generación dinámica de gráficos con **QuickChart.io**.
* **Alta Disponibilidad y Bajo Consumo:**
  * Respaldo automático en cascada entre **4 modelos gratuitos de Gemini** (`gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.5-flash-lite`) con memoria temporal del último modelo estable.
  * Caché en memoria RAM (30 min) y cliente JWT *Singleton* para reducir llamadas a Google Calendar.
  * Priorización de red **IPv4** (`dns.setDefaultResultOrder('ipv4first')`) para evitar latencia en entornos VPS de Oracle Cloud.
* **Automatizaciones Programadas (Zona Horaria Perú `America/Lima`):** Reporte matutino con pronóstico del clima local (**Open-Meteo**), cierre de jornada nocturno, resumen semanal los domingos y reinicio automático de contadores diarios.

---

## 💬 Comandos Principales

| Comando | Descripción |
| :--- | :--- |
| `/start` | Configurar cuenta en 3 pasos o actualizar correo / API Key por separado |
| `/mi_dia` | Ver eventos pendientes del resto del día y clima local |
| `/modulos` | Activar, apagar o editar metas de los 7 hábitos opcionales |
| `/prioridades` | Definir no negociables, proyectos con porcentaje y bloques de energía |
| `/progreso` | Consultar tablero de consistencia acumulada, balance de 7 días y gráfico |
| `/freno` | Activar *Modo Día Lento* (oculta tareas secundarias por hoy) |
| `/pausa` / `/procesar` | Acumular varios audios, textos o fotos antes de analizarlos juntos |
| `/probar_quizz` | Ejecutar manualmente el cierre de jornada |
| `/guia` | Mostrar guía rápida de uso y colores disponibles de Calendar |
| `/cancelar` | Detener cualquier operación en curso y limpiar la cola |

---

## 🛠️ Stack Tecnológico

* **Runtime & Bot:** Node.js, `node-telegram-bot-api`, `node-cron`
* **Inteligencia Artificial:** Google Generative AI SDK (`@google/generative-ai`) — soporte multimodal (texto, audio OGG/MP3 e imágenes)
* **Base de Datos y Seguridad:** Firebase Firestore (`firebase-admin`), cifrado nativo `crypto` (AES-256-CBC)
* **APIs Externas:** Google Calendar API v3 (`googleapis`), QuickChart.io, Open-Meteo API
* **Infraestructura:** Ubuntu 22.04 en Oracle Cloud Free Tier administrado con **PM2**

---

## 📁 Estructura del Proyecto

```text
/
├── index.js        # Comandos de Telegram, menús interactivos y tareas programadas (cron)
├── handler.js      # Buffer de mensajes, descarga multimedia, extracción JSON y flujo de confirmación
├── gemini.js       # Conexión con Gemini API, manejo de timeouts y cascada de respaldo
├── calendar.js     # Integración con Google Calendar API v3 y caché en RAM
├── firebase.js     # Persistencia en Firestore, cifrado AES-256 y evaluación diaria de hábitos
├── charts.js       # Generación de URLs de gráficos de progreso con QuickChart.io
├── prompts.js      # Construcción dinámica de reglas del sistema según perfil y módulos activos
├── capturas/       # Capturas de pantalla para documentación
└── package.json    # Dependencias del proyecto
