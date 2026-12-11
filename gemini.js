const { GoogleGenerativeAI } = require("@google/generative-ai");
const {
  reglasBase,
  reglasConPrioridades,
  reglasModoFreno,
  generarReglasModulos
} = require("./prompts");
const { leerCalendarioDia } = require("./calendar");
const {
  obtenerFechaHoyPeru,
  obtenerModulosUsuario,
  obtenerDiarioBase,
  obtenerResumenBalance7Dias
} = require("./firebase");

// Cascada de modelos gratuitos con respaldo automático
const MODELOS_CASCADA = [
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite"
];

const TIMEOUT_MODELO_MS = 18000;
const TIMEOUT_VALIDACION_MS = 10000;
const STICKY_MODEL_TTL_MS = 10 * 60 * 1000;

let ultimoModeloExitoso = null;
let timestampModeloExitoso = 0;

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
  if (msg.includes("Timeout")) return "Sin respuesta a tiempo (Timeout).";
  if (msg.includes("400") && msg.toLowerCase().includes("api key")) return "API Key inválida o mal copiada (Error 400).";
  if (msg.includes("403")) return "Permiso denegado en la API Key (Error 403).";
  if (msg.includes("404") || msg.toLowerCase().includes("not found")) return "Modelo no habilitado en esta cuenta (Error 404).";
  if (msg.includes("429") || msg.toLowerCase().includes("quota") || msg.toLowerCase().includes("rate limit")) return "Límite de peticiones por minuto alcanzado (Error 429).";
  if (msg.includes("503") || msg.toLowerCase().includes("overloaded") || msg.toLowerCase().includes("high demand")) return "Servidor saturado por alta demanda (Error 503).";
  if (msg.includes("400")) return `Formato rechazado (Error 400: ${msg.slice(0, 90)})`;
  return `Detalle técnico: ${msg.slice(0, 120)}`;
}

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

