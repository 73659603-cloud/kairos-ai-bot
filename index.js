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
  evaluarYCerrarDiaUsuarios,
  obtenerFechaHoyPeru,
  obtenerModulosUsuario,
  tieneAlgunModuloActivo,
  obtenerDiarioBase,
  obtenerResumenBalance7Dias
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
  { command: 'mi_dia', description: '☀️ Agenda pendiente de hoy' },
  { command: 'progreso', description: '📊 Tablero de consistencia' },
  { command: 'modulos', description: '🧩 Activar o editar contadores' },
  { command: 'freno', description: '🐢 Modo Día Lento (hoy)' },
  { command: 'prioridades', description: '🎯 Mis prioridades y metas' },
  { command: 'pausa', description: '⏸️ Acumular varios mensajes' },
  { command: 'procesar', description: '🚀 Procesar mensajes en pausa' },
  { command: 'cancelar', description: '🛑 Cancelar acción actual' },
  { command: 'probar_quizz', description: '🌙 Cierre de jornada' },
  { command: 'guia', description: '📘 Guía de uso' },
  { command: 'start', description: '⚙️ Cuenta y conexión' }
]);

const estadoRegistro = new Map();
const borradoresPrioridades = new Map();
const campoEditando = new Map();

function escaparHTML(texto = '') {
  return String(texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sanitizarHTMLSeguro(texto = '') {
  const marcadores = [];
  let protegido = String(texto).replace(/<\/?(b|i|code)>/gi, (match) => {
    marcadores.push(match);
    return `__TAG_${marcadores.length - 1}__`;
  });
  protegido = escaparHTML(protegido);
  return protegido.replace(/__TAG_(\d+)__/g, (_, idx) => marcadores[Number(idx)]);
}

function formatearRatioHTML(ok, fallo) {
  const total = (ok || 0) + (fallo || 0);
  if (total === 0) return "<i>sin días cerrados</i>";
  const pct = Math.round(((ok || 0) / total) * 100);
  return `<b>${ok || 0}/${total} días</b> (${pct}%)`;
}

// =========================================================================
// 🌦️ CLIMA EN VIVO CON OPEN-METEO (GRATIS, SIN API KEY, TIMEOUT DE 2s)
// =========================================================================
async function obtenerClimaRapido() {
  try {
    const url = "https://api.open-meteo.com/v1/forecast?latitude=-12.0464&longitude=-77.0428&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=America%2FLima&forecast_days=1";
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

    return `${icono} <b>Clima:</b> ${tMin}°C – ${tMax}°C | Lluvia: ${lluvia}%\n\n`;
  } catch (_) {
    return "";
  }
}

// =========================================================================
// 🛑 COMANDO /cancelar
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
// 🧩 MENÚ MODULAR DE CONTADORES (/modulos — BOTONES O EN 1 SOLO MENSAJE)
// =========================================================================
const META_INFO_MODULOS = {
  calorias: { icono: '🔥', nombre: 'Calorías (límite)', unidad: 'kcal', ejemplo: '1800' },
  proteina: { icono: '🥩', nombre: 'Proteína', unidad: 'g', ejemplo: '130' },
  agua: { icono: '💧', nombre: 'Agua', unidad: 'ml', ejemplo: '3000' },
  ejercicio: { icono: '🏋️', nombre: 'Ejercicio', unidad: 'min', ejemplo: '30' },
  bloques: { icono: '📚', nombre: 'Bloques enfoque', unidad: 'bloques', ejemplo: '3' }
};

function construirMensajeModulos(modulos) {
  const lineas = Object.keys(META_INFO_MODULOS).map((key) => {
    const info = META_INFO_MODULOS[key];
    const conf = modulos[key];
    const estado = conf.activo ? '✅' : '⬜';
    return `${estado} ${info.icono} <b>${info.nombre}:</b> ${conf.meta} ${info.unidad}`;
  });

  return (
    `🧩 <b>CONTADORES OPCIONALES</b>\n\n` +
    `<blockquote>Activa solo lo que quieras medir. Puedes usar los botones uno por uno o configurar todo en un solo mensaje.</blockquote>\n\n` +
    `${lineas.join('\n')}`
  );
}

function construirTecladoModulos(modulos) {
  const filas = Object.keys(META_INFO_MODULOS).map((key) => {
    const info = META_INFO_MODULOS[key];
    const activo = modulos[key].activo;
    return [
      {
        text: `${activo ? '✅' : '⬜'} ${info.icono} ${info.nombre.split(' ')[0]}`,
        callback_data: `MOD_TOGGLE_${key}`
      },
      {
        text: `✏️ Meta (${modulos[key].meta})`,
        callback_data: `MOD_META_${key}`
      }
    ];
  });
  filas.push([{ text: "✍️ Configurar todo en 1 mensaje", callback_data: "MOD_RAPIDO" }]);
  filas.push([{ text: "✅ Listo / Guardar", callback_data: "MOD_CERRAR" }]);
  return { inline_keyboard: filas };
}

function resumirModulosActivos(modulos) {
  const activos = Object.keys(META_INFO_MODULOS)
    .filter(k => modulos[k] && modulos[k].activo)
    .map(k => `• ${META_INFO_MODULOS[k].icono} <b>${META_INFO_MODULOS[k].nombre.split(' ')[0]}:</b> ${modulos[k].meta} ${META_INFO_MODULOS[k].unidad}`);

  if (activos.length === 0) {
    return "<i>Sin contadores activos (solo Calendar y prioridades).</i>";
  }
  return activos.join("\n");
}

function parsearModulosEnUnMensaje(textoRaw, modulosActuales) {
  const limpio = textoRaw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();

  // Opción para apagar todos de golpe
  if (/^(ninguno|nada|apagar|apagar todos|ninguna|0)$/.test(limpio)) {
    const apagados = {};
    for (const k of Object.keys(META_INFO_MODULOS)) {
      apagados[k] = { activo: false, meta: modulosActuales[k].meta };
    }
    return { valido: true, modulos: apagados };
  }

  const nuevos = {};
  for (const k of Object.keys(META_INFO_MODULOS)) {
    nuevos[k] = { activo: false, meta: modulosActuales[k].meta };
  }

  let encontrados = 0;

  // Calorías
  const mCalDespues = limpio.match(/\b(?:calorias?|kcal)\b[^\d,.\n]{0,12}(\d+(?:[.,]\d+)?)/);
  const mCalAntes = limpio.match(/(\d+(?:[.,]\d+)?)\s*(?:kcal|calorias?)\b/);
  if (mCalDespues || mCalAntes) {
    const val = Math.round(Number((mCalDespues ? mCalDespues[1] : mCalAntes[1]).replace(',', '.')));
    if (val > 0) nuevos.calorias.meta = val;
    nuevos.calorias.activo = true;
    encontrados++;
  } else if (/\b(calorias?|kcal)\b/.test(limpio)) {
    nuevos.calorias.activo = true;
    encontrados++;
  }

  // Proteína
  const mProtDespues = limpio.match(/\b(?:proteinas?|prot)\b[^\d,.\n]{0,12}(\d+(?:[.,]\d+)?)/);
  const mProtAntes = limpio.match(/(\d+(?:[.,]\d+)?)\s*(?:g|gr|gramos?)?\s*(?:de\s+)?(?:proteinas?|prot)\b/);
  if (mProtDespues || mProtAntes) {
    const val = Math.round(Number((mProtDespues ? mProtDespues[1] : mProtAntes[1]).replace(',', '.')));
    if (val > 0) nuevos.proteina.meta = val;
    nuevos.proteina.activo = true;
    encontrados++;
  } else if (/\b(proteinas?|prot)\b/.test(limpio)) {
    nuevos.proteina.activo = true;
    encontrados++;
  }

  // Agua (convierte litros a ml automáticamente si el número es <= 15)
  const mAguaDespues = limpio.match(/\b(?:agua)\b[^\d,.\n]{0,12}(\d+(?:[.,]\d+)?)\s*(ml|l|lt|litros?)?/);
  const mAguaAntes = limpio.match(/(\d+(?:[.,]\d+)?)\s*(ml|l|lt|litros?)\s*(?:de\s+)?agua\b/);
  if (mAguaDespues || mAguaAntes) {
    const rawNum = Number((mAguaDespues ? mAguaDespues[1] : mAguaAntes[1]).replace(',', '.'));
    const unidad = (mAguaDespues ? mAguaDespues[2] : mAguaAntes[2]) || '';
    if (rawNum > 0) {
      const esLitros = unidad.startsWith('l') || rawNum <= 15;
      nuevos.agua.meta = Math.round(esLitros ? rawNum * 1000 : rawNum);
    }
    nuevos.agua.activo = true;
    encontrados++;
  } else if (/\bagua\b/.test(limpio)) {
    nuevos.agua.activo = true;
    encontrados++;
  }

  // Ejercicio
  const mEjerDespues = limpio.match(/\b(?:ejercicio|entrenar|gym|deporte|caminar)\b[^\d,.\n]{0,12}(\d+(?:[.,]\d+)?)/);
  const mEjerAntes = limpio.match(/(\d+(?:[.,]\d+)?)\s*(?:min|minutos?)\s*(?:de\s+)?(?:ejercicio|entrenar|gym|deporte|caminar)\b/);
  if (mEjerDespues || mEjerAntes) {
    const val = Math.round(Number((mEjerDespues ? mEjerDespues[1] : mEjerAntes[1]).replace(',', '.')));
    if (val > 0) nuevos.ejercicio.meta = val;
    nuevos.ejercicio.activo = true;
    encontrados++;
  } else if (/\b(ejercicio|entrenar|gym|deporte)\b/.test(limpio)) {
    nuevos.ejercicio.activo = true;
    encontrados++;
  }

  // Bloques de enfoque
  const mBloqDespues = limpio.match(/\b(?:bloques?|enfoque|estudio)\b[^\d,.\n]{0,12}(\d+(?:[.,]\d+)?)/);
  const mBloqAntes = limpio.match(/(\d+(?:[.,]\d+)?)\s*bloques?\b/);
  if (mBloqDespues || mBloqAntes) {
    const val = Math.round(Number((mBloqDespues ? mBloqDespues[1] : mBloqAntes[1]).replace(',', '.')));
    if (val > 0) nuevos.bloques.meta = val;
    nuevos.bloques.activo = true;
    encontrados++;
  } else if (/\b(bloques?|enfoque)\b/.test(limpio)) {
    nuevos.bloques.activo = true;
    encontrados++;
  }

  if (encontrados === 0) {
    return { valido: false, modulos: modulosActuales };
  }

  return { valido: true, modulos: nuevos };
}

async function enviarMenuModulos(chatId) {
  const userData = await getUser(chatId);
  if (!userData || !userData.registrado) {
    return bot.sendMessage(chatId, "⚠️ Usa /start para configurar tu cuenta.");
  }
  const modulos = obtenerModulosUsuario(userData);
  return bot.sendMessage(chatId, construirMensajeModulos(modulos), {
    parse_mode: 'HTML',
    reply_markup: construirTecladoModulos(modulos)
  });
}

bot.onText(/\/modulos/, (msg) => {
  enviarMenuModulos(msg.chat.id);
});

// =========================================================================
// 🐢 MODO DÍA LENTO (/freno)
// =========================================================================
async function alternarModoFreno(chatId) {
  const userData = await getUser(chatId);
  if (!userData || !userData.registrado) {
    return bot.sendMessage(chatId, "⚠️ Usa /start para configurar tu cuenta.");
  }

  const hoy = obtenerFechaHoyPeru();
  const estabaActivo = userData.modo_freno_fecha === hoy;

  if (estabaActivo) {
    await saveUser(chatId, { modo_freno_fecha: null });
    return bot.sendMessage(
      chatId,
      "⚡ <b>Modo Día Lento desactivado</b>\n\n" +
      "<blockquote>Volviste al modo normal con todas tus prioridades activas.</blockquote>",
      { parse_mode: 'HTML' }
    );
  }

  await saveUser(chatId, { modo_freno_fecha: hoy });
  return bot.sendMessage(
    chatId,
    "🐢 <b>Modo Día Lento activado por hoy</b>\n\n" +
    "<blockquote>• Las tareas secundarias quedan ocultas hasta mañana.\n" +
    "• Hoy solo cuentan tus mínimos diarios + 1 micro-tarea.\n" +
    "• Mañana vuelve a modo normal automáticamente (o usa /freno para desactivarlo antes).</blockquote>",
    { parse_mode: 'HTML' }
  );
}

bot.onText(/\/freno/, (msg) => {
  alternarModoFreno(msg.chat.id);
});

// =========================================================================
// 📊 COMANDO /progreso (LIMPIO, ORDENADO Y SIN NOTAS ACTIVAS)
// =========================================================================
async function enviarTableroProgreso(chatId) {
  const userData = await getUser(chatId);
  if (!userData || !userData.registrado) {
    return bot.sendMessage(chatId, "⚠️ Usa /start para configurar tu cuenta.");
  }

  const m = userData.metricas_rendimiento || {};
  const modulos = obtenerModulosUsuario(userData);
  const diario = obtenerDiarioBase(userData.diario);

  const cumplidos = m.cumplidos || 0;
  const parciales = m.parciales || 0;
  const fallidos = m.fallidos || 0;
  const totalDias = cumplidos + parciales + fallidos;
  const retrocesos = m.retrocesos || 0;

  let lineaConsistencia = "";
  if (totalDias === 0) {
    lineaConsistencia = `📈 <b>Consistencia:</b> <i>Sin cierres aún (usa /probar_quizz)</i>`;
  } else {
    const porcentaje = Math.round(((cumplidos + (parciales * 0.5)) / totalDias) * 100);
    const bloquesLlenos = Math.max(0, Math.min(10, Math.round(porcentaje / 10)));
    const barraVisual = "█".repeat(bloquesLlenos) + "░".repeat(10 - bloquesLlenos);
    lineaConsistencia = `📈 <b>Consistencia:</b> <code>[${barraVisual}]</code> <b>${porcentaje}%</b> <i>(${totalDias} días)</i>`;
  }

  const lineasHoy = [];
  const lineasHistorico = [];

  if (modulos.calorias.activo) {
    lineasHoy.push(`• <b>Calorías:</b> ${diario.kcal_hoy} / ${modulos.calorias.meta} kcal`);
    lineasHistorico.push(`🔥 <b>Calorías (&lt;=${modulos.calorias.meta}):</b> ${formatearRatioHTML(m.dias_deficit_ok, m.dias_deficit_fallo)}`);
  }
  if (modulos.proteina.activo) {
    lineasHoy.push(`• <b>Proteína:</b> ${diario.proteina_hoy_g} / ${modulos.proteina.meta} g`);
    lineasHistorico.push(`🥩 <b>Proteína (&gt;=${modulos.proteina.meta}g):</b> ${formatearRatioHTML(m.dias_proteina_ok, m.dias_proteina_fallo)}`);
  }
  if (modulos.agua.activo) {
    const aguaL = (diario.agua_hoy_ml / 1000).toFixed(2);
    const metaL = (modulos.agua.meta / 1000).toFixed(2);
    lineasHoy.push(`• <b>Agua:</b> ${aguaL} / ${metaL} L`);
    lineasHistorico.push(`💧 <b>Agua (${metaL}L):</b> ${formatearRatioHTML(m.dias_agua_ok, m.dias_agua_fallo)}`);
  }
  if (modulos.ejercicio.activo) {
    lineasHoy.push(`• <b>Ejercicio:</b> ${diario.ejercicio_hoy_min} / ${modulos.ejercicio.meta} min`);
    lineasHistorico.push(`🏋️ <b>Ejercicio (${modulos.ejercicio.meta}m):</b> ${formatearRatioHTML(m.dias_ejercicio_ok, m.dias_ejercicio_fallo)} <i>(${m.minutos_ejercicio || 0} min total)</i>`);
  }
  if (modulos.bloques.activo) {
    lineasHoy.push(`• <b>Enfoque:</b> ${diario.bloques_hoy} / ${modulos.bloques.meta} bloques`);
    lineasHistorico.push(`📚 <b>Enfoque (${modulos.bloques.meta}/día):</b> ${formatearRatioHTML(m.dias_bloques_ok, m.dias_bloques_fallo)} <i>(${m.bloques_estudio || 0} total)</i>`);
  }

  const seccionHoy = lineasHoy.length > 0
    ? `\n\n⚡ <b>HOY EN VIVO</b>\n<blockquote>${lineasHoy.join("\n")}</blockquote>`
    : "";

  const extrasHistorico = [];
  if (retrocesos > 0) extrasHistorico.push(`🔻 <b>Retrocesos:</b> ${retrocesos}`);
  if (m.peso_actual) extrasHistorico.push(`⚖️ <b>Peso actual:</b> ${m.peso_actual} kg`);

  const contenidoModulos = [...lineasHistorico, ...extrasHistorico];
  const seccionModulos = contenidoModulos.length > 0
    ? `\n\n🏆 <b>HISTÓRICO POR MÓDULO</b>\n<blockquote>${contenidoModulos.join("\n")}</blockquote>`
    : "";

  const balance7d = obtenerResumenBalance7Dias(userData.registro_areas_7d);
  const tieneBalance = !balance7d.startsWith("Sin actividad");
  const seccionBalance = tieneBalance
    ? `\n\n⚖️ <b>BALANCE (ÚLTIMOS 7 DÍAS)</b>\n<blockquote>${escaparHTML(balance7d)}</blockquote>`
    : "";

  const textoEnviar =
    `📊 <b>TABLERO DE CONSISTENCIA</b>\n\n` +
    `<blockquote>${lineaConsistencia}\n` +
    `✅ ${cumplidos} al 100%  |  ⚠️ ${parciales} parciales  |  ❌ ${fallidos} fallidos</blockquote>` +
    `${seccionHoy}` +
    `${seccionModulos}` +
    `${seccionBalance}`;

  if (typeof generarGraficoProgreso === 'function') {
    try {
      const urlGrafico = generarGraficoProgreso({ ...userData, modulos });
      if (urlGrafico) {
        await bot.sendPhoto(chatId, urlGrafico);
      }
    } catch (e) {
      console.warn("No se pudo enviar gráfico QuickChart:", e.message);
    }
  }

  return bot.sendMessage(chatId, textoEnviar, {
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [{ text: "🧩 Configurar contadores", callback_data: "ABRIR_MODULOS" }]
      ]
    }
  });
}

