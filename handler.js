const { procesarConIA } = require("./gemini");
const { actualizarMemoria } = require("./firebase");
const { agendarEvento } = require("./calendar");

const bufferMensajes = new Map();
const temporizadores = new Map();
const mensajesEspera = new Map();
const eventosPendientes = new Map(); // Guarda 1 o varios eventos listos para confirmar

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

async function manejarMensaje(bot, msg, userData, esInstantaneo = false) {
  const chatId = msg.chat.id;

  if (!bufferMensajes.has(chatId)) {
    bufferMensajes.set(chatId, []);
  }

  let descripcionParaHistorial = "";

  if (msg.voice || msg.audio) {
    const media = msg.voice || msg.audio;
    const mime = media.mime_type || "audio/ogg";
    const itemAudio = await descargarMultimediaTelegram(bot, media.file_id, mime, msg.caption || "");
    if (itemAudio) {
      bufferMensajes.get(chatId).push(itemAudio);
      descripcionParaHistorial = "[Nota de voz enviada por el estudiante]";
    }
  } else if (msg.photo && msg.photo.length > 0) {
    const fotoMayorCalidad = msg.photo[msg.photo.length - 1];
    const itemFoto = await descargarMultimediaTelegram(bot, fotoMayorCalidad.file_id, "image/jpeg", msg.caption || "");
    if (itemFoto) {
      bufferMensajes.get(chatId).push(itemFoto);
      descripcionParaHistorial = `[Imagen enviada] ${msg.caption || ""}`;
    }
  } else if (msg.text) {
    bufferMensajes.get(chatId).push({ tipo: "texto", contenido: msg.text });
    descripcionParaHistorial = msg.text;
  }

  if (temporizadores.has(chatId)) {
    clearTimeout(temporizadores.get(chatId));
  }

  // Si viene de botón espera 0.1s; si es voz/texto normal espera 10s para agrupar y cuidar la capa gratuita
  const tiempoEspera = esInstantaneo ? 100 : 10000;

  if (!mensajesEspera.has(chatId)) {
    const aviso = esInstantaneo 
      ? "⏳ <i>Analizando con KAIROS AI...</i>" 
      : "⏳ <i>Escuchando... (esperando 10s por si agregas algo más)</i>";
    const sent = await bot.sendMessage(chatId, aviso, { parse_mode: 'HTML' });
    mensajesEspera.set(chatId, sent.message_id);
  }

  const nuevoTimer = setTimeout(async () => {
    const itemsJuntos = bufferMensajes.get(chatId) || [];
    const textosParaMemoria = itemsJuntos
      .map(i => (typeof i === "string" ? i : i.contenido || i.caption || "[Audio/Imagen]"))
      .join("\n");
    
    bufferMensajes.delete(chatId);
    temporizadores.delete(chatId);
    mensajesEspera.delete(chatId);

    const apiKey = userData.gemini_api_key; 
    let respuesta = await procesarConIA(apiKey, itemsJuntos, userData);

    // 1. Extraer nota de [MEMORIA: ...] si existe
    let nuevoResumen = null;
    const matchMemoria = respuesta.match(/\[MEMORIA:(.*?)\]/i);
    if (matchMemoria) {
      nuevoResumen = matchMemoria[1].trim();
      respuesta = respuesta.replace(matchMemoria[0], "").trim();
    }

    // 2. Extraer datos de Google Calendar [CALENDAR_JSON:...] (Soporta 1 o varios eventos)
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
        await bot.sendMessage(chatId, `⚠️ <b>No pude escribir en tu Google Calendar.</b>\nDetalle: ${ultimoError}`, { parse_mode: 'HTML' });
      }
    }

    await actualizarMemoria(chatId, textosParaMemoria || descripcionParaHistorial, respuestaLimpia, nuevoResumen);

  }, tiempoEspera);

  temporizadores.set(chatId, nuevoTimer);
}

module.exports = { manejarMensaje, eventosPendientes };