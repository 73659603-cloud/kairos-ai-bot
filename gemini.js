const { GoogleGenerativeAI } = require("@google/generative-ai");
const { reglasBase, reglasConPrioridades, reglasExtraHeldyn } = require("./prompts");
const { leerCalendarioDia } = require("./calendar");
const { obtenerFechaHoyPeru } = require("./firebase");

// Cascada estricta con los 4 modelos gratuitos vigentes
const MODELOS_CASCADA = [
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite"
];

// Límite estricto por modelo para evitar esperas de 3-10 minutos
const TIMEOUT_MODELO_MS = 18000;
const TIMEOUT_VALIDACION_MS = 10000;

// Recuerda qué modelo respondió bien hace poco para no perder segundos tropezando con modelos saturados
let ultimoModeloExitoso = null;
let timestampModeloExitoso = 0;
const STICKY_MODEL_TTL_MS = 10 * 60 * 1000;

function conTimeout(promesa, ms, etiqueta) {
  return Promise.race([
    promesa,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`Timeout (${ms / 1000}s) en ${etiqueta}`)), ms)
    )
  ]);
}

function obtenerOrdenModelos() {
  if (
    ultimoModeloExitoso &&
    (Date.now() - timestampModeloExitoso < STICKY_MODEL_TTL_MS) &&
    MODELOS_CASCADA.includes(ultimoModeloExitoso)
  ) {
    return [
      ultimoModeloExitoso,
      ...MODELOS_CASCADA.filter(m => m !== ultimoModeloExitoso)
    ];
  }
  return MODELOS_CASCADA;
}

