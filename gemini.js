const { GoogleGenerativeAI } = require("@google/generative-ai");
const { reglasBase } = require("./prompts");
const { leerCalendarioDia } = require("./calendar");

// Cascada estricta con los 4 modelos gratuitos vigentes
const MODELOS_CASCADA = [
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite"
];

function diagnosticarErrorGemini(error) {
  const msg = (error && error.message) ? error.message : String(error);
  if (msg.includes("400") && msg.toLowerCase().includes("api key")) {
    return "API Key inválida o mal copiada (Error 400).";
  }
  if (msg.includes("403")) {
    return "Permiso denegado en la API Key (Error 403).";
  }
  if (msg.includes("404") || msg.toLowerCase().includes("not found")) {
    return "Modelo no encontrado o no habilitado (Error 404).";
  }
  if (msg.includes("429") || msg.toLowerCase().includes("quota") || msg.toLowerCase().includes("rate limit")) {
    return "Límite de peticiones alcanzado en este modelo (Error 429).";
  }
  if (msg.includes("503") || msg.toLowerCase().includes("overloaded") || msg.toLowerCase().includes("high demand")) {
    return "Servidor saturado por alta demanda (Error 503).";
  }
  if (msg.includes("400")) {
    return `Formato rechazado (Error 400: ${msg.slice(0, 90)})`;
  }
  return `Detalle técnico: ${msg.slice(0, 120)}`;
}

async function procesarConIA(apiKeyUsuario, itemsAgrupados, userData) {
  if (!apiKeyUsuario || apiKeyUsuario.trim().length < 15) {
    return "⚠️ [DIAGNÓSTICO]: Tu API Key guardada en Firebase está vacía o incompleta. Usa /start para actualizarla.";
  }

  const textos = [];
  const archivosMultimedia = [];

  for (const item of itemsAgrupados) {
    if (typeof item === "string") {
      textos.push(item);
    } else if (item && item.tipo === "texto") {
      textos.push(item.contenido);
    } else if (item && item.inlineData) {
      archivosMultimedia.push({ inlineData: item.inlineData });
      if (item.caption) textos.push(item.caption);
    }
  }

  const mensajeActual = textos.length > 0 
    ? textos.join("\n") 
    : "Analiza el archivo multimedia (audio o imagen) adjunto y procede según tus reglas.";

  const prioridades = userData.prioridades_texto || "No especificadas";
  const resumenMemoria = userData.resumen_memoria || "Sin resumen previo.";
  const historial = userData.historial_activo || [];
  const metricas = userData.metricas_rendimiento || { cumplidos: 0, parciales: 0, fallidos: 0, total_checkins: 0 };

  // Leemos en tiempo real los eventos de HOY del Google Calendar del usuario
  const eventosHoyCalendar = userData.calendar_email 
    ? await leerCalendarioDia(userData.calendar_email) 
    : "Sin correo de calendario configurado.";

  const ahoraPeru = new Date().toLocaleString("es-PE", { 
    timeZone: "America/Lima", 
    dateStyle: "full", 
    timeStyle: "short" 
  });

  const textoHistorial = historial.length > 0
    ? historial.map(h => `Estudiante: ${h.usuario}\nKAIROS AI: ${h.kairos}`).join("\n---\n")
    : "Inicio de la conversación.";

  const promptCompleto = `
${reglasBase}

=== FECHA Y HORA EXACTA ACTUAL (PERÚ) ===
Hoy es: ${ahoraPeru} (Usa esta fecha y hora como referencia exacta para calcular "hoy", "mañana", "3 semanas seguidas", etc.)

=== AGENDA REAL DE HOY EN SU GOOGLE CALENDAR ===
${eventosHoyCalendar}

=== PERFIL Y PRIORIDADES DEL ESTUDIANTE (FIREBASE) ===
${prioridades}

=== REGISTRO DE PROGRESO Y VICTORIAS EN FIREBASE (EVIDENCIA REAL) ===
Días cumplidos al 100%: ${metricas.cumplidos} | Días parciales: ${metricas.parciales} | Días fallidos: ${metricas.fallidos} | Check-ins totales: ${metricas.total_checkins}

=== RESUMEN DE MEMORIA IMPORTANTE (LARGO PLAZO) ===
${resumenMemoria}

=== HISTORIAL RECIENTE DE LA CONVERSACIÓN (NO OLVIDAR) ===
${textoHistorial}

=== NUEVO MENSAJE / AUDIO / CITA DEL ESTUDIANTE ===
${mensajeActual}
`;

  const contenidoEnviar = [promptCompleto, ...archivosMultimedia];
  const genAI = new GoogleGenerativeAI(apiKeyUsuario.trim());
  const registroFallos = [];

  for (const nombreModelo of MODELOS_CASCADA) {
    try {
      console.log(`🔄 Intentando con modelo: ${nombreModelo}...`);
      const model = genAI.getGenerativeModel({ model: nombreModelo });
      const result = await model.generateContent(contenidoEnviar);
      const response = await result.response;
      const textoRespuesta = response.text();

      console.log(`✅ Respuesta exitosa usando: ${nombreModelo}`);
      return textoRespuesta;
    } catch (error) {
      const causaExacta = diagnosticarErrorGemini(error);
      console.warn(`⚠️ Falló ${nombreModelo} -> ${causaExacta}`);
      registroFallos.push(`• *${nombreModelo}:* ${causaExacta}`);

      if (causaExacta.includes("API Key inválida") || causaExacta.includes("Permiso denegado")) {
        break;
      }
    }
  }

  return (
    `⚠️ *Diagnóstico exacto de conexión IA:*\n` +
    `Probé los 4 modelos gratuitos en cascada y ningún servidor respondió:\n\n` +
    `${registroFallos.join("\n")}\n\n` +
    `💡 *Solución:* Dale 15 segundos de respiro o verifica tu clave con /start.`
  );
}

module.exports = { procesarConIA };