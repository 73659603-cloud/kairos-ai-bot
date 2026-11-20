const { procesarConIA } = require("./gemini");
const { actualizarMemoria, registrarProgresoDetallado, saveUser } = require("./firebase");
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

async function enviarMensajeSeguro(bot, chatId, texto, opcionesExtras = {}) {
  if (!texto || !texto.trim()) return;
  const opciones = { parse_mode: 'Markdown', ...opcionesExtras };
  try {
    await bot.sendMessage(chatId, texto.trim(), opciones);
  } catch (err) {
    delete opciones.parse_mode;
    await bot.sendMessage(chatId, texto.replace(/\*/g, '').trim(), opciones);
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
    return bot.sendMessage(chatId, "No hay mensajes pendientes en cola.");
  }

  const textosParaMemoria = itemsJuntos
    .map(i => (typeof i === "string" ? i : i.contenido || i.caption || "[Audio/Imagen]"))
    .join("\n");

  // Indicador nativo "escribiendo..." en lugar de enviar/borrar mensaje extra
  bot.sendChatAction(chatId, 'typing').catch(() => {});
  const intervaloTyping = setInterval(() => {
    bot.sendChatAction(chatId, 'typing').catch(() => {});
  }, 4000);

  let respuesta;
  try {
    const apiKey = userData.gemini_api_key;
    respuesta = await procesarConIA(apiKey, itemsJuntos, userData);
  } finally {
    clearInterval(intervaloTyping);
  }

  if (respuesta.startsWith("⚠️ *Diagnóstico del sistema IA:*")) {
    bufferMensajes.set(chatId, itemsJuntos);
    return bot.sendMessage(
      chatId,
      "⏳ <b>Límite gratuito de Gemini alcanzado temporalmente</b>\n─────────────────\n\n" +
      "Tu mensaje quedó guardado en memoria.\n\n" +
      "💡 Espera <b>30 a 60 segundos</b> y presiona el botón de abajo:",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "🔄 Reintentar ahora", callback_data: "REINTENTAR_ANALISIS_IA" }]
          ]
        }
      }
    );
  }

  // 1. Extraer nota de [MEMORIA: ...]
  let nuevoResumen = null;
  const matchMemoria = respuesta.match(/\[MEMORIA:([\s\S]*?)\]/i);
  if (matchMemoria) {
    nuevoResumen = matchMemoria[1].trim();
    respuesta = respuesta.replace(matchMemoria[0], "").trim();
  }

  // 2. Extraer métricas [PROGRESO_JSON:{...}]
  const matchProgreso = respuesta.match(/\[PROGRESO_JSON:(\{[\s\S]*?\})\]/i);
  if (matchProgreso) {
    try {
      const datosProg = JSON.parse(matchProgreso[1]);
      await registrarProgresoDetallado(chatId, datosProg);
    } catch (e) {
      console.error("Error parseando PROGRESO_JSON:", e.message);
    }
    respuesta = respuesta.replace(matchProgreso[0], "").trim();
  }

  // 3. Extraer JSON de Calendar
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

  let opcionesPropuesta = {};
  if (listaEventos.length > 0 && accionCal === 'PROPONER') {
    eventosPendientes.set(chatId, listaEventos);
    // Respaldo en Firebase para que los botones no mueran si Railway reinicia
    saveUser(chatId, { eventos_pendientes: listaEventos }).catch(() => {});

    const textoBotonConfirmar = listaEventos.length > 1 
      ? `✅ Confirmar (${listaEventos.length} bloques)`
      : `✅ Confirmar en Calendar`;

    opcionesPropuesta.reply_markup = {
      inline_keyboard: [
        [{ text: textoBotonConfirmar, callback_data: "CONFIRMAR_EVENTO_IA" }],
        [{ text: "✏️ Ajustar horarios", callback_data: "AJUSTAR_EVENTO_IA" }],
        [{ text: "❌ Cancelar", callback_data: "CANCELAR_EVENTO_IA" }]
      ]
    };
  }

  // 4. División en 2 Bloques
  if (respuestaLimpia.includes("[SEPARADOR_BLOQUE]")) {
    const partes = respuestaLimpia.split("[SEPARADOR_BLOQUE]");
    const bloque1 = partes[0].trim();
    const bloque2 = partes.slice(1).join("\n\n").trim();

    if (bloque1) {
      await enviarMensajeSeguro(bot, chatId, bloque1);
    }
    if (bloque2) {
      await enviarMensajeSeguro(bot, chatId, bloque2, opcionesPropuesta);
    }
  } else {
    await enviarMensajeSeguro(bot, chatId, respuestaLimpia, opcionesPropuesta);
  }

  if (listaEventos.length > 0 && accionCal === 'GUARDAR') {
    const eventosAGuardar = eventosPendientes.get(chatId) || userData.eventos_pendientes || listaEventos;
    const resultado = await agendarEvento(userData.calendar_email, eventosAGuardar);

    if (resultado.exito) {
      const cant = resultado.cantidad || eventosAGuardar.length;
      await bot.sendMessage(chatId, `✅ <b>Calendar actualizado (${cant} bloque(s)).</b>`, { parse_mode: 'HTML' });
      eventosPendientes.delete(chatId);
      saveUser(chatId, { eventos_pendientes: null }).catch(() => {});
    } else {
      await bot.sendMessage(chatId, `⚠️ <b>Error en Calendar:</b> ${resultado.error}`, { parse_mode: 'HTML' });
    }
  }

  await actualizarMemoria(
    chatId,
    textosParaMemoria,
    respuestaLimpia.replace(/\[SEPARADOR_BLOQUE\]/g, "\n\n"),
    nuevoResumen
  );
}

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
    "⏸️ <b>Pausa activada. Te escucho.</b>\n─────────────────\n\n" +
    "Envía tus audios, imágenes o textos.\nAl terminar, toca <b>Procesar</b>."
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

  if (modoPausa.get(chatId) && !esInstantaneo) {
    const total = bufferMensajes.get(chatId).length;
    return bot.sendMessage(
      chatId,
      `📥 <i>En cola: ${total}</i>`,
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

  if (temporizadores.has(chatId)) {
    clearTimeout(temporizadores.get(chatId));
  }

  // Reducido de 10s a 3s para respuesta rápida (para ráfagas largas está /pausa)
  const tiempoEspera = esInstantaneo ? 100 : 3000;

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