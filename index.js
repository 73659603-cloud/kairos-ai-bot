// Forzar IPv4 primero: resuelve la lentitud clásica de red en Oracle Cloud
const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');

const TelegramBot = require('node-telegram-bot-api');
const cron = require('node-cron');
const {
  manejarMensaje,
  eventosPendientes,
  activarModoPausa,
  desactivarModoPausa,
  ejecutarAnalisisBuffer,
  cancelarOperacionActual
} = require('./handler');
const {
  getUser,
  saveUser,
  getAllUsers,
  registrarLogro,
  actualizarMemoria,
  reiniciarContadoresSemanales,
  limpiarUsuariosInactivos,
  evaluarYCerrarDiaHeldyn,
  obtenerUsuarioHeldyn,
  obtenerFechaHoyPeru
} = require('./firebase');
const { agendarEvento, leerCalendarioDia, validarPermisoCalendar } = require('./calendar');
const { validarApiKeyGemini } = require('./gemini');

// Gráficos QuickChart.io
let generarGraficoProgreso = null;
let generarGraficoSemanal = null;
try {
  const charts = require('./charts');
  generarGraficoProgreso = charts.generarGraficoProgreso;
  generarGraficoSemanal = charts.generarGraficoSemanal;
} catch (_) {
  generarGraficoProgreso = null;
  generarGraficoSemanal = null;
}

const token = process.env.TELEGRAM_TOKEN;
const bot = new TelegramBot(token, { polling: true });

// 🔗 TUS 2 LINKS DE TUTORIALES:
const LINK_TUTORIAL_CALENDAR = "https://youtu.be/J2-Sp8YdWuY?si=xlhlX7AbZgzZE5NM";
const LINK_TUTORIAL_GEMINI = "https://youtu.be/pChPDe87ltw?si=iLv4fC2iukN6jxsi";
const BOT_SERVICE_EMAIL = "firebase-adminsdk-fbsvc@kairos-ai-c1f51.iam.gserviceaccount.com";

console.log("🤖 KAIROS AI Iniciando (IPv4 prioritario)...");

bot.setMyCommands([
  { command: 'mi_dia', description: '☀️ Agenda de hoy' },
  { command: 'progreso', description: '📊 Tablero de progreso' },
  { command: 'pausa', description: '⏸️ Modo pausa (acumular mensajes)' },
  { command: 'procesar', description: '🚀 Procesar mensajes en pausa' },
  { command: 'cancelar', description: '🛑 Cancelar acción o destrabar bot' },
  { command: 'prioridades', description: '🎯 Mis prioridades' },
  { command: 'guia', description: '📘 Guía de uso' },
  { command: 'probar_quizz', description: '🌙 Cierre de jornada' },
  { command: 'start', description: '⚙️ Cuenta y conexión' }
]);

const estadoRegistro = new Map(); 
const borradoresPrioridades = new Map();
const campoEditando = new Map();

