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
    return "Modelo no habilitado en esta cuenta (Error 404).";
  }
  if (msg.includes("429") || msg.toLowerCase().includes("quota") || msg.toLowerCase().includes("rate limit")) {
    return "Límite de peticiones por minuto alcanzado (Error 429).";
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
    return "⚠️ *Diagnóstico:* Tu API Key guardada está incompleta. Usa /start para actualizarla.";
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
  const m = userData.metricas_rendimiento || {};

  // Leemos en tiempo real los eventos de HOY con sus IDs internos para permitir edición y eliminación
  const eventosHoyCalendar = userData.calendar_email 
    ? await leerCalendarioDia(userData.calendar_email, true) 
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
Hoy es: ${ahoraPeru}

=== AGENDA REAL DE HOY EN SU GOOGLE CALENDAR (CON IDs PARA EDITAR/ELIMINAR) ===
${eventosHoyCalendar}

=== PERFIL Y PRIORIDADES DEL ESTUDIANTE (FIREBASE) ===
${prioridades}

=== MÉTRICAS REALES ACUMULADAS EN FIREBASE (VICTORIAS VS. RETROCESOS) ===
• Jornadas al 100%: ${m.cumplidos || 0} | Parciales: ${m.parciales || 0} | Fallidas: ${m.fallidos || 0}
• Bloques de estudio/proyectos completados: ${m.bloques_estudio || 0}
• Tiempo total de ejercicio acumulado: ${m.minutos_ejercicio || 0} minutos
• Días cumpliendo hábitos (alimentación/hidratación): ${m.dias_habitos_ok || 0}
• Retrocesos o tropiezos registrados: ${m.retrocesos || 0}
${m.peso_actual ? `• Último peso registrado: ${m.peso_actual} kg` : ''}

=== BITÁCORA DEL DÍA Y MEMORIA ACTIVA (FIREBASE) ===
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
      const model = genAI.getGenerativeModel({ 
        model: nombreModelo,
        generationConfig: {
          maxOutputTokens: 4096,
          temperature: 0.7
        }
      });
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
    `⚠️ *Diagnóstico del sistema IA:*\n` +
    `Los 4 modelos gratuitos reportaron saturación temporal:\n\n` +
    `${registroFallos.join("\n")}\n\n` +
    `Por favor, intenta nuevamente en 15 segundos.`
  );
}

module.exports = { procesarConIA };