function diagnosticarErrorGemini(error) {
  const msg = (error && error.message) ? error.message : String(error);
  if (msg.includes("Timeout")) {
    return "Sin respuesta a tiempo (Timeout).";
  }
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

// Prueba rápida para validar la API Key en el Paso 3 de /start (con timeout de 10s)
async function validarApiKeyGemini(apiKeyUsuario) {
  if (!apiKeyUsuario || apiKeyUsuario.trim().length < 15) {
    return { valida: false, error: "La API Key es demasiado corta." };
  }

  const genAI = new GoogleGenerativeAI(apiKeyUsuario.trim());
  const modeloRapido = "gemini-3.5-flash-lite";

  try {
    const model = genAI.getGenerativeModel({
      model: modeloRapido,
      generationConfig: { maxOutputTokens: 5 }
    });
    await conTimeout(model.generateContent("OK"), TIMEOUT_VALIDACION_MS, modeloRapido);
    return { valida: true };
  } catch (error) {
    const causa = diagnosticarErrorGemini(error);
    if (causa.includes("API Key inválida") || causa.includes("Permiso denegado")) {
      return { valida: false, error: causa };
    }
    return { valida: true };
  }
}

async function procesarConIA(apiKeyUsuario, itemsAgrupados, userData) {
  const inicioTotal = Date.now();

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

  const esHeldyn = Boolean(userData.es_heldyn);
  const tienePrioridades = Boolean(userData.prioridades_texto && userData.prioridades_texto.trim());
  const resumenMemoria = userData.resumen_memoria || "Sin notas activas.";
  const historial = (userData.historial_activo || []).slice(-6);
  const m = userData.metricas_rendimiento || {};

  // Leemos hoy + próximos 2 días desde caché RAM (30 min) con IDs para editar/eliminar
  const tCal = Date.now();
  const eventosCalendar = userData.calendar_email 
    ? await leerCalendarioDia(userData.calendar_email, true) 
    : "Sin correo de calendario configurado.";
  console.log(`⏱️ Calendar leído en ${Date.now() - tCal} ms`);

  const ahoraPeru = new Date().toLocaleString("es-PE", { 
    timeZone: "America/Lima", 
    dateStyle: "full", 
    timeStyle: "short" 
  });

  const textoHistorial = historial.length > 0
    ? historial.map(h => `Usuario: ${h.usuario}\nKAIROS AI: ${h.kairos}`).join("\n---\n")
    : "Inicio de la conversación.";

  // Métricas separadas: General vs. Heldyn
  let bloqueMetricas =
    `• Jornadas al 100%: ${m.cumplidos || 0} | Parciales: ${m.parciales || 0} | Fallidas: ${m.fallidos || 0}\n` +
    `• Racha actual: ${m.racha_actual || 0} días (Mejor racha: ${m.mejor_racha || 0})\n` +
    `• Bloques completados: ${m.bloques_estudio || 0}\n` +
    `• Retrocesos registrados: ${m.retrocesos || 0}`;

  if (esHeldyn) {
    const hoy = obtenerFechaHoyPeru();
    const diario = (userData.diario && userData.diario.fecha === hoy)
      ? userData.diario
      : { kcal_hoy: 0, proteina_hoy_g: 0, agua_hoy_ml: 0 };

    bloqueMetricas +=
      `\n• Ejercicio acumulado: ${m.minutos_ejercicio || 0} min` +
      `\n• Días déficit (<=1800 kcal) logrado: ${m.dias_deficit_ok || 0} | Fallados: ${m.dias_deficit_fallo || 0}` +
      `\n• Días proteína (>=130g) lograda: ${m.dias_proteina_ok || 0} | Fallados: ${m.dias_proteina_fallo || 0}` +
      `\n• Días agua 3L lograda: ${m.dias_agua_ok || 0} | Fallados: ${m.dias_agua_fallo || 0}` +
      (m.peso_actual ? `\n• Último peso registrado: ${m.peso_actual} kg` : '') +
      `\n\n=== ESTADO DE HOY EN VIVO (SUMA EXACTA DE FIREBASE) ===\n` +
      `• Calorías acumuladas hoy: ${diario.kcal_hoy || 0} / 1800 kcal\n` +
      `• Proteína acumulada hoy: ${diario.proteina_hoy_g || 0} / 130 g\n` +
      `• Agua acumulada hoy: ${diario.agua_hoy_ml || 0} / 3000 ml`;
  }

  const seccionPrioridades = tienePrioridades
    ? `\n=== PERFIL Y PRIORIDADES DEL USUARIO (FIREBASE) ===\n${userData.prioridades_texto}\n`
    : `\n=== PERFIL Y PRIORIDADES DEL USUARIO ===\nNo configuradas (el usuario eligió modo neutral; no inventes prioridades ni contexto académico).\n`;

  const promptCompleto = `
${reglasBase}
${tienePrioridades ? reglasConPrioridades : ""}
${esHeldyn ? reglasExtraHeldyn : ""}
=== FECHA Y HORA EXACTA ACTUAL (PERÚ) ===
Hoy es: ${ahoraPeru}

=== AGENDA REAL DE SU GOOGLE CALENDAR (HOY Y PRÓXIMOS 2 DÍAS, CON IDs) ===
${eventosCalendar}
${seccionPrioridades}
=== MÉTRICAS REALES ACUMULADAS EN FIREBASE (VICTORIAS VS. RETROCESOS) ===
${bloqueMetricas}

=== BITÁCORA DEL DÍA Y MEMORIA ACTIVA (FIREBASE) ===
${resumenMemoria}

=== HISTORIAL RECIENTE DE LA CONVERSACIÓN (NO OLVIDAR) ===
${textoHistorial}

=== NUEVO MENSAJE / AUDIO / CITA DEL USUARIO ===
${mensajeActual}
`;

  const contenidoEnviar = [promptCompleto, ...archivosMultimedia];
  const genAI = new GoogleGenerativeAI(apiKeyUsuario.trim());
  const registroFallos = [];
  const ordenModelos = obtenerOrdenModelos();

  for (const nombreModelo of ordenModelos) {
    const tModelo = Date.now();
    try {
      console.log(`🔄 Intentando con modelo: ${nombreModelo}...`);
      const model = genAI.getGenerativeModel({ 
        model: nombreModelo,
        generationConfig: {
          maxOutputTokens: 4096,
          temperature: 0.7
        }
      });
      const result = await conTimeout(
        model.generateContent(contenidoEnviar),
        TIMEOUT_MODELO_MS,
        nombreModelo
      );
      const response = await result.response;
      const textoRespuesta = response.text();

      ultimoModeloExitoso = nombreModelo;
      timestampModeloExitoso = Date.now();
      console.log(`✅ Respuesta exitosa (${nombreModelo}) en ${((Date.now() - tModelo) / 1000).toFixed(1)}s | Total: ${((Date.now() - inicioTotal) / 1000).toFixed(1)}s`);
      return textoRespuesta;
    } catch (error) {
      const causaExacta = diagnosticarErrorGemini(error);
      console.warn(`⚠️ Falló ${nombreModelo} tras ${((Date.now() - tModelo) / 1000).toFixed(1)}s -> ${causaExacta}`);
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
    `Por favor, intenta nuevamente en 30 segundos.`
  );
}

module.exports = { procesarConIA, validarApiKeyGemini };