bot.onText(/\/progreso/, (msg) => {
  enviarTableroProgreso(msg.chat.id);
});

// =========================================================================
// 📘 COMANDO /guia (ACTUALIZADA CON TODOS LOS FLUJOS)
// =========================================================================
function enviarGuiaUso(chatId) {
  const textoGuia =
    `📘 <b>GUÍA RÁPIDA — KAIROS AI</b>\n\n` +
    `📅 <b>1. Google Calendar (voz, texto o foto)</b>\n` +
    `<blockquote>• <i>"Agenda estudiar mañana de 4pm a 6pm"</i>\n` +
    `• <i>"Mueve mi reunión de hoy a las 7pm"</i>\n` +
    `• <i>"Elimina el bloque de repaso"</i></blockquote>\n\n` +
    `🧩 <b>2. Contadores opcionales (/modulos)</b>\n` +
    `<blockquote>Activa solo lo que quieras medir (calorías, proteína, agua, ejercicio o bloques) usando los botones o escribiendo todo en 1 mensaje (ej. <i>"Calorías 1800, Agua 3L"</i>).\n` +
    `Si te equivocas al registrar, corrige restando: <i>"réstame 200 kcal"</i>.</blockquote>\n\n` +
    `🎯 <b>3. Prioridades y balance (/prioridades)</b>\n` +
    `<blockquote>Configúralas con la <b>Plantilla rápida</b>, texto libre, editor paso a paso o hablando natural (ej. <i>"Agrega Portafolio 35%"</i>).\n` +
    `El bot recuerda tus avances de los últimos 7 días para detectar desbalances y respeta tus bloques de energía.</blockquote>\n\n` +
    `⚙️ <b>4. Comandos clave</b>\n` +
    `<blockquote>• /mi_dia — Eventos pendientes del resto de hoy\n` +
    `• /progreso — Consistencia acumulada y balance 7 días\n` +
    `• /freno — Modo Día Lento (solo mínimos por hoy)\n` +
    `• /pausa y /procesar — Acumular varios mensajes seguidos\n` +
    `• /probar_quizz — Cierre de jornada\n` +
    `• /cancelar — Detener cualquier proceso</blockquote>`;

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

// =========================================================================
// ⏸️ PAUSA Y PROCESAMIENTO
// =========================================================================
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

// =========================================================================
// 🎯 EDITOR FLEXIBLE DE PRIORIDADES (/prioridades — PLANTILLA, LIBRE O PASO A PASO)
// =========================================================================
function obtenerTextoCuadroPrioridades(datos) {
  return (
    `🎯 <b>EDITOR DE PRIORIDADES</b>\n\n` +
    `<blockquote>🔒 <b>No negociables:</b> ${escaparHTML(datos.no_negociables) || '<i>(Vacío)</i>'}\n` +
    `📌 <b>Proyectos / pesos (%):</b> ${escaparHTML(datos.proyectos) || '<i>(Vacío)</i>'}\n` +
    `⚡ <b>Bloques de energía:</b> ${escaparHTML(datos.energia) || '<i>(Vacío)</i>'}\n` +
    `⏰ <b>Horario fijo:</b> ${escaparHTML(datos.horario) || '<i>(Vacío)</i>'}\n` +
    `⏳ <b>Obstáculo:</b> ${escaparHTML(datos.problema) || '<i>(Vacío)</i>'}</blockquote>`
  );
}

function obtenerTecladoPrioridades() {
  return {
    inline_keyboard: [
      [
        { text: "🔒 No negociables", callback_data: "PRIO_CAMPO_no_negociables" },
        { text: "📌 Proyectos / %", callback_data: "PRIO_CAMPO_proyectos" }
      ],
      [
        { text: "⚡ Bloques energía", callback_data: "PRIO_CAMPO_energia" },
        { text: "⏰ Horario fijo", callback_data: "PRIO_CAMPO_horario" }
      ],
      [
        { text: "⏳ Obstáculo", callback_data: "PRIO_CAMPO_problema" }
      ],
      [
        { text: "✅ Guardar Prioridades", callback_data: "PRIO_GUARDAR" }
      ],
      [
        { text: "❌ Cerrar", callback_data: "CERRAR_MENU" }
      ]
    ]
  };
}

async function abrirCuadroPrioridades(chatId) {
  if (!borradoresPrioridades.has(chatId)) {
    borradoresPrioridades.set(chatId, {
      no_negociables: '',
      proyectos: '',
      energia: '',
      horario: '',
      problema: ''
    });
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
  const textoMostrar = prioridadesLimpias
    ? sanitizarHTMLSeguro(prioridadesLimpias)
    : "<i>Aún no definiste prioridades (es opcional).</i>";

  await bot.sendMessage(
    chatId,
    `🎯 <b>TUS PRIORIDADES ACTUALES</b>\n\n` +
    `<blockquote>${textoMostrar}</blockquote>\n\n` +
    `💡 <i>También puedes modificarlas hablando normal en el chat (ej. "Agrega Leer 10% a mis prioridades").</i>`,
    {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: "📋 Plantilla rápida (copiar y editar)", callback_data: "PRIO_PLANTILLA" }],
          [
            { text: "✍️ Texto libre", callback_data: "PRIO_LIBRE" },
            { text: "🧩 Paso a paso", callback_data: "ABRIR_EDITOR_PRIO" }
          ],
          [
            { text: "🗑️ Limpiar", callback_data: "PRIO_LIMPIAR" },
            { text: "✅ Cerrar", callback_data: "CERRAR_MENU" }
          ]
        ]
      }
    }
  );
});

