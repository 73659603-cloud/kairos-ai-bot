const { procesarConIA } = require("./gemini");
const { actualizarMemoria } = require("./firebase");
const { agendarEvento } = require("./calendar");

const bufferMensajes = new Map();
const temporizadores = new Map();
const eventosPendientes = new Map();
const modoPausa = new Map();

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

async function extraerContenidoMensaje(bot, msg) {
  const itemsExtraidos = [];
  let resumenTexto = "";

  // A. Extraer contenido si el usuario está CITANDO un mensaje o imagen anterior
  if (msg.reply_to_message) {
    const cita = msg.reply_to_message;
    const textoCita = cita.text || cita.caption || "";

    if (textoCita) {
      itemsExtraidos.push({
        tipo: "texto",
        contenido: `[MENSAJE CITADO POR EL USUARIO]: "${textoCita}"`
      });
    }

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

  // B. Extraer el contenido del mensaje ACTUAL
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

// Extractor blindado para que nunca quede un "}]" suelto ni se corte en listas largas
function extraerBloqueCalendarJSON(textoRespuesta) {
  const marcador = "[CALENDAR_JSON:";
  const idxInicio = textoRespuesta.indexOf(marcador);
  if (idxInicio === -1) {
    return { textoLimpio: textoRespuesta, datosCal: null };
  }

  const desdeMarcador = textoRespuesta.slice(idxInicio + marcador.length);
  const idxUltimoCierre = desdeMarcador.lastIndexOf("]");

  if (idxUltimoCierre === -1) {
    return { textoLimpio: textoRespuesta.slice(0, idxInicio).trim(), datosCal: null };
  }

  const jsonCrudo = desdeMarcador.slice(0, idxUltimoCierre).trim();
  const textoLimpio = (
    textoRespuesta.slice(0, idxInicio) + 
    desdeMarcador.slice(idxUltimoCierre + 1)
  ).replace(/\}\]\s*$/g, "").trim();

  try {
    const datosCal = JSON.parse(jsonCrudo);
    return { textoLimpio, datosCal };
  } catch (e) {
    console.error("Error parseando JSON de Calendar:", e.message);
    return { textoLimpio, datosCal: null };
  }
}

async function ejecutarAnalisisBuffer(bot, chatId, userData) {
  if (temporizadores.has(chatId)) {
    clearTimeout(temporizadores.get(chatId));
    temporizadores.delete(chatId);
  }
  modoPausa.delete(chatId);

  const itemsJuntos = bufferMensajes.get(chatId) || [];
  bufferMensajes.delete(chatId);

  if (itemsJuntos.length === 0) {
    return bot.sendMessage(chatId, "No hay mensajes pendientes por procesar.");
  }

  const textosParaMemoria = itemsJuntos
    .map(i => (typeof i === "string" ? i : i.contenido || i.caption || "[Audio/Imagen]"))
    .join("\n");

  const msgAnalizando = await bot.sendMessage(chatId, "⏳ <i>Analizando...</i>", { parse_mode: 'HTML' });

  const apiKey = userData.gemini_api_key; 
  let respuesta = await procesarConIA(apiKey, itemsJuntos, userData);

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

  // 2. Extraer JSON de Calendar sin dejar caracteres sueltos
  const { textoLimpio, datosCal } = extraerBloqueCalendarJSON(respuesta);
  const respuestaLimpia = textoLimpio.replace(/\*\*/g, '*');
  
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
      ? `✅ Confirmar cambios (${listaEventos.length} bloques)`
      : `✅ Confirmar en Google Calendar`;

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
    const resultado = await agendarEvento(userData.calendar_email, eventosAGuardar);

    if (resultado.exito) {
      const cant = resultado.cantidad || eventosAGuardar.length;
      await bot.sendMessage(chatId, `✅ <b>Google Calendar actualizado (${cant} bloque(s) procesado(s)).</b>`, { parse_mode: 'HTML' });
      eventosPendientes.delete(chatId);
    } else {
      await bot.sendMessage(chatId, `⚠️ <b>No se pudo actualizar Google Calendar.</b>\nDetalle: ${resultado.error}`, { parse_mode: 'HTML' });
    }
  }

  await actualizarMemoria(chatId, textosParaMemoria, respuestaLimpia, nuevoResumen);
}

// Activar Modo Pausa con tono serio y ejecutivo
function activarModoPausa(bot, chatId, mensajePersonalizado = null) {
  if (temporizadores.has(chatId)) {
    clearTimeout(temporizadores.get(chatId));
    temporizadores.delete(chatId);
  }
  modoPausa.set(chatId, true);
  if (!bufferMensajes.has(chatId)) {
    bufferMensajes.set(chatId, []);
  }

  const textoMostrar = mensajePersonalizado || (
    "⏸️ <b>Pausa activada. Te escucho.</b>\n\n" +
    "Envía tus audios, imágenes o textos (puedes contarme tu día para recomendarte cómo dividirlo o indicarme eventos). Cuando termines, presiona <b>Procesar</b> o usa /procesar."
  );

  bot.sendMessage(chatId, textoMostrar, {
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [{ text: "🚀 Procesar", callback_data: "PROCESAR_COLA_MANUAL" }]
      ]
    }
  });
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

  // Si está en Modo Pausa, acumula en silencio con aviso sobrio
  if (modoPausa.get(chatId) && !esInstantaneo) {
    const total = bufferMensajes.get(chatId).length;
    return bot.sendMessage(
      chatId,
      `📥 <i>Recibido (${total} en cola).</i>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "🚀 Procesar", callback_data: "PROCESAR_COLA_MANUAL" }]
          ]
        }
      }
    );
  }

  // Modo Fluido: espera 10 segundos en silencio absoluto antes de analizar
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