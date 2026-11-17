const { procesarConIA } = require("./gemini");
const { actualizarMemoria } = require("./firebase");
const { agendarEvento } = require("./calendar");

const bufferMensajes = new Map();
const temporizadores = new Map();
const eventosPendientes = new Map();
const modoPausa = new Map(); // Guarda si el usuario activó el Modo 2 (/pausa)

// Descarga nota de voz o foto de Telegram a memoria Base64 sin librerías extra
async function descargarMultimediaTelegram(bot, fileId, mimeType, caption = "") {
  try {
    const fileUrl = await bot.getFileLink(fileId);
    const response = await fetch(fileUrl);
    const arrayBuffer = await response.arrayBuffer();
    const base64Data = Buffer.from(arrayBuffer).toString("base64");
    return {
      inlineData: {
        data: base64Data,
        mimeType: mimeType
      },
      caption: caption
    };
  } catch (err) {
    console.error("Error descargando archivo de Telegram:", err);
    return null;
  }
}

// Extrae texto, foto o audio tanto del mensaje actual como de un mensaje CITADO (reply_to_message)
async function extraerContenidoMensaje(bot, msg) {
  const itemsExtraidos = [];
  let resumenTexto = "";

  // A. ¿El usuario está CITANDO (respondiendo a) un mensaje o foto anterior?
  if (msg.reply_to_message) {
    const cita = msg.reply_to_message;
    const textoCita = cita.text || cita.caption || "";

    if (textoCita) {
      itemsExtraidos.push({
        tipo: "texto",
        contenido: `[MENSAJE CITADO POR EL USUARIO]: "${textoCita}"`
      });
    }

    // Si el mensaje citado tenía una FOTO, la descargamos de nuevo para que la IA la vea
    if (cita.photo && cita.photo.length > 0) {
      const fotoCita = cita.photo[cita.photo.length - 1];
      const itemFotoCita = await descargarMultimediaTelegram(
        bot,
        fotoCita.file_id,
        "image/jpeg",
        `[Imagen citada por el usuario] ${textoCita}`
      );
      if (itemFotoCita) itemsExtraidos.push(itemFotoCita);
    }

    // Si el mensaje citado tenía un AUDIO / NOTA DE VOZ, también lo recuperamos
    if (cita.voice || cita.audio) {
      const mediaCita = cita.voice || cita.audio;
      const mimeCita = mediaCita.mime_type || "audio/ogg";
      const itemAudioCita = await descargarMultimediaTelegram(
        bot,
        mediaCita.file_id,
        mimeCita,
        "[Audio citado por el usuario]"
      );
      if (itemAudioCita) itemsExtraidos.push(itemAudioCita);
    }
  }

  // B. Extraemos el contenido del mensaje ACTUAL
  if (msg.voice || msg.audio) {
    const media = msg.voice || msg.audio;
    const mime = media.mime_type || "audio/ogg";
    const itemAudio = await descargarMultimediaTelegram(bot, media.file_id, mime, msg.caption || "");
    if (itemAudio) {
      itemsExtraidos.push(itemAudio);
      resumenTexto = "[Nota de voz enviada]";
    }
  } else if (msg.photo && msg.photo.length > 0) {
    const fotoMayorCalidad = msg.photo[msg.photo.length - 1];
    const itemFoto = await descargarMultimediaTelegram(bot, fotoMayorCalidad.file_id, "image/jpeg", msg.caption || "");
    if (itemFoto) {
      itemsExtraidos.push(itemFoto);
      resumenTexto = `[Imagen enviada] ${msg.caption || ""}`;
    }
  } else if (msg.text) {
    itemsExtraidos.push({ tipo: "texto", contenido: msg.text });
    resumenTexto = msg.text;
  }

  return { itemsExtraidos, resumenTexto };
}