// =========================================================================
// ⚙️ COMANDO /start BLINDADO
// =========================================================================
function iniciarFlujoRegistro(chatId) {
  campoEditando.delete(chatId);
  saveUser(chatId, { chat_id: chatId, registrado: false });
  estadoRegistro.set(chatId, 'ESPERANDO_CORREO');

  bot.sendMessage(
    chatId,
    "⚡ <b>Bienvenido a KAIROS AI</b>\n\n" +
    "<blockquote>Tu asistente por voz, texto e imagen para gestionar tu Google Calendar y tu constancia real.\nConfigúralo en <b>3 pasos rápidos (1 min)</b>.</blockquote>\n\n" +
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
            [{ text: "🧩 Configurar contadores", callback_data: "ABRIR_MODULOS" }],
            [{ text: "🔄 Reconfigurar correo o API Key", callback_data: "REINICIAR_CUENTA_CERO" }]
          ]
        }
      }
    );
  }

  iniciarFlujoRegistro(chatId);
});

// =========================================================================
// 🎛️ MANEJADOR DE BOTONES INTERACTIVOS
// =========================================================================
bot.on('callback_query', async (query) => {
  const chatId = query.message.chat.id;
  const data = query.data;

  if (data === 'CERRAR_MENU') {
    campoEditando.delete(chatId);
    await bot.answerCallbackQuery(query.id, { text: "Cerrado" });
    bot.editMessageReplyMarkup(
      { inline_keyboard: [] },
      { chat_id: chatId, message_id: query.message.message_id }
    ).catch(() => {});
    return;
  }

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

  if (data === 'ABRIR_MODULOS') {
    await bot.answerCallbackQuery(query.id);
    enviarMenuModulos(chatId);
    return;
  }

  if (data === 'TOGGLE_FRENO_RAPIDO') {
    await bot.answerCallbackQuery(query.id);
    alternarModoFreno(chatId);
    return;
  }

  if (data === 'ACTIVAR_PAUSA_RAPIDA') {
    await bot.answerCallbackQuery(query.id, { text: "Modo pausa activado" });
    activarModoPausa(bot, chatId);
    return;
  }

  // --- BOTONES DE /modulos ---
  if (data.startsWith('MOD_TOGGLE_')) {
    const key = data.replace('MOD_TOGGLE_', '');
    const userData = await getUser(chatId);
    if (!userData) return bot.answerCallbackQuery(query.id);

    const modulos = obtenerModulosUsuario(userData);
    if (!modulos[key]) return bot.answerCallbackQuery(query.id);

    modulos[key].activo = !modulos[key].activo;
    await saveUser(chatId, { modulos });

    await bot.answerCallbackQuery(query.id, {
      text: modulos[key].activo ? `${META_INFO_MODULOS[key].nombre}: Activado` : `${META_INFO_MODULOS[key].nombre}: Apagado`
    });

    bot.editMessageText(construirMensajeModulos(modulos), {
      chat_id: chatId,
      message_id: query.message.message_id,
      parse_mode: 'HTML',
      reply_markup: construirTecladoModulos(modulos)
    }).catch(() => {});
    return;
  }

  if (data.startsWith('MOD_META_')) {
    const key = data.replace('MOD_META_', '');
    const info = META_INFO_MODULOS[key];
    if (!info) return bot.answerCallbackQuery(query.id);

    campoEditando.set(chatId, { tipo: 'MODULO_META', modulo: key });
    await bot.answerCallbackQuery(query.id);
    return bot.sendMessage(
      chatId,
      `✏️ Escribe la nueva meta diaria para <b>${info.nombre}</b> en <b>${info.unidad}</b> (solo el número, ej. <code>${info.ejemplo}</code>):`,
      { parse_mode: 'HTML' }
    );
  }

  if (data === 'MOD_RAPIDO') {
    campoEditando.set(chatId, { tipo: 'MODULO_RAPIDO' });
    await bot.answerCallbackQuery(query.id);
    return bot.sendMessage(
      chatId,
      "✍️ <b>Configura tus contadores en 1 mensaje</b>\n\n" +
      "<blockquote>Escribe los que quieras activar con su meta (los que no menciones se apagan, o escribe <code>ninguno</code> para apagar todos).\n\n" +
      "📌 <b>Ejemplo:</b> <code>Calorías 1800, Agua 3L, Ejercicio 30</code>\n" +
      "📋 <b>Disponibles:</b> calorías, proteína, agua, ejercicio, bloques</blockquote>",
      { parse_mode: 'HTML' }
    );
  }

  if (data === 'MOD_CERRAR') {
    campoEditando.delete(chatId);
    const userData = await getUser(chatId);
    const modulos = obtenerModulosUsuario(userData || {});
    await bot.answerCallbackQuery(query.id, { text: "Guardado" });
    bot.editMessageText(
      `✅ <b>Contadores guardados</b>\n\n<blockquote>${resumirModulosActivos(modulos)}</blockquote>`,
      {
        chat_id: chatId,
        message_id: query.message.message_id,
        parse_mode: 'HTML'
      }
    ).catch(() => {});
    return;
  }

  // --- BOTONES DE /prioridades ---
  if (data === 'ABRIR_EDITOR_PRIO') {
    await bot.answerCallbackQuery(query.id);
    abrirCuadroPrioridades(chatId);
    return;
  }

  if (data === 'PRIO_PLANTILLA') {
    campoEditando.set(chatId, { tipo: 'PRIORIDAD_LIBRE' });
    await bot.answerCallbackQuery(query.id);
    return bot.sendMessage(
      chatId,
      "📋 <b>Toca la plantilla para copiarla, edítala y envíala en un solo mensaje:</b>\n\n" +
      "<code>No negociables diarios:\n- \n\nProyectos / hábitos (% o frecuencia):\n- Proyecto 1 (40%)\n- Proyecto 2 (30%)\n- Hábito (2x semana, 10%)\n\nBloques de energía:\n- Mañanas: \n- Tardes: </code>",
      { parse_mode: 'HTML' }
    );
  }

  if (data === 'PRIO_LIBRE') {
    campoEditando.set(chatId, { tipo: 'PRIORIDAD_LIBRE' });
    await bot.answerCallbackQuery(query.id);
    return bot.sendMessage(
      chatId,
      "✍️ <b>Envía tus prioridades en un solo mensaje</b>\n\n" +
      "<blockquote>Puedes poner no negociables, proyectos con % o frecuencia semanal, y tus bloques de energía.</blockquote>",
      { parse_mode: 'HTML' }
    );
  }

  if (data === 'PRIO_LIMPIAR') {
    await saveUser(chatId, { prioridades_texto: "" });
    await bot.answerCallbackQuery(query.id, { text: "Prioridades borradas" });
    return bot.sendMessage(chatId, "🗑️ Prioridades limpiadas. El bot vuelve a modo neutral.");
  }

  if (data === 'PRIO_OMITIR') {
    await bot.answerCallbackQuery(query.id, { text: "Listo para usar" });
    estadoRegistro.delete(chatId);
    campoEditando.delete(chatId);
    return bot.sendMessage(
      chatId,
      "✅ <b>Listo para usar</b>\n\n" +
      "<blockquote>Dime por texto, audio o imagen qué eventos quieres crear, editar o borrar en tu Calendar.</blockquote>\n\n" +
      "💡 <i>Cuando quieras activar contadores o metas, usa /modulos o /prioridades.</i>",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "🧩 Ver contadores opcionales", callback_data: "ABRIR_MODULOS" }],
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
        detalleCambios.push(`${icono} <b>${escaparHTML(ev.titulo)}</b>`);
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
        `❌ <b>Error en Calendar:</b> ${escaparHTML(ultimoError)}\n\n` +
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
      no_negociables: '🔒 No negociables diarios (ej. Alimentación, 3L agua)',
      proyectos: '📌 Proyectos / hábitos con % o frecuencia (ej. Portafolio 35%, Limpieza 2x sem)',
      energia: '⚡ Bloques de energía (ej. PC en mañanas, salir en tardes)',
      horario: '⏰ Horario fijo ocupado',
      problema: '⏳ Obstáculo principal'
    };
    campoEditando.set(chatId, { tipo: 'PRIORIDAD', campo });
    await bot.answerCallbackQuery(query.id);
    bot.sendMessage(chatId, `✍️ Ingresa <b>${nombres[campo]}</b>:`, { parse_mode: 'HTML' });
    return;
  }

  if (data === 'PRIO_GUARDAR') {
    await bot.answerCallbackQuery(query.id, { text: "Guardado" });
    const datos = borradoresPrioridades.get(chatId) || {};
    const bloques = [];
    if (datos.no_negociables) bloques.push(`🔒 <b>No negociables:</b> ${escaparHTML(datos.no_negociables)}`);
    if (datos.proyectos) bloques.push(`📌 <b>Proyectos / pesos:</b> ${escaparHTML(datos.proyectos)}`);
    if (datos.energia) bloques.push(`⚡ <b>Bloques de energía:</b> ${escaparHTML(datos.energia)}`);
    if (datos.horario) bloques.push(`⏰ <b>Horario fijo:</b> ${escaparHTML(datos.horario)}`);
    if (datos.problema) bloques.push(`⏳ <b>Obstáculo:</b> ${escaparHTML(datos.problema)}`);

    const textoFinal = bloques.join("\n\n");
    const usuarioPrevio = await getUser(chatId);

    await saveUser(chatId, {
      prioridades_texto: textoFinal,
      registrado: true,
      inicio_semana: (usuarioPrevio && usuarioPrevio.inicio_semana) ? usuarioPrevio.inicio_semana : Date.now(),
      historial_activo: (usuarioPrevio && usuarioPrevio.historial_activo) ? usuarioPrevio.historial_activo : [],
      resumen_memoria: (usuarioPrevio && usuarioPrevio.resumen_memoria) ? usuarioPrevio.resumen_memoria : "Sin notas activas."
    });

    bot.editMessageReplyMarkup(
      { inline_keyboard: [] },
      { chat_id: chatId, message_id: query.message.message_id }
    ).catch(() => {});

    borradoresPrioridades.delete(chatId);
    estadoRegistro.delete(chatId);
    campoEditando.delete(chatId);

    return bot.sendMessage(chatId, "✅ <b>Prioridades guardadas correctamente.</b>", { parse_mode: 'HTML' });
  }

  // --- BOTONES DEL QUIZZ NOCTURNO ---
  if (data.startsWith('QUIZZ_')) {
    const resultado = data.replace('QUIZZ_', '');
    const metricas = await registrarLogro(chatId, resultado);
    const userData = await getUser(chatId);
    const agendaHoy = (userData && userData.calendar_email)
      ? await leerCalendarioDia(userData.calendar_email, false, true, false)
      : "Sin eventos registrados hoy";

    await bot.answerCallbackQuery(query.id, { text: "Registrado" });

    if (metricas) {
      const textoPlanoEventos = agendaHoy.replace(/<[^>]*>/g, '');
      await actualizarMemoria(
        chatId,
        `[Cierre Nocturno: ${resultado}]\n${textoPlanoEventos}`,
        "Cierre registrado."
      );

      const total = metricas.cumplidos + metricas.parciales + metricas.fallidos;
      const pct = total > 0 ? Math.round(((metricas.cumplidos + metricas.parciales * 0.5) / total) * 100) : 0;

      if (resultado === 'CUMPLIDO') {
        return bot.sendMessage(
          chatId,
          `📊 <b>Cierre Registrado</b>\n\n` +
          `<blockquote>📈 <b>Consistencia acumulada:</b> ${pct}% (${total} días)\n` +
          `✅ ${metricas.cumplidos} al 100%  |  ⚠️ ${metricas.parciales} parciales  |  ❌ ${metricas.fallidos} fallidos</blockquote>`,
          { parse_mode: 'HTML' }
        );
      }

      const mensajePausaQuizz =
        `📊 <b>Cierre Registrado</b> <i>(Consistencia real: ${pct}% en ${total} días)</i>\n\n` +
        `<blockquote>⏸️ <b>Pausa activada.</b>\nSi quieres registrar en qué áreas avanzaste hoy o qué faltó, envíame un audio o texto y toca <b>Procesar</b> (o sal de pausa si no hace falta).</blockquote>`;

      activarModoPausa(bot, chatId, mensajePausaQuizz);
    }
  }
});