// =========================================================================
// 🌦️ CLIMA EN VIVO CON OPEN-METEO (GRATIS, SIN API KEY, TIMEOUT DE 2s)
// =========================================================================
async function obtenerClimaRapido(esHeldyn = false) {
  try {
    // Chupaca/Huancayo para Heldyn; Lima como referencia general en Perú
    const lat = esHeldyn ? -12.0617 : -12.0464;
    const lon = esHeldyn ? -75.2878 : -77.0428;
    const ciudad = esHeldyn ? "Chupaca" : "Perú";
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=America%2FLima&forecast_days=1`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) return "";
    const data = await res.json();
    if (!data || !data.daily) return "";

    const tMin = Math.round(data.daily.temperature_2m_min[0]);
    const tMax = Math.round(data.daily.temperature_2m_max[0]);
    const lluvia = data.daily.precipitation_probability_max[0] || 0;
    const icono = lluvia >= 50 ? "🌧️" : (lluvia >= 25 ? "⛅" : "☀️");

    return `${icono} <b>Clima (${ciudad}):</b> ${tMin}°C – ${tMax}°C | Lluvia: ${lluvia}%\n\n`;
  } catch (_) {
    return "";
  }
}

// =========================================================================
// 🛑 COMANDO /cancelar (DESTRABA CUALQUIER FLUJO O RESPUESTA EN CURSO)
// =========================================================================
bot.onText(/\/cancelar/, (msg) => {
  const chatId = msg.chat.id;
  estadoRegistro.delete(chatId);
  campoEditando.delete(chatId);
  cancelarOperacionActual(chatId);

  bot.sendMessage(
    chatId,
    "🛑 <b>Acción cancelada</b>\n\n" +
    "<blockquote>Se detuvo cualquier proceso pendiente y se limpió la cola. Ya puedes escribirme con normalidad.</blockquote>",
    { parse_mode: 'HTML' }
  );
});

// =========================================================================
// 🔒 COMANDO SECRETO EXCLUSIVO Y BLOQUEADO PARA HELDYN
// =========================================================================
bot.onText(/\/heldyn/, async (msg) => {
  const chatId = msg.chat.id;

  const envHeldynId = process.env.HELDYN_CHAT_ID ? process.env.HELDYN_CHAT_ID.toString().trim() : null;
  if (envHeldynId && chatId.toString() !== envHeldynId) {
    return;
  }
  if (!envHeldynId) {
    const heldynActual = await obtenerUsuarioHeldyn();
    if (heldynActual && heldynActual.chat_id && heldynActual.chat_id.toString() !== chatId.toString()) {
      return;
    }
  }

  const perfilMaestroBenjamin = 
    `🥇 <b>1. Misión Beca (U):</b> Notas sobresalientes y evaluaciones cada 4 semanas (bloques de 45-60 min).\n\n` +
    `🥈 <b>2. Físico y Confianza:</b> Bajar de 85kg (~1,800 kcal/día, ~130g proteína, 0 calorías líquidas, 3L agua, caminar/entrenar 30-45 min) y cuidado personal impecable.\n\n` +
    `🥉 <b>3. Fluxia:</b> Agencia B2B fluxiaperu.com (3 bloques/semana).\n\n` +
    `🏅 <b>4. Heldyn Audio:</b> YouTube y web IEMs (fines de semana).\n\n` +
    `🎬 <b>5. Inglés:</b> Inmersión pasiva en series/videos.\n\n` +
    `💼 <b>6. Portafolio y LinkedIn:</b> 1 publicación cada domingo.`;

  const userActual = await getUser(chatId);
  const hoy = obtenerFechaHoyPeru();

  await saveUser(chatId, {
    chat_id: chatId,
    es_heldyn: true,
    prioridades_texto: perfilMaestroBenjamin,
    registrado: true,
    resumen_memoria: (userActual && userActual.resumen_memoria) ? userActual.resumen_memoria : "Foco #1: Beca U | Foco #2: Físico y Confianza",
    diario: (userActual && userActual.diario && userActual.diario.fecha === hoy)
      ? {
          fecha: userActual.diario.fecha,
          kcal_hoy: userActual.diario.kcal_hoy || 0,
          proteina_hoy_g: userActual.diario.proteina_hoy_g || 0,
          agua_hoy_ml: userActual.diario.agua_hoy_ml || 0,
          evaluado: Boolean(userActual.diario.evaluado)
        }
      : { fecha: hoy, kcal_hoy: 0, proteina_hoy_g: 0, agua_hoy_ml: 0, evaluado: false }
  });
  estadoRegistro.delete(chatId);
  campoEditando.delete(chatId);

  bot.sendMessage(
    chatId,
    "🔒 <b>Modo Heldyn Activado</b>\n\n" +
    "<blockquote>• Matriz personal de 6 niveles cargada.\n" +
    "• Contador exacto de déficit (1,800 kcal), proteína (130 g) y agua (3 L) activo.\n" +
    "• Contexto nutricional de Chupaca, Perú activado.\n" +
    "• Cierre automático diario a las 11:55 PM.</blockquote>",
    { parse_mode: 'HTML' }
  );
});

// ==========================================
// COMANDO /progreso (CON TARJETAS VISUALES Y QUICKCHART)
// ==========================================
async function enviarTableroProgreso(chatId) {
  const userData = await getUser(chatId);
  if (!userData || !userData.registrado) {
    return bot.sendMessage(chatId, "⚠️ Usa /start para configurar tu cuenta.");
  }

  const m = userData.metricas_rendimiento || {};
  const cumplidos = m.cumplidos || 0;
  const parciales = m.parciales || 0;
  const fallidos = m.fallidos || 0;
  const totalDias = cumplidos + parciales + fallidos;
  const bloquesEstudio = m.bloques_estudio || 0;
  const retrocesos = m.retrocesos || 0;
  const rachaActual = m.racha_actual || 0;
  const mejorRacha = m.mejor_racha || 0;

  let lineaConsistencia = "";
  if (totalDias === 0) {
    lineaConsistencia = `📈 <b>Consistencia:</b> <i>Sin datos aún (usa /probar_quizz)</i>`;
  } else {
    const porcentaje = Math.round(((cumplidos + (parciales * 0.5)) / totalDias) * 100);
    const bloquesLlenos = Math.max(0, Math.min(10, Math.round(porcentaje / 10)));
    const barraVisual = "█".repeat(bloquesLlenos) + "░".repeat(10 - bloquesLlenos);
    lineaConsistencia = `📈 <b>Consistencia:</b> <code>[${barraVisual}]</code> <b>${porcentaje}%</b> <i>(${totalDias} días)</i>`;
  }

  const lineaRacha = `🔥 <b>Racha actual:</b> ${rachaActual} día(s) <i>(Mejor: ${mejorRacha})</i>`;

  const bitacoraCruda = (userData.resumen_memoria || "").trim();
  const tieneBitacora = bitacoraCruda && bitacoraCruda !== "Cuenta configurada." && bitacoraCruda !== "Sin notas activas." && bitacoraCruda !== "Sin resumen previo.";
  const bloqueBitacora = tieneBitacora
    ? `\n\n📝 <b>Notas activas</b>\n<blockquote>${bitacoraCruda.split("|").map(i => `• ${i.trim()}`).join("\n")}</blockquote>`
    : "";

  let textoEnviar = "";

  if (userData.es_heldyn) {
    const hoy = obtenerFechaHoyPeru();
    const diario = (userData.diario && userData.diario.fecha === hoy)
      ? userData.diario
      : { kcal_hoy: 0, proteina_hoy_g: 0, agua_hoy_ml: 0 };

    const aguaLitros = ((diario.agua_hoy_ml || 0) / 1000).toFixed(2);
    const minEjercicio = m.minutos_ejercicio || 0;
    const defOk = m.dias_deficit_ok || 0;
    const defFallo = m.dias_deficit_fallo || 0;
    const protOk = m.dias_proteina_ok || 0;
    const protFallo = m.dias_proteina_fallo || 0;
    const aguaOk = m.dias_agua_ok || 0;
    const aguaFallo = m.dias_agua_fallo || 0;
    const lineaPeso = m.peso_actual ? `\n⚖️ <b>Peso actual:</b> ${m.peso_actual} kg` : "";

    textoEnviar =
      `📊 <b>PROGRESO — MODO HELDYN</b>\n\n` +
      `<blockquote>${lineaConsistencia}\n` +
      `${lineaRacha}\n\n` +
      `✅ <b>Jornadas al 100%:</b> ${cumplidos}\n` +
      `⚠️ <b>Parciales:</b> ${parciales}\n` +
      `❌ <b>Fallidas:</b> ${fallidos}</blockquote>\n\n` +
      `🔥 <b>HOY EN VIVO</b>\n` +
      `<blockquote>• <b>Calorías:</b> ${diario.kcal_hoy || 0} / 1,800 kcal\n` +
      `• <b>Proteína:</b> ${diario.proteina_hoy_g || 0} / 130 g\n` +
      `• <b>Agua:</b> ${aguaLitros} / 3.00 L</blockquote>\n\n` +
      `🏆 <b>MARCADOR DE HÁBITOS Y ENFOQUE</b>\n` +
      `<blockquote>🥗 <b>Déficit (1,800 kcal):</b> ${defOk} ok | ${defFallo} fallos\n` +
      `🥩 <b>Proteína (130 g):</b> ${protOk} ok | ${protFallo} fallos\n` +
      `💧 <b>Agua (3 L):</b> ${aguaOk} ok | ${aguaFallo} fallos\n\n` +
      `📚 <b>Bloques completados:</b> ${bloquesEstudio}\n` +
      `🏋️ <b>Ejercicio total:</b> ${minEjercicio} min\n` +
      `🔻 <b>Retrocesos:</b> ${retrocesos}${lineaPeso}</blockquote>` +
      `${bloqueBitacora}`;
  } else {
    textoEnviar = 
      `📊 <b>PROGRESO Y CONSISTENCIA</b>\n\n` +
      `<blockquote>${lineaConsistencia}\n` +
      `${lineaRacha}\n\n` +
      `✅ <b>Días al 100%:</b> ${cumplidos}\n` +
      `⚠️ <b>Días parciales:</b> ${parciales}\n` +
      `❌ <b>Días fallidos:</b> ${fallidos}</blockquote>\n\n` +
      `🏆 <b>ENFOQUE</b>\n` +
      `<blockquote>📚 <b>Bloques completados:</b> ${bloquesEstudio}\n` +
      `🔻 <b>Retrocesos registrados:</b> ${retrocesos}</blockquote>` +
      `${bloqueBitacora}`;
  }

  // Envía la gráfica visual de QuickChart.io antes del tablero
  if (typeof generarGraficoProgreso === 'function' && totalDias > 0) {
    try {
      const urlGrafico = generarGraficoProgreso(userData);
      if (urlGrafico) {
        await bot.sendPhoto(chatId, urlGrafico);
      }
    } catch (e) {
      console.warn("No se pudo enviar gráfico QuickChart:", e.message);
    }
  }

  return bot.sendMessage(chatId, textoEnviar, { parse_mode: 'HTML' });
}

bot.onText(/\/progreso/, (msg) => {
  enviarTableroProgreso(msg.chat.id);
});

// ==========================================
// COMANDO /guia (CON TARJETAS VISUALES)
// ==========================================
function enviarGuiaUso(chatId) {
  const textoGuia = 
    `📘 <b>GUÍA RÁPIDA — KAIROS AI</b>\n\n` +
    `🎙️ <b>1. Habla natural</b>\n` +
    `<blockquote>Envía texto, audios o fotos (horarios, apuntes o pendientes). Reviso tu Calendar para ayudarte a organizarte.</blockquote>\n\n` +
    `📅 <b>2. Gestiona tu Calendar</b>\n` +
    `<blockquote>• <i>"Agenda estudiar mañana de 4pm a 6pm"</i>\n` +
    `• <i>"Mueve mi reunión de hoy a las 7pm"</i>\n` +
    `• <i>"Elimina el bloque de repaso"</i></blockquote>\n\n` +
    `⏸️ <b>3. Modo normal, /pausa y /cancelar</b>\n` +
    `<blockquote>• <b>Normal:</b> respondo solo tras ~3 segundos.\n` +
    `• <b>Varios mensajes seguidos:</b> usa /pausa antes de enviarlos y luego toca <b>Procesar</b>.\n` +
    `• Si te equivocaste o quieres detener algo, usa /cancelar.</blockquote>\n\n` +
    `⚙️ <b>4. Comandos clave</b>\n` +
    `<blockquote>• /mi_dia — Tu agenda de hoy\n` +
    `• /progreso — Gráfica y consistencia real\n` +
    `• /prioridades — Tus metas (opcional)\n` +
    `• /probar_quizz — Cierre de jornada</blockquote>`;

  bot.sendMessage(chatId, textoGuia, {
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [{ text: "🎨 Ver colores de Calendar", callback_data: "VER_COLORES_CALENDAR" }]
      ]
    }
  });
}

bot.onText(/\/guia/, (msg) => {
  enviarGuiaUso(msg.chat.id);
});

// ==========================================
// COMANDOS DE PAUSA Y PROCESAMIENTO
// ==========================================
bot.onText(/\/pausa/, async (msg) => {
  const chatId = msg.chat.id;
  const userData = await getUser(chatId);
  if (!userData || !userData.registrado) {
    return bot.sendMessage(chatId, "⚠️ Usa /start para configurar tu cuenta.");
  }
  activarModoPausa(bot, chatId);
});

bot.onText(/\/procesar/, async (msg) => {
  const chatId = msg.chat.id;
  const userData = await getUser(chatId);
  if (!userData || !userData.registrado) {
    return bot.sendMessage(chatId, "⚠️ Usa /start para configurar tu cuenta.");
  }
  await ejecutarAnalisisBuffer(bot, chatId, userData, true);
});

// ==========================================
// CUADRO EDITOR DE PRIORIDADES
// ==========================================
function obtenerTextoCuadroPrioridades(datos) {
  return (
    `🎯 <b>EDITAR PRIORIDADES (OPCIONAL)</b>\n\n` +
    `<blockquote>🥇 <b>Prioridad 1:</b> ${datos.p1 || '<i>(Vacío)</i>'}\n` +
    `🥈 <b>Prioridad 2:</b> ${datos.p2 || '<i>(Vacío)</i>'}\n` +
    `🥉 <b>Prioridad 3:</b> ${datos.p3 || '<i>(Vacío)</i>'}\n` +
    `⏰ <b>Horario fijo:</b> ${datos.horario || '<i>(Vacío)</i>'}\n` +
    `⏳ <b>Obstáculo:</b> ${datos.problema || '<i>(Vacío)</i>'}</blockquote>`
  );
}

function obtenerTecladoPrioridades() {
  return {
    inline_keyboard: [
      [
        { text: "🥇 Prioridad 1", callback_data: "PRIO_CAMPO_p1" },
        { text: "🥈 Prioridad 2", callback_data: "PRIO_CAMPO_p2" }
      ],
      [
        { text: "🥉 Prioridad 3", callback_data: "PRIO_CAMPO_p3" },
        { text: "⏰ Horario Fijo", callback_data: "PRIO_CAMPO_horario" }
      ],
      [
        { text: "⏳ Obstáculo", callback_data: "PRIO_CAMPO_problema" }
      ],
      [
        { text: "✅ Guardar Prioridades", callback_data: "PRIO_GUARDAR" }
      ],
      [
        { text: "⏭️ Omitir por ahora", callback_data: "PRIO_OMITIR" }
      ]
    ]
  };
}

async function abrirCuadroPrioridades(chatId) {
  if (!borradoresPrioridades.has(chatId)) {
    borradoresPrioridades.set(chatId, { p1: '', p2: '', p3: '', horario: '', problema: '' });
  }
  const datos = borradoresPrioridades.get(chatId);
  const sent = await bot.sendMessage(chatId, obtenerTextoCuadroPrioridades(datos), {
    parse_mode: 'HTML',
    reply_markup: obtenerTecladoPrioridades()
  });
  datos.messageId = sent.message_id;
}

bot.onText(/\/prioridades/, async (msg) => {
  const chatId = msg.chat.id;
  const userData = await getUser(chatId);
  if (!userData || !userData.registrado) {
    return bot.sendMessage(chatId, "⚠️ Usa /start para configurar tu cuenta.");
  }
  const prioridadesLimpias = (userData.prioridades_texto || '').split('⚠️ REGLA ESPECIAL')[0].trim();
  const textoMostrar = prioridadesLimpias ||
    "<i>Aún no definiste prioridades (es opcional).</i>\n\n" +
    "Puedes configurarlas abajo o simplemente escribirme qué eventos quieres crear, editar o eliminar.";

  await bot.sendMessage(
    chatId,
    `🎯 <b>MATRIZ ACTUAL</b>\n\n<blockquote>${textoMostrar}</blockquote>`,
    {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: "✏️ Modificar Prioridades", callback_data: "ABRIR_EDITOR_PRIO" }]
        ]
      }
    }
  );
});

// ==========================================
// COMANDO /start BLINDADO
// ==========================================
function iniciarFlujoRegistro(chatId) {
  campoEditando.delete(chatId);
  saveUser(chatId, { chat_id: chatId, registrado: false });
  estadoRegistro.set(chatId, 'ESPERANDO_CORREO');
  
  bot.sendMessage(
    chatId, 
    "⚡ <b>Bienvenido a KAIROS AI</b>\n\n" +
    "<blockquote>Tu asistente por voz, texto e imagen para gestionar tu Google Calendar y tus métricas.\nConfigúralo en <b>3 pasos rápidos (1 min)</b>.</blockquote>\n\n" +
    "<b>Paso 1/3:</b> Escribe tu correo de <b>Google Calendar</b>:", 
    { parse_mode: 'HTML' }
  );
}

bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;
  const userData = await getUser(chatId);

  if (userData && userData.registrado) {
    estadoRegistro.delete(chatId);
    campoEditando.delete(chatId);
    return bot.sendMessage(
      chatId,
      "⚡ <b>KAIROS AI — Sesión Activa</b>\n\n" +
      "<blockquote>Tu Google Calendar, tu API Key y tu memoria siguen conectados.\nEnvíame un audio, texto o imagen directamente.</blockquote>",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "🔄 Reconfigurar correo o API Key", callback_data: "REINICIAR_CUENTA_CERO" }]
          ]
        }
      }
    );
  }

  iniciarFlujoRegistro(chatId);
});

// ==========================================
// MANEJADOR DE BOTONES INTERACTIVOS
// ==========================================
bot.on('callback_query', async (query) => {
  const chatId = query.message.chat.id;
  const data = query.data;

  if (data === 'REINICIAR_CUENTA_CERO') {
    await bot.answerCallbackQuery(query.id);
    iniciarFlujoRegistro(chatId);
    return;
  }

  if (data === 'ABRIR_PROGRESO') {
    await bot.answerCallbackQuery(query.id);
    enviarTableroProgreso(chatId);
    return;
  }

  if (data === 'ACTIVAR_PAUSA_RAPIDA') {
    await bot.answerCallbackQuery(query.id, { text: "Modo pausa activado" });
    activarModoPausa(bot, chatId);
    return;
  }

  if (data === 'ABRIR_EDITOR_PRIO') {
    await bot.answerCallbackQuery(query.id);
    abrirCuadroPrioridades(chatId);
    return;
  }

  if (data === 'PRIO_OMITIR') {
    await bot.answerCallbackQuery(query.id, { text: "Listo para usar" });
    estadoRegistro.delete(chatId);
    campoEditando.delete(chatId);
    return bot.sendMessage(
      chatId,
      "✅ <b>Listo para usar</b>\n\n" +
      "<blockquote>Dime por texto, audio o imagen qué eventos quieres crear, editar o borrar en tu Calendar.</blockquote>\n\n" +
      "💡 <i>Cuando quieras darle más contexto con tus prioridades, usa /prioridades.</i>",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "📘 Ver Guía Rápida", callback_data: "ABRIR_GUIA" }]
          ]
        }
      }
    );
  }

  if (data === 'SALIR_MODO_PAUSA') {
    await bot.answerCallbackQuery(query.id, { text: "Pausa desactivada" });
    desactivarModoPausa(bot, chatId);
    return;
  }

  if (data === 'VER_COLORES_CALENDAR') {
    await bot.answerCallbackQuery(query.id);
    return bot.sendMessage(
      chatId,
      "🎨 <b>COLORES DE GOOGLE CALENDAR</b>\n\n" +
      "<blockquote>• Tomate (Rojo) • Mandarina (Naranja)\n" +
      "• Plátano (Amarillo) • Salvia (Menta)\n" +
      "• Albahaca (Verde) • Pavo real (Celeste)\n" +
      "• Arándano (Azul) • Lavanda (Lila)\n" +
      "• Uva (Morado) • Flamenco (Rosa)\n" +
      "• Grafito (Gris)</blockquote>",
      { parse_mode: 'HTML' }
    );
  }

  if (data === 'PROCESAR_COLA_MANUAL' || data === 'REINTENTAR_ANALISIS_IA') {
    await bot.answerCallbackQuery(query.id, { text: "Procesando..." });
    const userData = await getUser(chatId);
    if (!userData || !userData.registrado) {
      return bot.sendMessage(chatId, "⚠️ Usa /start para configurar tu cuenta.");
    }
    await ejecutarAnalisisBuffer(bot, chatId, userData, true);
    return;
  }

  if (data === 'ABRIR_GUIA') {
    await bot.answerCallbackQuery(query.id);
    enviarGuiaUso(chatId);
    return;
  }

  if (data === 'AJUSTAR_EVENTO_IA') {
    await bot.answerCallbackQuery(query.id);
    await bot.sendMessage(
      chatId,
      "✍️ <b>Ajustar propuesta</b>\n\nIndica por texto o audio qué horario o detalle deseas cambiar:",
      { parse_mode: 'HTML' }
    );
    return;
  }

  if (data === 'CONFIRMAR_EVENTO_IA') {
    await bot.answerCallbackQuery(query.id, { text: "Actualizando Calendar..." });
    const userData = await getUser(chatId);
    const pendientes = eventosPendientes.get(chatId) || (userData && userData.eventos_pendientes);
    if (!pendientes || (Array.isArray(pendientes) && pendientes.length === 0)) {
      return bot.sendMessage(chatId, "⚠️ Esta propuesta ya fue procesada.");
    }

    bot.editMessageReplyMarkup(
      { inline_keyboard: [] },
      { chat_id: chatId, message_id: query.message.message_id }
    ).catch(() => {});

    const listaEventos = Array.isArray(pendientes) ? pendientes : [pendientes];
    bot.sendChatAction(chatId, 'typing').catch(() => {});

    let exitos = 0;
    let detalleCambios = [];
    let ultimoError = "";

    for (const ev of listaEventos) {
      const resultado = await agendarEvento(userData.calendar_email, ev);
      if (resultado.exito) {
        exitos++;
        const op = (ev.operacion || 'CREAR').toUpperCase();
        const icono = op === 'ELIMINAR' ? '🗑️' : (op === 'EDITAR' ? '✏️' : '📌');
        detalleCambios.push(`${icono} <b>${ev.titulo}</b>`);
      } else {
        ultimoError = resultado.error;
      }
    }

    if (exitos > 0) {
      eventosPendientes.delete(chatId);
      saveUser(chatId, { eventos_pendientes: null }).catch(() => {});
      await bot.sendMessage(
        chatId, 
        `✅ <b>Calendar actualizado (${exitos})</b>\n\n<blockquote>${detalleCambios.join('\n')}</blockquote>`, 
        { parse_mode: 'HTML' }
      );
    } else {
      await bot.sendMessage(
        chatId, 
        `❌ <b>Error en Calendar:</b> ${ultimoError}\n\n` +
        `<i>Verifica el permiso de edición para <code>${BOT_SERVICE_EMAIL}</code>.</i>`, 
        { parse_mode: 'HTML' }
      );
    }
    return;
  }

  if (data === 'CANCELAR_EVENTO_IA') {
    eventosPendientes.delete(chatId);
    saveUser(chatId, { eventos_pendientes: null }).catch(() => {});
    await bot.answerCallbackQuery(query.id, { text: "Cancelado" });
    bot.editMessageReplyMarkup(
      { inline_keyboard: [] },
      { chat_id: chatId, message_id: query.message.message_id }
    ).catch(() => {});
    await bot.sendMessage(chatId, "❌ Propuesta descartada.");
    return;
  }

  if (data === 'CALENDAR_COMPARTIDO') {
    await bot.answerCallbackQuery(query.id, { text: "Verificando conexión..." });
    const userData = await getUser(chatId);
    const correo = userData && userData.calendar_email;

    let cabeceraEstado = "✅ <b>Google Calendar conectado.</b>\n\n";
    if (correo) {
      const check = await validarPermisoCalendar(correo);
      if (!check.valido) {
        cabeceraEstado =
          "⚠️ <i>Aún no detecto el permiso (Google a veces demora 1 minuto en activarlo). Sigamos con el último paso y lo probamos al agendar tu primer evento.</i>\n\n";
      }
    }

    estadoRegistro.set(chatId, 'ESPERANDO_API_KEY');
    campoEditando.delete(chatId);

    await bot.sendMessage(
      chatId,
      `${cabeceraEstado}` +
      "🔑 <b>Paso 3/3: API Key de Gemini</b>\n\n" +
      "<blockquote>Crea tu clave gratis en Google AI Studio y pégala aquí (borraré tu mensaje al instante por seguridad):</blockquote>",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "🎥 Ver tutorial (30s)", url: LINK_TUTORIAL_GEMINI }]
          ]
        }
      }
    );
    return;
  }

  if (data.startsWith('PRIO_CAMPO_')) {
    const campo = data.replace('PRIO_CAMPO_', '');
    const nombres = {
      p1: '🥇 Prioridad 1 (Meta principal)',
      p2: '🥈 Prioridad 2 (Segunda meta)',
      p3: '🥉 Prioridad 3 (Tercera meta)',
      horario: '⏰ Horario fijo ocupado',
      problema: '⏳ Obstáculo principal'
    };
    campoEditando.set(chatId, { tipo: 'PRIORIDAD', campo });
    await bot.answerCallbackQuery(query.id);
    bot.sendMessage(chatId, `✍️ Ingresa <b>${nombres[campo]}</b>:`, { parse_mode: 'HTML' });
    return;
  }

  if (data === 'PRIO_GUARDAR') {
    await bot.answerCallbackQuery(query.id, { text: "Guardando..." });
    const datos = borradoresPrioridades.get(chatId) || {};
    const textoFinal = 
      `🥇 <b>Prioridad 1:</b> ${datos.p1 || 'No definida'}\n\n` +
      `🥈 <b>Prioridad 2:</b> ${datos.p2 || 'No definida'}\n\n` +
      `🥉 <b>Prioridad 3:</b> ${datos.p3 || 'No definida'}\n\n` +
      `⏰ <b>Horario fijo:</b> ${datos.horario || 'No definido'}\n\n` +
      `⏳ <b>Obstáculo:</b> ${datos.problema || 'No definido'}`;

    const usuarioPrevio = await getUser(chatId);
    await saveUser(chatId, { 
      prioridades_texto: textoFinal, 
      registrado: true,
      inicio_semana: (usuarioPrevio && usuarioPrevio.inicio_semana) ? usuarioPrevio.inicio_semana : Date.now(),
      historial_activo: (usuarioPrevio && usuarioPrevio.historial_activo) ? usuarioPrevio.historial_activo : [],
      resumen_memoria: (usuarioPrevio && usuarioPrevio.resumen_memoria) ? usuarioPrevio.resumen_memoria : "Sin notas activas."
    });

    estadoRegistro.delete(chatId);
    campoEditando.delete(chatId);

    bot.sendMessage(
      chatId, 
      "✅ <b>Prioridades Guardadas</b>\n\n" +
      "<blockquote>• Envía un <b>audio</b>, <b>texto</b> o <b>imagen</b> para empezar.\n" +
      "• Usa /pausa para enviar varios mensajes juntos.\n" +
      "• Usa /progreso para ver tus métricas gráficas.</blockquote>",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "📘 Ver Guía Rápida", callback_data: "ABRIR_GUIA" }]
          ]
        }
      }
    );
    return;
  }

  // --- BOTONES DEL QUIZZ NOCTURNO ---
  if (data.startsWith('QUIZZ_')) {
    const resultado = data.replace('QUIZZ_', '');
    const metricas = await registrarLogro(chatId, resultado);
    const userData = await getUser(chatId);
    const agendaHoy = (userData && userData.calendar_email)
      ? await leerCalendarioDia(userData.calendar_email, false, true)
      : "Sin eventos registrados hoy";

    await bot.answerCallbackQuery(query.id, { text: "Registrado" });

    if (metricas) {
      const textoPlanoEventos = agendaHoy.replace(/<[^>]*>/g, '');
      await actualizarMemoria(
        chatId,
        `[Cierre Nocturno: ${resultado}]\n${textoPlanoEventos}`,
        "Cierre registrado."
      );

      if (resultado === 'CUMPLIDO') {
        return bot.sendMessage(
          chatId,
          `📊 <b>Cierre Registrado</b>\n\n` +
          `<blockquote>🔥 <b>Racha actual:</b> ${metricas.racha_actual} día(s)\n` +
          `✅ <b>Días al 100%:</b> ${metricas.cumplidos}\n` +
          `⚠️ <b>Parciales:</b> ${metricas.parciales}\n` +
          `❌ <b>Fallidos:</b> ${metricas.fallidos}</blockquote>\n\n` +
          `Jornada cumplida. Usa /progreso para ver tu gráfica.`,
          { parse_mode: 'HTML' }
        );
      }

      const mensajePausaQuizz = 
        `📊 <b>Cierre Registrado</b>\n\n` +
        `<blockquote>⏸️ <b>Pausa activada. Te escucho.</b>\nIndícame por audio o texto qué cumpliste, qué faltó o si tuviste algún retroceso. Al terminar, toca <b>Procesar</b>.</blockquote>`;

      activarModoPausa(bot, chatId, mensajePausaQuizz);
    }
  }
});

// ==========================================
// ESCUCHAR MENSAJES (TEXTO, NOTAS DE VOZ, AUDIOS Y FOTOS)
// ==========================================
bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const texto = msg.text;
  const tieneMultimedia = Boolean(msg.voice || msg.audio || msg.photo);
  
  if (texto && texto.startsWith('/')) return;
  if (!texto && !tieneMultimedia) return;

  if (texto && campoEditando.has(chatId)) {
    const edicion = campoEditando.get(chatId);
    campoEditando.delete(chatId);

    if (edicion.tipo === 'PRIORIDAD') {
      const datos = borradoresPrioridades.get(chatId) || {};
      datos[edicion.campo] = texto.trim();
      borradoresPrioridades.set(chatId, datos);

      const sent = await bot.sendMessage(chatId, obtenerTextoCuadroPrioridades(datos), {
        parse_mode: 'HTML',
        reply_markup: obtenerTecladoPrioridades()
      });
      datos.messageId = sent.message_id;
      return;
    }
  }

  const estadoActual = estadoRegistro.get(chatId);

  if (estadoActual === 'ESPERANDO_CORREO' && texto) {
    if (!texto.includes('@') || !texto.includes('.')) {
      return bot.sendMessage(chatId, "⚠️ Eso no parece un correo válido. Ingresa tu correo de Google Calendar:");
    }
    await saveUser(chatId, { calendar_email: texto.trim() });
    estadoRegistro.set(chatId, 'CONFIRMAR_CALENDAR');
    
    bot.sendMessage(
      chatId, 
      "📅 <b>Paso 2/3: Comparte tu Calendar</b>\n\n" +
      "<blockquote>1️⃣ Toca para copiar este correo:\n" +
      `<code>${BOT_SERVICE_EMAIL}</code>\n\n` +
      "2️⃣ En Google Calendar ve a <b>Configuración &gt; Compartido con</b> y agrégalo con permiso de <b>Realizar cambios y consultar todos los detalles del evento</b>.\n\n" +
      "3️⃣ Al terminar, toca el botón de abajo:</blockquote>",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "🎥 Ver tutorial (30s)", url: LINK_TUTORIAL_CALENDAR }],
            [{ text: "✅ Ya compartí mi Calendar", callback_data: "CALENDAR_COMPARTIDO" }]
          ]
        }
      }
    );
    return;
  }

  if (estadoActual === 'CONFIRMAR_CALENDAR' && texto) {
    bot.sendMessage(
      chatId,
      "👇 Toca el botón <b>✅ Ya compartí mi Calendar</b> de arriba para continuar al último paso.",
      { parse_mode: 'HTML' }
    );
    return;
  }

  if (estadoActual === 'ESPERANDO_API_KEY' && texto) {
    bot.deleteMessage(chatId, msg.message_id).catch(() => {});

    const msgEspera = await bot.sendMessage(chatId, "⏳ Verificando tu API Key...");
    const validacion = await validarApiKeyGemini(texto.trim());
    bot.deleteMessage(chatId, msgEspera.message_id).catch(() => {});

    if (!validacion.valida) {
      return bot.sendMessage(
        chatId,
        `⚠️ <b>API Key rechazada:</b> ${validacion.error}\n\nVerifica que la copiaste completa desde Google AI Studio e inténtalo de nuevo:`,
        { parse_mode: 'HTML' }
      );
    }

    const usuarioPrevio = await getUser(chatId);
    await saveUser(chatId, { 
      gemini_api_key: texto.trim(),
      registrado: true,
      prioridades_texto: (usuarioPrevio && usuarioPrevio.prioridades_texto) ? usuarioPrevio.prioridades_texto : "",
      inicio_semana: (usuarioPrevio && usuarioPrevio.inicio_semana) ? usuarioPrevio.inicio_semana : Date.now(),
      historial_activo: (usuarioPrevio && usuarioPrevio.historial_activo) ? usuarioPrevio.historial_activo : [],
      resumen_memoria: (usuarioPrevio && usuarioPrevio.resumen_memoria) ? usuarioPrevio.resumen_memoria : "Sin notas activas."
    });
    estadoRegistro.delete(chatId);
    
    await bot.sendMessage(
      chatId,
      "✅ <b>¡Configuración lista! (3/3)</b>\n\n" +
      "<blockquote>🔒 Tu API Key fue guardada y borrada del chat por seguridad.\n\n" +
      "💡 <b>Pruébalo ahora:</b> escribe o envía un audio diciendo:\n" +
      "<i>\"Agenda estudiar mañana de 4pm a 6pm\"</i></blockquote>\n\n" +
      "🎯 <b>Opcional:</b> Si quieres darme más contexto con tus metas, configura tus prioridades abajo:",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "🎯 Configurar prioridades (Opcional)", callback_data: "ABRIR_EDITOR_PRIO" }],
            [{ text: "⏭️ Saltar y empezar ahora", callback_data: "PRIO_OMITIR" }],
            [{ text: "📘 Ver Guía Rápida", callback_data: "ABRIR_GUIA" }]
          ]
        }
      }
    );
    return;
  }

  const userData = await getUser(chatId);
  
  if (userData && userData.registrado) {
    manejarMensaje(bot, msg, userData, false);
  } else {
    bot.sendMessage(chatId, "⚠️ Usa /start para configurar tu cuenta.");
  }
});

// =========================================================================
// ☀️ REPORTE MATUTINO /mi_dia, 🌙 QUIZZ (8:30 PM), 📊 SEMANAL (DOM 9 PM)
// =========================================================================

function obtenerFocoCompacto(prioridadesTexto = '', esHeldyn = false) {
  const limpio = prioridadesTexto.split('⚠️ REGLA ESPECIAL')[0].trim();
  const bloques = limpio.split(/\n\n+/).map(b => b.trim()).filter(Boolean);
  if (bloques.length === 0) return "Usa /prioridades si quieres definir tu enfoque (opcional).";
  return esHeldyn ? bloques.slice(0, 2).join("\n\n") : bloques[0];
}

async function enviarResumenMatutino(chatId) {
  try {
    const userData = await getUser(chatId);
    if (!userData || !userData.registrado) return;

    const esHeldyn = Boolean(userData.es_heldyn);

    // Consultamos Calendar y Clima en paralelo para no perder tiempo
    const [agendaHoy, lineaClima] = await Promise.all([
      userData.calendar_email
        ? leerCalendarioDia(userData.calendar_email, false, true)
        : Promise.resolve("Sin calendario conectado."),
      obtenerClimaRapido(esHeldyn)
    ]);

    const fechaBonita = new Date().toLocaleDateString("es-PE", {
      timeZone: "America/Lima",
      weekday: 'long',
      day: 'numeric',
      month: 'short'
    });
    const fechaCapitalizada = fechaBonita.charAt(0).toUpperCase() + fechaBonita.slice(1);
    const focoCompacto = obtenerFocoCompacto(userData.prioridades_texto, esHeldyn);

    const mensajeManana = 
      `☀️ <b>MI DÍA — ${fechaCapitalizada}</b>\n\n` +
      `${lineaClima}` +
      `📅 <b>Agenda de hoy</b>\n` +
      `<blockquote>${agendaHoy}</blockquote>\n\n` +
      `🎯 <b>Enfoque de hoy</b>\n` +
      `<blockquote>${focoCompacto}</blockquote>\n\n` +
      `🎙️ <i>Envía un audio o texto si quieres ajustar tu agenda.</i>`;

    await bot.sendMessage(chatId, mensajeManana, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            { text: "📊 Ver Progreso", callback_data: "ABRIR_PROGRESO" },
            { text: "⏸️ Modo Pausa", callback_data: "ACTIVAR_PAUSA_RAPIDA" }
          ]
        ]
      }
    });
    await actualizarMemoria(
      chatId,
      "[Reporte Matutino]",
      `Agenda del día:\n${agendaHoy.replace(/<[^>]*>/g, '')}`
    );
  } catch (err) {
    console.error(`Error enviando resumen matutino a ${chatId}:`, err.message);
  }
}

async function enviarQuizzNocturno(chatId) {
  try {
    const userData = await getUser(chatId);
    if (!userData || !userData.registrado) return;

    const agendaHoy = userData.calendar_email 
      ? await leerCalendarioDia(userData.calendar_email, false, true)
      : "Sin calendario conectado.";

    let resumenHeldyn = "";
    if (userData.es_heldyn) {
      const hoy = obtenerFechaHoyPeru();
      const diario = (userData.diario && userData.diario.fecha === hoy)
        ? userData.diario
        : { kcal_hoy: 0, proteina_hoy_g: 0, agua_hoy_ml: 0 };
      const aguaL = ((diario.agua_hoy_ml || 0) / 1000).toFixed(2);
      resumenHeldyn =
        `\n\n🔥 <b>Balance de hoy</b>\n` +
        `<blockquote>• Calorías: <b>${diario.kcal_hoy || 0} / 1,800 kcal</b>\n` +
        `• Proteína: <b>${diario.proteina_hoy_g || 0} / 130 g</b>\n` +
        `• Agua: <b>${aguaL} / 3.00 L</b></blockquote>`;
    }

    await bot.sendMessage(
      chatId,
      `🌙 <b>CIERRE DE JORNADA</b>\n\n` +
      `<blockquote>${agendaHoy}</blockquote>` +
      `${resumenHeldyn}\n\n` +
      `🎯 <b>¿Cómo cerraste el día?</b>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "✅ Cumplí todo", callback_data: "QUIZZ_CUMPLIDO" }],
            [{ text: "⚠️ Cumplí parcial", callback_data: "QUIZZ_PARCIAL" }],
            [{ text: "❌ No cumplí", callback_data: "QUIZZ_FALLIDO" }]
          ]
        }
      }
    );
  } catch (err) {
    console.error(`Error enviando quizz nocturno a ${chatId}:`, err.message);
  }
}