// Función central que envía todo el buffer acumulado a Gemini
async function ejecutarAnalisisBuffer(bot, chatId, userData) {
  if (temporizadores.has(chatId)) {
    clearTimeout(temporizadores.get(chatId));
    temporizadores.delete(chatId);
  }
  modoPausa.delete(chatId);

  const itemsJuntos = bufferMensajes.get(chatId) || [];
  bufferMensajes.delete(chatId);

  if (itemsJuntos.length === 0) {
    return bot.sendMessage(chatId, "⚠️ No hay mensajes ni archivos pendientes por analizar.");
  }

  const textosParaMemoria = itemsJuntos
    .map(i => (typeof i === "string" ? i : i.contenido || i.caption || "[Audio/Imagen]"))
    .join("\n");

  // Recién cuando ya va a llamar a la IA, muestra "⏳ Analizando..."
  const msgAnalizando = await bot.sendMessage(chatId, "⏳ <i>Analizando...</i>", { parse_mode: 'HTML' });

  const apiKey = userData.gemini_api_key; 
  let respuesta = await procesarConIA(apiKey, itemsJuntos, userData);

  // Borramos el mensaje temporal de "⏳ Analizando..." para mantener el chat limpio
  try {
    await bot.deleteMessage(chatId, msgAnalizando.message_id);
  } catch (e) {}

  // 1. Extraer nota de [MEMORIA: ...] si existe
  let nuevoResumen = null;
  const matchMemoria = respuesta.match(/\[MEMORIA:(.*?)\]/i);
  if (matchMemoria) {
    nuevoResumen = matchMemoria[1].trim();
    respuesta = respuesta.replace(matchMemoria[0], "").trim();
  }

  // 2. Extraer datos de Google Calendar [CALENDAR_JSON:...] (Soporta 1 o múltiples eventos)
  let datosCal = null;
  const matchCal = respuesta.match(/\[CALENDAR_JSON:(\{.*?\}|\[.*?\])\]/s);
  if (matchCal) {
    try {
      datosCal = JSON.parse(matchCal[1]);
    } catch (e) {
      console.error("Error parseando JSON de Calendar:", e);
    }
    respuesta = respuesta.replace(matchCal[0], "").trim();
  }

  const respuestaLimpia = respuesta.replace(/\*\*/g, '*');
  
  let listaEventos = [];
  let accionCal = null;

  if (datosCal) {
    if (Array.isArray(datosCal)) {
      listaEventos = datosCal;
      accionCal = datosCal[0]?.accion || 'PROPONER';
    } else if (datosCal.eventos && Array.isArray(datosCal.eventos)) {
      listaEventos = datosCal.eventos;
      accionCal = datosCal.accion || 'PROPONER';
    } else {
      listaEventos = [datosCal];
      accionCal = datosCal.accion || 'PROPONER';
    }
  }

  let opcionesEnvio = { parse_mode: 'Markdown' };
  if (listaEventos.length > 0 && accionCal === 'PROPONER') {
    eventosPendientes.set(chatId, listaEventos);
    const textoBoton = listaEventos.length > 1 
      ? `✅ Sí, agendar los ${listaEventos.length} eventos en Google Calendar`
      : `✅ Sí, agendar ahora en Google Calendar`;

    opcionesEnvio.reply_markup = {
      inline_keyboard: [
        [{ text: textoBoton, callback_data: "CONFIRMAR_EVENTO_IA" }],
        [{ text: "❌ Cancelar", callback_data: "CANCELAR_EVENTO_IA" }]
      ]
    };
  }

  try {
    await bot.sendMessage(chatId, respuestaLimpia, opcionesEnvio);
  } catch (err) {
    delete opcionesEnvio.parse_mode;
    await bot.sendMessage(chatId, respuestaLimpia.replace(/\*/g, ''), opcionesEnvio);
  }

  // Si el usuario confirmó por voz o texto ("Sí") y la IA mandó accion: GUARDAR
  if (listaEventos.length > 0 && accionCal === 'GUARDAR') {
    const eventosAGuardar = eventosPendientes.get(chatId) || listaEventos;
    let exitos = 0;
    let ultimoError = "";

    for (const ev of eventosAGuardar) {
      const resultado = await agendarEvento(userData.calendar_email, ev);
      if (resultado.exito) exitos++;
      else ultimoError = resultado.error;
    }

    if (exitos > 0) {
      await bot.sendMessage(chatId, `🎉 <b>¡${exitos} evento(s) pintado(s) en tu Google Calendar!</b>\nYa aparecen en tu agenda.`, { parse_mode: 'HTML' });
      eventosPendientes.delete(chatId);
    } else {
      await bot.sendMessage(chatId, `⚠️ <b>No pude escribir en tu Google Calendar.</b>\nDetalle exacto: ${ultimoError}`, { parse_mode: 'HTML' });
    }
  }

  await actualizarMemoria(chatId, textosParaMemoria, respuestaLimpia, nuevoResumen);
}

// Activar Modo 2 (/pausa): acumula todo sin límite de tiempo hasta que el usuario ordene procesar
function activarModoPausa(bot, chatId) {
  if (temporizadores.has(chatId)) {
    clearTimeout(temporizadores.get(chatId));
    temporizadores.delete(chatId);
  }
  modoPausa.set(chatId, true);
  if (!bufferMensajes.has(chatId)) {
    bufferMensajes.set(chatId, []);
  }

  bot.sendMessage(
    chatId,
    "⏸️ <b>Modo Acumulación Activado (Ahorro de Tokens)</b>\n\n" +
    "Envíame con calma todas las fotos, audios o textos que necesites (sin límite de 10 segundos).\n" +
    "Cuando termines de explicarme todo, toca el botón de abajo o escribe /procesar:",
    {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: "🚀 PROCESAR TODO AHORA", callback_data: "PROCESAR_COLA_MANUAL" }]
        ]
      }
    }
  );
}

async function manejarMensaje(bot, msg, userData, esInstantaneo = false) {
  const chatId = msg.chat.id;

  if (!bufferMensajes.has(chatId)) {
    bufferMensajes.set(chatId, []);
  }

  const { itemsExtraidos } = await extraerContenidoMensaje(bot, msg);
  if (itemsExtraidos.length > 0) {
    bufferMensajes.get(chatId).push(...itemsExtraidos);
  }

  // Si está en MODO 2 (/pausa), NO lanzamos el reloj de 10s, solo acumulamos y mostramos el botón
  if (modoPausa.get(chatId) && !esInstantaneo) {
    const total = bufferMensajes.get(chatId).length;
    return bot.sendMessage(
      chatId,
      `📥 <i>Guardado en cola (${total} elemento(s)). Sigue enviando o presiona abajo para analizar todo junto:</i>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "🚀 PROCESAR TODO AHORA", callback_data: "PROCESAR_COLA_MANUAL" }]
          ]
        }
      }
    );
  }

  // MODO 1: Espera silenciosa de 10 segundos (0.1s si viene de botón)
  if (temporizadores.has(chatId)) {
    clearTimeout(temporizadores.get(chatId));
  }

  const tiempoEspera = esInstantaneo ? 100 : 10000;

  const nuevoTimer = setTimeout(async () => {
    await ejecutarAnalisisBuffer(bot, chatId, userData);
  }, tiempoEspera);

  temporizadores.set(chatId, nuevoTimer);
}

module.exports = { 
  manejarMensaje, 
  eventosPendientes, 
  activarModoPausa, 
  ejecutarAnalisisBuffer 
};