// Priorizar IPv4 para evitar latencia en entornos VPS (Oracle Cloud)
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
  obtenerResumenBalance7Dias,
  obtenerBotServiceEmail
} = require('./firebase');
const { agendarEvento, leerCalendarioDia, validarPermisoCalendar } = require('./calendar');
const { validarApiKeyGemini } = require('./gemini');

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

const LINK_TUTORIAL_CALENDAR = process.env.LINK_TUTORIAL_CALENDAR || "https://youtu.be/J2-Sp8YdWuY?si=xlhlX7AbZgzZE5NM";
const LINK_TUTORIAL_GEMINI = process.env.LINK_TUTORIAL_GEMINI || "https://youtu.be/pChPDe87ltw?si=iLv4fC2iukN6jxsi";
const BOT_SERVICE_EMAIL = obtenerBotServiceEmail();

// Coordenadas por defecto (Perú) configurables por variables de entorno
const CLIMA_LAT = process.env.CLIMA_LAT || "-12.0464";
const CLIMA_LON = process.env.CLIMA_LON || "-77.0428";

console.log("KAIROS AI iniciado (IPv4 prioritario).");

bot.setMyCommands([
  { command: 'mi_dia', description: '☀️ Agenda pendiente de hoy' },
  { command: 'progreso', description: '📊 Tablero de consistencia' },
  { command: 'modulos', description: '🧩 Activar o editar hábitos' },
  { command: 'prioridades', description: '🎯 Mis prioridades y metas' },
  { command: 'freno', description: '🐢 Modo Día Lento (hoy)' },
  { command: 'pausa', description: '⏸️ Acumular varios mensajes' },
  { command: 'procesar', description: '🚀 Procesar mensajes en pausa' },
  { command: 'cancelar', description: '🛑 Cancelar acción actual' },
  { command: 'probar_quizz', description: '🌙 Cierre de jornada' },
  { command: 'guia', description: '📘 Guía de uso' },
  { command: 'start', description: '⚙️ Cuenta y configuración' }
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

// Clima diario para Perú (Open-Meteo, sin API Key)
async function obtenerClimaRapido() {
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${CLIMA_LAT}&longitude=${CLIMA_LON}&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=America%2FLima&forecast_days=1`;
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

    return `${icono} <b>Clima:</b> ${tMin}°C – ${tMax}°C  |  Lluvia: ${lluvia}%\n\n`;
  } catch (_) {
    return "";
  }
}

// --- /cancelar ---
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

// --- /modulos (hábitos y contadores opcionales) ---
const META_INFO_MODULOS = {
  calorias: { icono: '🔥', nombre: 'Calorías (rango)', unidad: 'kcal', ejemplo: '1700-1900', esRango: true },
  proteina: { icono: '🥩', nombre: 'Proteína', unidad: 'g', ejemplo: '120' },
  agua: { icono: '💧', nombre: 'Agua', unidad: 'ml', ejemplo: '2500' },
  ejercicio: { icono: '🏋️', nombre: 'Ejercicio', unidad: 'min', ejemplo: '30' },
  sueno: { icono: '😴', nombre: 'Sueño', unidad: 'h', ejemplo: '7.5', esDecimal: true },
  lectura: { icono: '📖', nombre: 'Lectura', unidad: 'min', ejemplo: '20' },
  bloques: { icono: '📚', nombre: 'Enfoque', unidad: 'bloques', ejemplo: '3' }
};

function formatearMetaModulo(key, conf) {
  const info = META_INFO_MODULOS[key];
  if (info.esRango) {
    return `${conf.min}–${conf.max} ${info.unidad}`;
  }
  return `${conf.meta} ${info.unidad}`;
}

function construirMensajeModulos(modulos) {
  const lineas = Object.keys(META_INFO_MODULOS).map((key) => {
    const info = META_INFO_MODULOS[key];
    const conf = modulos[key];
    const estado = conf.activo ? '✅' : '⬜';
    return `${estado} ${info.icono} <b>${info.nombre}:</b> ${formatearMetaModulo(key, conf)}`;
  });

  return (
    `🧩 <b>HÁBITOS Y CONTADORES</b>\n\n` +
    `<blockquote>Activa solo lo que quieras medir. Puedes usar los botones o copiar la plantilla para configurar todo en un mensaje.</blockquote>\n\n` +
    `${lineas.join('\n')}`
  );
}

function construirTecladoModulos(modulos) {
  const filas = Object.keys(META_INFO_MODULOS).map((key) => {
    const info = META_INFO_MODULOS[key];
    const conf = modulos[key];
    const etiquetaMeta = info.esRango ? `${conf.min}-${conf.max}` : `${conf.meta}`;
    return [
      {
        text: `${conf.activo ? '✅' : '⬜'} ${info.icono} ${info.nombre.split(' ')[0]}`,
        callback_data: `MOD_TOGGLE_${key}`
      },
      {
        text: `✏️ ${etiquetaMeta}`,
        callback_data: `MOD_META_${key}`
      }
    ];
  });
  filas.push([{ text: "📋 Configurar con plantilla (1 mensaje)", callback_data: "MOD_RAPIDO" }]);
  filas.push([{ text: "✅ Guardar y cerrar", callback_data: "MOD_CERRAR" }]);
  return { inline_keyboard: filas };
}

function resumirModulosActivos(modulos) {
  const activos = Object.keys(META_INFO_MODULOS)
    .filter(k => modulos[k] && modulos[k].activo)
    .map(k => `• ${META_INFO_MODULOS[k].icono} <b>${META_INFO_MODULOS[k].nombre.split(' ')[0]}:</b> ${formatearMetaModulo(k, modulos[k])}`);

  if (activos.length === 0) {
    return "<i>Sin contadores activos (solo Calendar y prioridades).</i>";
  }
  return activos.join("\n");
}

function parsearRangoCalorias(texto) {
  const limpio = texto.toLowerCase().trim();
  const matchRango = limpio.match(/(\d{3,5})\s*(?:-|a|al|hasta|\/|\s)\s*(\d{3,5})/);
  if (matchRango) {
    let min = Math.round(Number(matchRango[1]));
    let max = Math.round(Number(matchRango[2]));
    if (min > 0 && max > 0) {
      if (min > max) [min, max] = [max, min];
      return { valido: true, min, max };
    }
  }

  const matchUnico = limpio.match(/(\d{3,5})/);
  if (matchUnico) {
    const base = Math.round(Number(matchUnico[1]));
    if (base > 0) {
      return {
        valido: true,
        min: Math.max(100, base - 100),
        max: base + 100
      };
    }
  }

  return { valido: false };
}

function parsearModulosEnUnMensaje(textoRaw, modulosActuales) {
  const limpio = textoRaw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();

  if (/^(ninguno|nada|apagar|apagar todos|ninguna|0)$/.test(limpio)) {
    const apagados = {};
    for (const k of Object.keys(META_INFO_MODULOS)) {
      apagados[k] = { ...modulosActuales[k], activo: false };
    }
    return { valido: true, modulos: apagados };
  }

  const nuevos = {};
  for (const k of Object.keys(META_INFO_MODULOS)) {
    nuevos[k] = { ...modulosActuales[k], activo: false };
  }

  let encontrados = 0;

  // Calorías (rango o número único con margen ±100)
  const mCalRangoDespues = limpio.match(/\b(?:calorias?|kcal)\b[^\d\n]{0,12}(\d{3,5})\s*(?:-|a|al|hasta|\/)\s*(\d{3,5})/);
  const mCalRangoAntes = limpio.match(/(\d{3,5})\s*(?:-|a|al|hasta|\/)\s*(\d{3,5})\s*(?:kcal|calorias?)\b/);
  const mCalDespues = limpio.match(/\b(?:calorias?|kcal)\b[^\d,.\n]{0,12}(\d+(?:[.,]\d+)?)/);
  const mCalAntes = limpio.match(/(\d+(?:[.,]\d+)?)\s*(?:kcal|calorias?)\b/);

  if (mCalRangoDespues || mCalRangoAntes) {
    const match = mCalRangoDespues || mCalRangoAntes;
    let min = Math.round(Number(match[1]));
    let max = Math.round(Number(match[2]));
    if (min > max) [min, max] = [max, min];
    nuevos.calorias.min = min;
    nuevos.calorias.max = max;
    nuevos.calorias.activo = true;
    encontrados++;
  } else if (mCalDespues || mCalAntes) {
    const base = Math.round(Number((mCalDespues ? mCalDespues[1] : mCalAntes[1]).replace(',', '.')));
    if (base > 0) {
      nuevos.calorias.min = Math.max(100, base - 100);
      nuevos.calorias.max = base + 100;
    }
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

  // Agua (convierte litros a ml si el valor es <= 15)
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

  // Sueño
  const mSuenoDespues = limpio.match(/\b(?:sueno|dormir|descanso)\b[^\d,.\n]{0,12}(\d+(?:[.,]\d+)?)/);
  const mSuenoAntes = limpio.match(/(\d+(?:[.,]\d+)?)\s*(?:h|hs|hrs?|horas?)\s*(?:de\s+)?(?:sueno|dormir|descanso)\b/);
  if (mSuenoDespues || mSuenoAntes) {
    const val = Math.round(Number((mSuenoDespues ? mSuenoDespues[1] : mSuenoAntes[1]).replace(',', '.')) * 10) / 10;
    if (val > 0 && val <= 24) nuevos.sueno.meta = val;
    nuevos.sueno.activo = true;
    encontrados++;
  } else if (/\b(sueno|dormir)\b/.test(limpio)) {
    nuevos.sueno.activo = true;
    encontrados++;
  }

  // Lectura
  const mLectDespues = limpio.match(/\b(?:lectura|leer)\b[^\d,.\n]{0,12}(\d+(?:[.,]\d+)?)/);
  const mLectAntes = limpio.match(/(\d+(?:[.,]\d+)?)\s*(?:min|minutos?)\s*(?:de\s+)?(?:lectura|leer)\b/);
  if (mLectDespues || mLectAntes) {
    const val = Math.round(Number((mLectDespues ? mLectDespues[1] : mLectAntes[1]).replace(',', '.')));
    if (val > 0) nuevos.lectura.meta = val;
    nuevos.lectura.activo = true;
    encontrados++;
  } else if (/\b(lectura|leer)\b/.test(limpio)) {
    nuevos.lectura.activo = true;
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

// --- /freno (Modo Día Lento) ---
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
    "<blockquote>• Las tareas secundarias quedan pausadas hasta mañana.\n" +
    "• Hoy solo cuentan tus mínimos diarios + 1 micro-tarea.\n" +
    "• Mañana regresa a modo normal automáticamente.</blockquote>",
    { parse_mode: 'HTML' }
  );
}

bot.onText(/\/freno/, (msg) => {
  alternarModoFreno(msg.chat.id);
});

// --- /progreso ---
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
  const calOk = m.dias_calorias_ok ?? m.dias_deficit_ok ?? 0;
  const calFallo = m.dias_calorias_fallo ?? m.dias_deficit_fallo ?? 0;

  if (modulos.calorias.activo) {
    lineasHoy.push(`🔥 <b>Calorías:</b> ${diario.kcal_hoy} kcal <i>(rango ${modulos.calorias.min}–${modulos.calorias.max})</i>`);
    lineasHistorico.push(`🔥 <b>Calorías (${modulos.calorias.min}–${modulos.calorias.max}):</b> ${formatearRatioHTML(calOk, calFallo)}`);
  }
  if (modulos.proteina.activo) {
    lineasHoy.push(`🥩 <b>Proteína:</b> ${diario.proteina_hoy_g} / ${modulos.proteina.meta} g`);
    lineasHistorico.push(`🥩 <b>Proteína (${modulos.proteina.meta}g):</b> ${formatearRatioHTML(m.dias_proteina_ok, m.dias_proteina_fallo)}`);
  }
  if (modulos.agua.activo) {
    const aguaL = (diario.agua_hoy_ml / 1000).toFixed(2);
    const metaL = (modulos.agua.meta / 1000).toFixed(2);
    lineasHoy.push(`💧 <b>Agua:</b> ${aguaL} / ${metaL} L`);
    lineasHistorico.push(`💧 <b>Agua (${metaL}L):</b> ${formatearRatioHTML(m.dias_agua_ok, m.dias_agua_fallo)}`);
  }
  if (modulos.ejercicio.activo) {
    lineasHoy.push(`🏋️ <b>Ejercicio:</b> ${diario.ejercicio_hoy_min} / ${modulos.ejercicio.meta} min`);
    lineasHistorico.push(`🏋️ <b>Ejercicio (${modulos.ejercicio.meta}m):</b> ${formatearRatioHTML(m.dias_ejercicio_ok, m.dias_ejercicio_fallo)} <i>(${m.minutos_ejercicio || 0} min total)</i>`);
  }
  if (modulos.sueno.activo) {
    lineasHoy.push(`😴 <b>Sueño:</b> ${diario.sueno_hoy_h} / ${modulos.sueno.meta} h`);
    lineasHistorico.push(`😴 <b>Sueño (${modulos.sueno.meta}h):</b> ${formatearRatioHTML(m.dias_sueno_ok, m.dias_sueno_fallo)}`);
  }
  if (modulos.lectura.activo) {
    lineasHoy.push(`📖 <b>Lectura:</b> ${diario.lectura_hoy_min} / ${modulos.lectura.meta} min`);
    lineasHistorico.push(`📖 <b>Lectura (${modulos.lectura.meta}m):</b> ${formatearRatioHTML(m.dias_lectura_ok, m.dias_lectura_fallo)} <i>(${m.minutos_lectura || 0} min total)</i>`);
  }
  if (modulos.bloques.activo) {
    lineasHoy.push(`📚 <b>Enfoque:</b> ${diario.bloques_hoy} / ${modulos.bloques.meta} bloques`);
    lineasHistorico.push(`📚 <b>Enfoque (${modulos.bloques.meta}/día):</b> ${formatearRatioHTML(m.dias_bloques_ok, m.dias_bloques_fallo)} <i>(${m.bloques_estudio || 0} total)</i>`);
  }

  const seccionHoy = lineasHoy.length > 0
    ? `\n\n⚡ <b>Hoy en vivo</b>\n<blockquote>${lineasHoy.join("\n")}</blockquote>`
    : "";

  const extrasHistorico = [];
  if (retrocesos > 0) extrasHistorico.push(`🔻 <b>Retrocesos:</b> ${retrocesos}`);
  if (m.peso_actual) extrasHistorico.push(`⚖️ <b>Peso actual:</b> ${m.peso_actual} kg`);

  const contenidoModulos = [...lineasHistorico, ...extrasHistorico];
  const seccionModulos = contenidoModulos.length > 0
    ? `\n\n🏆 <b>Histórico por hábito</b>\n<blockquote>${contenidoModulos.join("\n")}</blockquote>`
    : "";

  const balance7d = obtenerResumenBalance7Dias(userData.registro_areas_7d);
  const tieneBalance = !balance7d.startsWith("Sin actividad");
  const seccionBalance = tieneBalance
    ? `\n\n⚖️ <b>Balance (últimos 7 días)</b>\n<blockquote>${escaparHTML(balance7d)}</blockquote>`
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
        [{ text: "🧩 Configurar hábitos", callback_data: "ABRIR_MODULOS" }]
      ]
    }
  });
}

bot.onText(/\/progreso/, (msg) => {
  enviarTableroProgreso(msg.chat.id);
});

// --- /guia ---
function enviarGuiaUso(chatId) {
  const textoGuia =
    `📘 <b>GUÍA RÁPIDA — KAIROS AI</b>\n\n` +
    `📅 <b>1. Google Calendar (voz, texto o foto)</b>\n` +
    `<blockquote>• <i>"Agenda estudiar mañana de 4pm a 6pm"</i>\n` +
    `• <i>"Mueve mi reunión de hoy a las 7pm"</i>\n` +
    `• <i>"Elimina el bloque de repaso"</i></blockquote>\n\n` +
    `🧩 <b>2. Hábitos y contadores (/modulos)</b>\n` +
    `<blockquote>Activa solo lo que necesites: calorías por rango (ej. <i>1700–1900</i>), proteína, agua, ejercicio, sueño, lectura o bloques de enfoque.\n` +
    `Si te equivocas al registrar, corrige restando: <i>"réstame 200 kcal"</i>.</blockquote>\n\n` +
    `🎯 <b>3. Prioridades y metas (/prioridades)</b>\n` +
    `<blockquote>Configúralas con la <b>Plantilla rápida</b>, texto libre o hablando normal en el chat (ej. <i>"Agrega Inglés 20%"</i>).</blockquote>\n\n` +
    `⚙️ <b>4. Comandos principales</b>\n` +
    `<blockquote>• /mi_dia — Agenda pendiente de hoy\n` +
    `• /progreso — Tablero de consistencia y balance 7 días\n` +
    `• /freno — Modo Día Lento (solo mínimos por hoy)\n` +
    `• /pausa y /procesar — Acumular varios mensajes\n` +
    `• /start — Cambiar correo, API Key o ver tu sesión</blockquote>`;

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

// --- /pausa y /procesar ---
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

// --- /prioridades ---
function obtenerTextoCuadroPrioridades(datos) {
  return (
    `🎯 <b>EDITOR DE PRIORIDADES</b>\n\n` +
    `<blockquote>🔒 <b>No negociables:</b> ${escaparHTML(datos.no_negociables) || '<i>(Vacío)</i>'}\n` +
    `📌 <b>Proyectos / metas:</b> ${escaparHTML(datos.proyectos) || '<i>(Vacío)</i>'}\n` +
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
        { text: "✅ Guardar prioridades", callback_data: "PRIO_GUARDAR" }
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

async function enviarMenuPrioridades(chatId) {
  const userData = await getUser(chatId);
  if (!userData || !userData.registrado) {
    return bot.sendMessage(chatId, "⚠️ Usa /start para configurar tu cuenta.");
  }

  const prioridadesLimpias = (userData.prioridades_texto || '').split('⚠️ REGLA ESPECIAL')[0].trim();
  const textoMostrar = prioridadesLimpias
    ? sanitizarHTMLSeguro(prioridadesLimpias)
    : "<i>Aún no definiste prioridades (es opcional).</i>";

  return bot.sendMessage(
    chatId,
    `🎯 <b>TUS PRIORIDADES ACTUALES</b>\n\n` +
    `<blockquote>${textoMostrar}</blockquote>\n\n` +
    `💡 <i>También puedes editarlas hablando normal en el chat (ej. "Agrega Leer 15% a mis prioridades").</i>`,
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
}

bot.onText(/\/prioridades/, (msg) => {
  enviarMenuPrioridades(msg.chat.id);
});

// --- /start (registro inicial y edición individual sin perder datos) ---
function iniciarFlujoRegistro(chatId) {
  campoEditando.delete(chatId);
  saveUser(chatId, { chat_id: chatId, registrado: false });
  estadoRegistro.set(chatId, 'ESPERANDO_CORREO');

  bot.sendMessage(
    chatId,
    "⚡ <b>Bienvenido a KAIROS AI</b>\n\n" +
    "<blockquote>Tu asistente por voz, texto e imagen para gestionar Google Calendar, hábitos y constancia diaria.\nConfigúralo en <b>3 pasos rápidos</b>.</blockquote>\n\n" +
    "📅 <b>Paso 1/3:</b> Escribe tu correo de <b>Google Calendar</b>:",
    { parse_mode: 'HTML' }
  );
}

bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;
  const userData = await getUser(chatId);

  if (userData && userData.registrado) {
    estadoRegistro.delete(chatId);
    campoEditando.delete(chatId);

    const modulos = obtenerModulosUsuario(userData);
    const cantActivos = Object.values(modulos).filter(m => m.activo).length;
    const correoMostrar = userData.calendar_email ? escaparHTML(userData.calendar_email) : "<i>Sin configurar</i>";
    const apiEstado = userData.gemini_api_key ? "Conectada (cifrada)" : "Sin configurar";

    return bot.sendMessage(
      chatId,
      "⚡ <b>KAIROS AI — Cuenta Activa</b>\n\n" +
      `<blockquote>📅 <b>Calendar:</b> ${correoMostrar}\n` +
      `🔑 <b>Gemini API:</b> ${apiEstado}\n` +
      `🧩 <b>Hábitos activos:</b> ${cantActivos}</blockquote>\n\n` +
      "Puedes enviarme un texto, audio o foto directamente, o actualizar solo lo que necesites sin perder tu historial:",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [
              { text: "📅 Cambiar solo correo", callback_data: "EDITAR_SOLO_CORREO" },
              { text: "🔑 Cambiar solo API Key", callback_data: "EDITAR_SOLO_APIKEY" }
            ],
            [
              { text: "🧩 Hábitos", callback_data: "ABRIR_MODULOS" },
              { text: "🎯 Prioridades", callback_data: "ABRIR_PRIORIDADES" }
            ],
            [
              { text: "🔄 Reconfigurar todo (3 pasos)", callback_data: "REINICIAR_CUENTA_CERO" }
            ]
          ]
        }
      }
    );
  }

  iniciarFlujoRegistro(chatId);
});

// --- Botones interactivos ---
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

  if (data === 'EDITAR_SOLO_CORREO') {
    estadoRegistro.delete(chatId);
    campoEditando.set(chatId, { tipo: 'SOLO_CORREO' });
    await bot.answerCallbackQuery(query.id);
    return bot.sendMessage(
      chatId,
      "📅 <b>Actualizar correo de Google Calendar</b>\n\n" +
      "<blockquote>Tu API Key, tus hábitos y tu historial se mantendrán intactos.</blockquote>\n\n" +
      "Escribe tu nuevo correo de Google Calendar (o usa /cancelar):",
      { parse_mode: 'HTML' }
    );
  }

  if (data === 'CONFIRMAR_SOLO_CALENDAR') {
    await bot.answerCallbackQuery(query.id, { text: "Verificando conexión..." });
    const userData = await getUser(chatId);
    const correo = userData && userData.calendar_email;

    if (!correo) {
      return bot.sendMessage(chatId, "⚠️ No encontré un correo guardado. Usa /start.");
    }

    const check = await validarPermisoCalendar(correo);
    if (check.valido) {
      return bot.sendMessage(
        chatId,
        `✅ <b>Google Calendar actualizado y conectado</b>\n\n<blockquote>Cuenta activa: <code>${escaparHTML(correo)}</code></blockquote>`,
        { parse_mode: 'HTML' }
      );
    }

    return bot.sendMessage(
      chatId,
      `⚠️ <b>Correo guardado, pero Google aún no refleja el permiso</b>\n\n` +
      `<blockquote>A veces tarda ~1 minuto en aplicarse. Verifica haber compartido tu calendario con:\n<code>${BOT_SERVICE_EMAIL}</code></blockquote>`,
      { parse_mode: 'HTML' }
    );
  }

  if (data === 'EDITAR_SOLO_APIKEY') {
    estadoRegistro.delete(chatId);
    campoEditando.set(chatId, { tipo: 'SOLO_APIKEY' });
    await bot.answerCallbackQuery(query.id);
    return bot.sendMessage(
      chatId,
      "🔑 <b>Actualizar API Key de Gemini</b>\n\n" +
      "<blockquote>Tu correo de Calendar, hábitos e historial no se modificarán. Borraré tu mensaje al instante por seguridad.</blockquote>\n\n" +
      "Pega tu nueva API Key de Google AI Studio (o usa /cancelar):",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "🎥 Ver tutorial (30s)", url: LINK_TUTORIAL_GEMINI }]
          ]
        }
      }
    );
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

  if (data === 'ABRIR_PRIORIDADES') {
    await bot.answerCallbackQuery(query.id);
    enviarMenuPrioridades(chatId);
    return;
  }

  if (data === 'TOGGLE_FRENO_RAPIDO') {
    await bot.answerCallbackQuery(query.id);
    alternarModoFreno(chatId);
    return;
  }

  if (data === 'ACTIVAR_PAUSA_RAPIDA') {
    await bot.answerCallbackQuery(query.id, { text: "Pausa activada" });
    activarModoPausa(bot, chatId);
    return;
  }

  // Botones de /modulos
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

    if (info.esRango) {
      return bot.sendMessage(
        chatId,
        `✏️ <b>Meta diaria de ${info.nombre}</b>\n\n` +
        `<blockquote>Escribe un rango (ej. <code>1700-1900</code>) o un número base (ej. <code>1800</code> para aplicar ±100 kcal automáticamente):</blockquote>`,
        { parse_mode: 'HTML' }
      );
    }

    return bot.sendMessage(
      chatId,
      `✏️ Escribe la nueva meta diaria para <b>${info.nombre}</b> en <b>${info.unidad}</b> (ej. <code>${info.ejemplo}</code>):`,
      { parse_mode: 'HTML' }
    );
  }

  if (data === 'MOD_RAPIDO') {
    campoEditando.set(chatId, { tipo: 'MODULO_RAPIDO' });
    await bot.answerCallbackQuery(query.id);
    return bot.sendMessage(
      chatId,
      "📋 <b>Configura tus hábitos en 1 mensaje</b>\n\n" +
      "<blockquote>Toca la plantilla para copiarla, deja solo los que quieras activar y edita los números (los demás se apagan, o escribe <code>ninguno</code> para apagar todos):</blockquote>\n\n" +
      "<code>Calorías 1700-1900, Proteína 120, Agua 2.5L, Ejercicio 30, Sueño 7.5, Lectura 20, Bloques 3</code>",
      { parse_mode: 'HTML' }
    );
  }

  if (data === 'MOD_CERRAR') {
    campoEditando.delete(chatId);
    const userData = await getUser(chatId);
    const modulos = obtenerModulosUsuario(userData || {});
    await bot.answerCallbackQuery(query.id, { text: "Guardado" });
    bot.editMessageText(
      `✅ <b>Hábitos guardados</b>\n\n<blockquote>${resumirModulosActivos(modulos)}</blockquote>`,
      {
        chat_id: chatId,
        message_id: query.message.message_id,
        parse_mode: 'HTML'
      }
    ).catch(() => {});
    return;
  }

  // Botones de /prioridades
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
      "<code>No negociables diarios:\n- \n\nProyectos o hábitos (% o frecuencia):\n- Proyecto 1 (40%)\n- Proyecto 2 (30%)\n- Hábito libre (3x semana)\n\nBloques de energía:\n- Mañanas: \n- Tardes: </code>",
      { parse_mode: 'HTML' }
    );
  }

  if (data === 'PRIO_LIBRE') {
    campoEditando.set(chatId, { tipo: 'PRIORIDAD_LIBRE' });
    await bot.answerCallbackQuery(query.id);
    return bot.sendMessage(
      chatId,
      "✍️ <b>Envía tus prioridades en un solo mensaje</b>\n\n" +
      "<blockquote>Puedes incluir no negociables, proyectos con porcentaje o frecuencia semanal y tus bloques de energía.</blockquote>",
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
      "✅ <b>Todo listo para empezar</b>\n\n" +
      "<blockquote>Escríbeme o envíame un audio/imagen para crear, mover o eliminar eventos en tu Calendar.</blockquote>\n\n" +
      "💡 <i>Cuando quieras activar hábitos o metas, usa /modulos o /prioridades.</i>",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "🧩 Ver hábitos opcionales", callback_data: "ABRIR_MODULOS" }],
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
      "<blockquote>• Tomate (Rojo)  • Mandarina (Naranja)\n" +
      "• Plátano (Amarillo)  • Salvia (Menta)\n" +
      "• Albahaca (Verde)  • Pavo real (Celeste)\n" +
      "• Arándano (Azul)  • Lavanda (Lila)\n" +
      "• Uva (Morado)  • Flamenco (Rosa)\n" +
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
    const detalleCambios = [];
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
          "⚠️ <i>Google a veces demora 1 minuto en activar el permiso. Sigamos al último paso y lo probamos al agendar tu primer evento.</i>\n\n";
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
      no_negociables: '🔒 No negociables diarios (ej. Dormir 7.5h, 2.5L agua)',
      proyectos: '📌 Proyectos / hábitos con % o frecuencia (ej. Tesis 40%, Inglés 3x sem)',
      energia: '⚡ Bloques de energía (ej. estudio en mañanas, trámites en tardes)',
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
    if (datos.proyectos) bloques.push(`📌 <b>Proyectos / metas:</b> ${escaparHTML(datos.proyectos)}`);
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

  // Botones del cierre nocturno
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
        `📊 <b>Cierre Registrado</b> <i>(Consistencia: ${pct}% en ${total} días)</i>\n\n` +
        `<blockquote>⏸️ <b>Pausa activada.</b>\nSi quieres registrar en qué áreas avanzaste hoy o qué faltó, envíame un audio o texto y pulsa <b>Procesar</b>.</blockquote>`;

      activarModoPausa(bot, chatId, mensajePausaQuizz);
    }
  }
});

// --- Recepción de mensajes (texto, voz, audio y fotos) ---
bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const texto = msg.text;
  const tieneMultimedia = Boolean(msg.voice || msg.audio || msg.photo);

  if (texto && texto.startsWith('/')) return;
  if (!texto && !tieneMultimedia) return;

  if (texto && campoEditando.has(chatId)) {
    const edicion = campoEditando.get(chatId);
    campoEditando.delete(chatId);

    // Edición individual de correo de Calendar (mantiene API Key y datos)
    if (edicion.tipo === 'SOLO_CORREO') {
      if (!texto.includes('@') || !texto.includes('.')) {
        campoEditando.set(chatId, edicion);
        return bot.sendMessage(chatId, "⚠️ Eso no parece un correo válido. Ingresa tu correo de Google Calendar:");
      }
      await saveUser(chatId, { calendar_email: texto.trim() });

      return bot.sendMessage(
        chatId,
        "📅 <b>Comparte tu nuevo calendario</b>\n\n" +
        "<blockquote>1️⃣ Copia este correo de servicio:\n" +
        `<code>${BOT_SERVICE_EMAIL}</code>\n\n` +
        "2️⃣ En Google Calendar ve a <b>Configuración &gt; Compartido con</b> y dale permiso de <b>Realizar cambios y consultar todos los detalles del evento</b>.\n\n" +
        "3️⃣ Al terminar, pulsa verificar:</blockquote>",
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [{ text: "🎥 Ver tutorial (30s)", url: LINK_TUTORIAL_CALENDAR }],
              [{ text: "✅ Verificar conexión", callback_data: "CONFIRMAR_SOLO_CALENDAR" }]
            ]
          }
        }
      );
    }

    // Edición individual de API Key (mantiene correo y datos)
    if (edicion.tipo === 'SOLO_APIKEY') {
      bot.deleteMessage(chatId, msg.message_id).catch(() => {});
      const msgEspera = await bot.sendMessage(chatId, "⏳ Verificando tu nueva API Key...");
      const validacion = await validarApiKeyGemini(texto.trim());
      bot.deleteMessage(chatId, msgEspera.message_id).catch(() => {});

      if (!validacion.valida) {
        campoEditando.set(chatId, edicion);
        return bot.sendMessage(
          chatId,
          `⚠️ <b>API Key rechazada:</b> ${escaparHTML(validacion.error)}\n\nVerifica que la copiaste completa e inténtalo de nuevo:`,
          { parse_mode: 'HTML' }
        );
      }

      await saveUser(chatId, { gemini_api_key: texto.trim() });
      return bot.sendMessage(
        chatId,
        "✅ <b>API Key actualizada y cifrada</b>\n\n<blockquote>Tu mensaje fue borrado por seguridad. El resto de tu configuración sigue intacta.</blockquote>",
        { parse_mode: 'HTML' }
      );
    }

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
      const info = META_INFO_MODULOS[edicion.modulo];
      const userData = await getUser(chatId);
      const modulos = obtenerModulosUsuario(userData);

      if (info.esRango) {
        const parsed = parsearRangoCalorias(texto);
        if (!parsed.valido) {
          campoEditando.set(chatId, edicion);
          return bot.sendMessage(
            chatId,
            "⚠️ Ingresa un rango válido (ej. <code>1700-1900</code>) o un número base (ej. <code>1800</code>):",
            { parse_mode: 'HTML' }
          );
        }
        modulos.calorias.min = parsed.min;
        modulos.calorias.max = parsed.max;
        modulos.calorias.activo = true;
        await saveUser(chatId, { modulos });

        await bot.sendMessage(
          chatId,
          `✅ Rango de <b>${info.nombre}</b> guardado en <b>${parsed.min}–${parsed.max} ${info.unidad}</b>.`,
          { parse_mode: 'HTML' }
        );
        return enviarMenuModulos(chatId);
      }

      const raw = Number(texto.trim().replace(',', '.'));
      if (isNaN(raw) || raw <= 0 || (info.esDecimal && raw > 24)) {
        campoEditando.set(chatId, edicion);
        return bot.sendMessage(chatId, `⚠️ Ingresa un número válido (ej. ${info.ejemplo}):`);
      }

      const valorFinal = info.esDecimal ? Math.round(raw * 10) / 10 : Math.round(raw);
      modulos[edicion.modulo].meta = valorFinal;
      modulos[edicion.modulo].activo = true;
      await saveUser(chatId, { modulos });

      await bot.sendMessage(
        chatId,
        `✅ Meta de <b>${info.nombre}</b> guardada en <b>${valorFinal} ${info.unidad}</b>.`,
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
          "⚠️ No reconocí ningún hábito. Usa un formato como:\n<code>Calorías 1700-1900, Agua 2.5L, Sueño 7.5</code> (o <code>ninguno</code>):",
          { parse_mode: 'HTML' }
        );
      }

      await saveUser(chatId, { modulos: resultado.modulos });
      return bot.sendMessage(
        chatId,
        `✅ <b>Hábitos guardados</b>\n\n<blockquote>${resumirModulosActivos(resultado.modulos)}</blockquote>`,
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [{ text: "🧩 Editar hábitos", callback_data: "ABRIR_MODULOS" }]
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
      "3️⃣ Al terminar, pulsa el botón de abajo:</blockquote>",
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
      "👇 Pulsa el botón <b>✅ Ya compartí mi Calendar</b> de arriba para continuar al último paso.",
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
      "<blockquote>🔒 Tu API Key fue cifrada y borrada del chat por seguridad.\n\n" +
      "💡 <b>Pruébalo ahora:</b> escribe o envía un audio diciendo:\n" +
      "<i>\"Agenda estudiar mañana de 4pm a 6pm\"</i></blockquote>\n\n" +
      "🧩 <b>Opcional:</b> Configura hábitos en /modulos o metas en /prioridades:",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "🧩 Elegir hábitos (Opcional)", callback_data: "ABRIR_MODULOS" }],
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

// --- Reportes automáticos y comandos de jornada ---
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
      `📅 <b>Agenda pendiente</b>\n` +
      `<blockquote>${agendaHoy}</blockquote>\n\n` +
      `🎙️ <i>Envía un audio, foto o texto para organizar o ajustar tu día.</i>`;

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
      if (modulos.calorias.activo) lineas.push(`🔥 Calorías: <b>${diario.kcal_hoy} kcal</b> <i>(${modulos.calorias.min}–${modulos.calorias.max})</i>`);
      if (modulos.proteina.activo) lineas.push(`🥩 Proteína: <b>${diario.proteina_hoy_g} / ${modulos.proteina.meta} g</b>`);
      if (modulos.agua.activo) lineas.push(`💧 Agua: <b>${(diario.agua_hoy_ml / 1000).toFixed(2)} / ${(modulos.agua.meta / 1000).toFixed(2)} L</b>`);
      if (modulos.ejercicio.activo) lineas.push(`🏋️ Ejercicio: <b>${diario.ejercicio_hoy_min} / ${modulos.ejercicio.meta} min</b>`);
      if (modulos.sueno.activo) lineas.push(`😴 Sueño: <b>${diario.sueno_hoy_h} / ${modulos.sueno.meta} h</b>`);
      if (modulos.lectura.activo) lineas.push(`📖 Lectura: <b>${diario.lectura_hoy_min} / ${modulos.lectura.meta} min</b>`);
      if (modulos.bloques.activo) lineas.push(`📚 Enfoque: <b>${diario.bloques_hoy} / ${modulos.bloques.meta} bloques</b>`);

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

// Tareas programadas (zona horaria Perú)
cron.schedule('30 7 * * *', async () => {
  const usuarios = await getAllUsers();
  for (const u of usuarios) {
    if (u.chat_id) await enviarResumenMatutino(u.chat_id);
  }
}, { timezone: "America/Lima" });

cron.schedule('30 20 * * *', async () => {
  const usuarios = await getAllUsers();
  for (const u of usuarios) {
    if (u.chat_id) await enviarQuizzNocturno(u.chat_id);
  }
}, { timezone: "America/Lima" });

cron.schedule('0 21 * * 0', async () => {
  const usuarios = await getAllUsers();
  for (const u of usuarios) {
    if (u.chat_id) await enviarResumenSemanal(u.chat_id);
  }
}, { timezone: "America/Lima" });

cron.schedule('55 23 * * *', async () => {
  await evaluarYCerrarDiaUsuarios();
}, { timezone: "America/Lima" });

cron.schedule('0 3 * * *', async () => {
  await limpiarUsuariosInactivos();
}, { timezone: "America/Lima" });