async function enviarResumenSemanal(chatId) {
  try {
    const userData = await getUser(chatId);
    if (!userData || !userData.registrado) return;

    const m = userData.metricas_rendimiento || {};
    const sCump = m.semana_cumplidos || 0;
    const sParc = m.semana_parciales || 0;
    const sFall = m.semana_fallidos || 0;
    const totalSem = sCump + sParc + sFall;

    if (totalSem === 0) return;

    const pctSem = Math.round(((sCump + (sParc * 0.5)) / totalSem) * 100);

    if (typeof generarGraficoSemanal === 'function') {
      try {
        const urlGrafSem = generarGraficoSemanal(m);
        if (urlGrafSem) {
          await bot.sendPhoto(chatId, urlGrafSem);
        }
      } catch (e) {
        console.warn("No se pudo enviar gráfico semanal:", e.message);
      }
    }

    await bot.sendMessage(
      chatId,
      `📅 <b>RESUMEN SEMANAL — KAIROS AI</b>\n\n` +
      `<blockquote>📈 <b>Consistencia esta semana:</b> <b>${pctSem}%</b> <i>(${totalSem} cierres)</i>\n` +
      `🔥 <b>Racha actual:</b> ${m.racha_actual || 0} día(s)\n\n` +
      `✅ <b>Al 100%:</b> ${sCump}\n` +
      `⚠️ <b>Parciales:</b> ${sParc}\n` +
      `❌ <b>Fallidos:</b> ${sFall}</blockquote>\n\n` +
      `💡 <i>Usa /progreso para ver tu acumulado histórico.</i>`,
      { parse_mode: 'HTML' }
    );

    await reiniciarContadoresSemanales(chatId);
  } catch (err) {
    console.error(`Error enviando resumen semanal a ${chatId}:`, err.message);
  }
}