function formatearRatio(ok, fallo) {
  const total = (ok || 0) + (fallo || 0);
  if (total === 0) return "sin días cerrados aún";
  const pct = Math.round(((ok || 0) / total) * 100);
  return `${ok || 0}/${total} días (${pct}%)`;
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

  const hoy = obtenerFechaHoyPeru();
  const modulos = obtenerModulosUsuario(userData);
  const modoFrenoActivo = userData.modo_freno_fecha === hoy;
  const tienePrioridades = Boolean(userData.prioridades_texto && userData.prioridades_texto.trim());
  const resumenMemoria = userData.resumen_memoria || "Sin notas activas.";
  const historial = (userData.historial_activo || []).slice(-6);
  const m = userData.metricas_rendimiento || {};

  const tCal = Date.now();
  const eventosCalendar = userData.calendar_email
    ? await leerCalendarioDia(userData.calendar_email, true)
    : "Sin correo de calendario configurado.";
  console.log(`Calendar leído en ${Date.now() - tCal} ms`);

  const ahoraPeru = new Date().toLocaleString("es-PE", {
    timeZone: "America/Lima",
    dateStyle: "full",
    timeStyle: "short"
  });

  const textoHistorial = historial.length > 0
    ? historial.map(h => `Usuario: ${h.usuario}\nKAIROS AI: ${h.kairos}`).join("\n---\n")
    : "Inicio de la conversación.";

  const cumplidos = m.cumplidos || 0;
  const parciales = m.parciales || 0;
  const fallidos = m.fallidos || 0;
  const totalDias = cumplidos + parciales + fallidos;
  const pctGeneral = totalDias > 0
    ? `${Math.round(((cumplidos + parciales * 0.5) / totalDias) * 100)}% (${cumplidos} al 100%, ${parciales} parciales, ${fallidos} fallidos de ${totalDias} días)`
    : "Sin cierres registrados aún";

  let bloqueMetricas =
    `• Consistencia acumulada: ${pctGeneral}\n` +
    `• Retrocesos registrados: ${m.retrocesos || 0}`;

  if (m.peso_actual) {
    bloqueMetricas += `\n• Último peso registrado: ${m.peso_actual} kg`;
  }

  const diario = obtenerDiarioBase(userData.diario);
  const lineasEnVivo = [];
  const calOk = m.dias_calorias_ok ?? m.dias_deficit_ok ?? 0;
  const calFallo = m.dias_calorias_fallo ?? m.dias_deficit_fallo ?? 0;

  if (modulos.calorias.activo) {
    lineasEnVivo.push(`• Calorías hoy: ${diario.kcal_hoy} kcal (rango: ${modulos.calorias.min}–${modulos.calorias.max} kcal) | Histórico: ${formatearRatio(calOk, calFallo)}`);
  }
  if (modulos.proteina.activo) {
    lineasEnVivo.push(`• Proteína hoy: ${diario.proteina_hoy_g} / ${modulos.proteina.meta} g | Histórico: ${formatearRatio(m.dias_proteina_ok, m.dias_proteina_fallo)}`);
  }
  if (modulos.agua.activo) {
    lineasEnVivo.push(`• Agua hoy: ${diario.agua_hoy_ml} / ${modulos.agua.meta} ml | Histórico: ${formatearRatio(m.dias_agua_ok, m.dias_agua_fallo)}`);
  }
  if (modulos.ejercicio.activo) {
    lineasEnVivo.push(`• Ejercicio hoy: ${diario.ejercicio_hoy_min} / ${modulos.ejercicio.meta} min (Total: ${m.minutos_ejercicio || 0} min) | Histórico: ${formatearRatio(m.dias_ejercicio_ok, m.dias_ejercicio_fallo)}`);
  }
  if (modulos.sueno.activo) {
    lineasEnVivo.push(`• Sueño hoy: ${diario.sueno_hoy_h} / ${modulos.sueno.meta} h | Histórico: ${formatearRatio(m.dias_sueno_ok, m.dias_sueno_fallo)}`);
  }
  if (modulos.lectura.activo) {
    lineasEnVivo.push(`• Lectura hoy: ${diario.lectura_hoy_min} / ${modulos.lectura.meta} min (Total: ${m.minutos_lectura || 0} min) | Histórico: ${formatearRatio(m.dias_lectura_ok, m.dias_lectura_fallo)}`);
  }
  if (modulos.bloques.activo) {
    lineasEnVivo.push(`• Bloques de enfoque hoy: ${diario.bloques_hoy} / ${modulos.bloques.meta} (Total: ${m.bloques_estudio || 0}) | Histórico: ${formatearRatio(m.dias_bloques_ok, m.dias_bloques_fallo)}`);
  }

  if (lineasEnVivo.length > 0) {
    bloqueMetricas += `\n\n=== ESTADO DE HOY EN VIVO (FIREBASE) ===\n${lineasEnVivo.join("\n")}`;
  }

  const resumenBalance = obtenerResumenBalance7Dias(userData.registro_areas_7d);
  const reglasModulos = generarReglasModulos(modulos);

  const seccionPrioridades = tienePrioridades
    ? `\n=== PERFIL Y PRIORIDADES DEL USUARIO (FIREBASE) ===\n${userData.prioridades_texto}\n`
    : `\n=== PERFIL Y PRIORIDADES DEL USUARIO ===\nNo configuradas (modo neutral).\n`;

  const promptCompleto = `
${reglasBase}
${tienePrioridades ? reglasConPrioridades : ""}
${modoFrenoActivo ? reglasModoFreno : ""}
${reglasModulos}
=== FECHA Y HORA ACTUAL (PERÚ) ===
Hoy es: ${ahoraPeru}

=== AGENDA REAL DE SU GOOGLE CALENDAR (HOY Y PRÓXIMOS 2 DÍAS, CON IDs) ===
${eventosCalendar}
${seccionPrioridades}
=== HISTORIAL DE BALANCE (ÚLTIMOS 7 DÍAS) ===
${resumenBalance}

=== MÉTRICAS ACUMULADAS EN FIREBASE ===
${bloqueMetricas}

=== BITÁCORA Y MEMORIA ACTIVA ===
${resumenMemoria}

=== HISTORIAL RECIENTE ===
${textoHistorial}

=== NUEVO MENSAJE / AUDIO / IMAGEN DEL USUARIO ===
${mensajeActual}
`;

  const contenidoEnviar = [promptCompleto, ...archivosMultimedia];
  const genAI = new GoogleGenerativeAI(apiKeyUsuario.trim());
  const registroFallos = [];
  const ordenModelos = obtenerOrdenModelos();

  for (const nombreModelo of ordenModelos) {
    const tModelo = Date.now();
    try {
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
      console.log(`Respuesta OK (${nombreModelo}) en ${((Date.now() - tModelo) / 1000).toFixed(1)}s | Total: ${((Date.now() - inicioTotal) / 1000).toFixed(1)}s`);
      return textoRespuesta;
    } catch (error) {
      const causaExacta = diagnosticarErrorGemini(error);
      console.warn(`Falló ${nombreModelo} (${((Date.now() - tModelo) / 1000).toFixed(1)}s): ${causaExacta}`);
      registroFallos.push(`• *${nombreModelo}:* ${causaExacta}`);

      if (causaExacta.includes("API Key inválida") || causaExacta.includes("Permiso denegado")) {
        break;
      }
    }
  }

  return (
    `⚠️ *Diagnóstico del sistema IA:*\n` +
    `Los modelos gratuitos reportaron saturación temporal:\n\n` +
    `${registroFallos.join("\n")}\n\n` +
    `Intenta nuevamente en 30 segundos.`
  );
}

module.exports = { procesarConIA, validarApiKeyGemini };