// =========================================================================
// 💬 ESCUCHAR MENSAJES (TEXTO, NOTAS DE VOZ, AUDIOS Y FOTOS)
// =========================================================================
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

    if (edicion.tipo === 'PRIORIDAD_LIBRE') {
      await saveUser(chatId, { prioridades_texto: texto.trim() });
      return bot.sendMessage(chatId, "✅ <b>Prioridades guardadas correctamente.</b>", { parse_mode: 'HTML' });
    }

    if (edicion.tipo === 'MODULO_META') {
      const valor = Number(texto.trim().replace(',', '.'));
      const info = META_INFO_MODULOS[edicion.modulo];
      if (isNaN(valor) || valor <= 0) {
        campoEditando.set(chatId, edicion);
        return bot.sendMessage(chatId, `⚠️ Ingresa un número mayor a 0 (ej. ${info.ejemplo}):`);
      }

      const userData = await getUser(chatId);
      const modulos = obtenerModulosUsuario(userData);
      modulos[edicion.modulo].meta = Math.round(valor);
      modulos[edicion.modulo].activo = true;
      await saveUser(chatId, { modulos });

      await bot.sendMessage(
        chatId,
        `✅ Meta de <b>${info.nombre}</b> guardada en <b>${Math.round(valor)} ${info.unidad}</b>.`,
        { parse_mode: 'HTML' }
      );
      return enviarMenuModulos(chatId);
    }

    if (edicion.tipo === 'MODULO_RAPIDO') {
      const userData = await getUser(chatId);
      const modulosActuales = obtenerModulosUsuario(userData);
      const resultado = parsearModulosEnUnMensaje(texto, modulosActuales);

      if (!resultado.valido) {
        campoEditando.set(chatId, edicion);
        return bot.sendMessage(
          chatId,
          "⚠️ No reconocí ningún contador. Escribe algo como <code>Calorías 1800, Agua 3L</code> (o <code>ninguno</code> para apagar todos):",
          { parse_mode: 'HTML' }
        );
      }

      await saveUser(chatId, { modulos: resultado.modulos });
      return bot.sendMessage(
        chatId,
        `✅ <b>Contadores guardados</b>\n\n<blockquote>${resumirModulosActivos(resultado.modulos)}</blockquote>`,
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [{ text: "🧩 Editar contadores", callback_data: "ABRIR_MODULOS" }]
            ]
          }
        }
      );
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
        `⚠️ <b>API Key rechazada:</b> ${escaparHTML(validacion.error)}\n\nVerifica que la copiaste completa desde Google AI Studio e inténtalo de nuevo:`,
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
      "🧩 <b>Opcional:</b> Activa contadores en /modulos o define metas en /prioridades:",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "🧩 Elegir contadores (Opcional)", callback_data: "ABRIR_MODULOS" }],
            [{ text: "🎯 Configurar prioridades (Opcional)", callback_data: "PRIO_PLANTILLA" }],
            [{ text: "⏭️ Empezar ahora", callback_data: "PRIO_OMITIR" }]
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
// ☀️ REPORTE MATUTINO /mi_dia (SOLO EVENTOS PENDIENTES, SIN BLOQUE ENFOQUE)
// =========================================================================
async function enviarResumenMatutino(chatId) {
  try {
    const userData = await getUser(chatId);
    if (!userData || !userData.registrado) return;

    const hoy = obtenerFechaHoyPeru();
    const modoFreno = userData.modo_freno_fecha === hoy;

    const [agendaHoy, lineaClima] = await Promise.all([
      userData.calendar_email
        ? leerCalendarioDia(userData.calendar_email, false, true, true)
        : Promise.resolve("Sin calendario conectado."),
      obtenerClimaRapido()
    ]);

    const fechaBonita = new Date().toLocaleDateString("es-PE", {
      timeZone: "America/Lima",
      weekday: 'long',
      day: 'numeric',
      month: 'short'
    });
    const fechaCapitalizada = fechaBonita.charAt(0).toUpperCase() + fechaBonita.slice(1);

    const avisoFreno = modoFreno
      ? `🐢 <b>Modo Día Lento activo:</b> hoy solo mínimos diarios + 1 micro-tarea.\n\n`
      : "";

    const mensajeManana =
      `☀️ <b>MI DÍA — ${fechaCapitalizada}</b>\n\n` +
      `${avisoFreno}` +
      `${lineaClima}` +
      `📅 <b>Agenda pendiente de hoy</b>\n` +
      `<blockquote>${agendaHoy}</blockquote>\n\n` +
      `🎙️ <i>Envía un audio o texto si quieres organizar o ajustar tu día.</i>`;

    await bot.sendMessage(chatId, mensajeManana, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            { text: "📊 Progreso", callback_data: "ABRIR_PROGRESO" },
            { text: "⏸️ Pausa", callback_data: "ACTIVAR_PAUSA_RAPIDA" },
            { text: modoFreno ? "⚡ Salir /freno" : "🐢 /freno", callback_data: "TOGGLE_FRENO_RAPIDO" }
          ]
        ]
      }
    });
    await actualizarMemoria(
      chatId,
      "[Reporte Matutino]",
      `Agenda pendiente:\n${agendaHoy.replace(/<[^>]*>/g, '')}`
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
      ? await leerCalendarioDia(userData.calendar_email, false, true, false)
      : "Sin calendario conectado.";

    const modulos = obtenerModulosUsuario(userData);
    let resumenModulosHoy = "";

    if (tieneAlgunModuloActivo(modulos)) {
      const diario = obtenerDiarioBase(userData.diario);
      const lineas = [];
      if (modulos.calorias.activo) lineas.push(`• Calorías: <b>${diario.kcal_hoy} / ${modulos.calorias.meta} kcal</b>`);
      if (modulos.proteina.activo) lineas.push(`• Proteína: <b>${diario.proteina_hoy_g} / ${modulos.proteina.meta} g</b>`);
      if (modulos.agua.activo) lineas.push(`• Agua: <b>${(diario.agua_hoy_ml / 1000).toFixed(2)} / ${(modulos.agua.meta / 1000).toFixed(2)} L</b>`);
      if (modulos.ejercicio.activo) lineas.push(`• Ejercicio: <b>${diario.ejercicio_hoy_min} / ${modulos.ejercicio.meta} min</b>`);
      if (modulos.bloques.activo) lineas.push(`• Enfoque: <b>${diario.bloques_hoy} / ${modulos.bloques.meta} bloques</b>`);

      if (lineas.length > 0) {
        resumenModulosHoy = `\n\n⚡ <b>Balance de hoy</b>\n<blockquote>${lineas.join("\n")}</blockquote>`;
      }
    }

    await bot.sendMessage(
      chatId,
      `🌙 <b>CIERRE DE JORNADA</b>\n\n` +
      `<blockquote>${agendaHoy}</blockquote>` +
      `${resumenModulosHoy}\n\n` +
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

    const balance7d = obtenerResumenBalance7Dias(userData.registro_areas_7d);
    const bloqueBalance = !balance7d.startsWith("Sin actividad")
      ? `\n\n⚖️ <b>Balance de áreas esta semana</b>\n<blockquote>${escaparHTML(balance7d)}</blockquote>`
      : "";

    await bot.sendMessage(
      chatId,
      `📅 <b>RESUMEN SEMANAL — KAIROS AI</b>\n\n` +
      `<blockquote>📈 <b>Consistencia semanal:</b> <b>${pctSem}%</b> <i>(${totalSem} cierres)</i>\n` +
      `✅ ${sCump} al 100%  |  ⚠️ ${sParc} parciales  |  ❌ ${sFall} fallidos</blockquote>` +
      `${bloqueBalance}\n\n` +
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
    if (u.chat_id) await enviarResumenMatutino(u.chat_id);
  }
}, { timezone: "America/Lima" });

// 8:30 PM — Cierre de jornada
cron.schedule('30 20 * * *', async () => {
  const usuarios = await getAllUsers();
  for (const u of usuarios) {
    if (u.chat_id) await enviarQuizzNocturno(u.chat_id);
  }
}, { timezone: "America/Lima" });

// Domingo 9:00 PM — Resumen semanal automático
cron.schedule('0 21 * * 0', async () => {
  const usuarios = await getAllUsers();
  for (const u of usuarios) {
    if (u.chat_id) await enviarResumenSemanal(u.chat_id);
  }
}, { timezone: "America/Lima" });

// 11:55 PM — Cierre y reinicio automático de módulos diarios para todos los usuarios activos
cron.schedule('55 23 * * *', async () => {
  await evaluarYCerrarDiaUsuarios();
}, { timezone: "America/Lima" });

// 3:00 AM — Limpieza segura de historiales antiguos (sin borrar cuentas)
cron.schedule('0 3 * * *', async () => {
  await limpiarUsuariosInactivos();
}, { timezone: "America/Lima" });