bot.onText(/\/mi_dia/, (msg) => {
  enviarResumenMatutino(msg.chat.id);
});

bot.onText(/\/probar_quizz/, (msg) => {
  enviarQuizzNocturno(msg.chat.id);
});

// 7:30 AM — Reporte matutino
cron.schedule('30 7 * * *', async () => {
  const usuarios = await getAllUsers();
  for (const u of usuarios) {
    if (u.chat_id) {
      await enviarResumenMatutino(u.chat_id);
    }
  }
}, { timezone: "America/Lima" });

// 8:30 PM — Cierre de jornada
cron.schedule('30 20 * * *', async () => {
  const usuarios = await getAllUsers();
  for (const u of usuarios) {
    if (u.chat_id) {
      await enviarQuizzNocturno(u.chat_id);
    }
  }
}, { timezone: "America/Lima" });

// Domingo 9:00 PM — Resumen semanal automático
cron.schedule('0 21 * * 0', async () => {
  const usuarios = await getAllUsers();
  for (const u of usuarios) {
    if (u.chat_id) {
      await enviarResumenSemanal(u.chat_id);
    }
  }
}, { timezone: "America/Lima" });

// 11:55 PM — Cierre y reinicio automático de déficit/proteína/agua para Heldyn
cron.schedule('55 23 * * *', async () => {
  await evaluarYCerrarDiaHeldyn();
}, { timezone: "America/Lima" });

// 3:00 AM — Limpieza segura de historiales antiguos (sin borrar cuentas)
cron.schedule('0 3 * * *', async () => {
  await limpiarUsuariosInactivos();
}, { timezone: "America/Lima" });