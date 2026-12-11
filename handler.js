const { procesarConIA } = require("./gemini");
const { actualizarMemoria, registrarProgresoDetallado, saveUser } = require("./firebase");
const { agendarEvento } = require("./calendar");

const bufferMensajes = new Map();
const temporizadores = new Map();
const eventosPendientes = new Map();
const modoPausa = new Map();
const procesandoIA = new Map();
const solicitudesCanceladas = new Map();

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

// Extrae bloques JSON anidados de etiquetas como [CALENDAR_JSON:{...}] o [PROGRESO_JSON:{...}]
function extraerEtiquetaJSON(texto, marcador) {
  const idxInicio = texto.indexOf(marcador);
  if (idxInicio === -1) {
    return { textoLimpio: texto, datos: null };
  }

  let i = idxInicio + marcador.length;
  while (i < texto.length && /\s/.test(texto[i])) i++;

  const charInicio = texto[i];
  if (charInicio !== '{' && charInicio !== '[') {
    return { textoLimpio: texto, datos: null };
  }

  let profundidad = 0;
  let enComillas = false;
  let escapado = false;
  let idxFinJSON = -1;

  for (let j = i; j < texto.length; j++) {
    const ch = texto[j];
    if (enComillas) {
      if (escapado) {
        escapado = false;
      } else if (ch === '\\') {
        escapado = true;
      } else if (ch === '"') {
        enComillas = false;
      }
      continue;
    }

    if (ch === '"') {
      enComillas = true;
    } else if (ch === '{' || ch === '[') {
      profundidad++;
    } else if (ch === '}' || ch === ']') {
      profundidad--;
      if (profundidad === 0) {
        idxFinJSON = j;
        break;
      }
    }
  }

  if (idxFinJSON === -1) {
    return { textoLimpio: texto.slice(0, idxInicio).trim(), datos: null };
  }

  const jsonCrudo = texto.slice(i, idxFinJSON + 1).trim();

  let idxFinEtiqueta = idxFinJSON + 1;
  while (idxFinEtiqueta < texto.length && /\s/.test(texto[idxFinEtiqueta])) idxFinEtiqueta++;
  if (texto[idxFinEtiqueta] === ']') idxFinEtiqueta++;

  const textoLimpio = (texto.slice(0, idxInicio) + texto.slice(idxFinEtiqueta)).trim();

  try {
    const datos = JSON.parse(jsonCrudo);
    return { textoLimpio, datos };
  } catch (e) {
    console.error(`Error parseando ${marcador}:`, e.message);
    return { textoLimpio, datos: null };
  }
}

async function enviarMensajeSeguro(bot, chatId, texto, opcionesExtras = {}) {
  if (!texto || !texto.trim()) return;
  const opciones = { parse_mode: 'Markdown', ...opcionesExtras };
  try {
    await bot.sendMessage(chatId, texto.trim(), opciones);
  } catch (_) {
    delete opciones.parse_mode;
    await bot.sendMessage(chatId, texto.replace(/\*/g, '').trim(), opciones);
  }
}

async function ejecutarAnalisisBuffer(bot, chatId, userData, esManual = false) {
  if (procesandoIA.get(chatId)) {
    if (esManual) {
      return bot.sendMessage(
        chatId,
        "⏳ <i>Sigo procesando tu mensaje anterior. Si quieres detenerlo, usa /cancelar.</i>",
        { parse_mode: 'HTML' }
      );
    }
    if (!modoPausa.get(chatId) && (bufferMensajes.get(chatId) || []).length > 0) {
      if (temporizadores.has(chatId)) clearTimeout(temporizadores.get(chatId));
      const reintentoTimer = setTimeout(async () => {
        await ejecutarAnalisisBuffer(bot, chatId, userData, false);
      }, 1500);
      temporizadores.set(chatId, reintentoTimer);
    }
    return;
  }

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

  const tokenEjecucion = Date.now();
  procesandoIA.set(chatId, tokenEjecucion);
  solicitudesCanceladas.delete(chatId);

  try {
    const textosParaMemoria = itemsJuntos
      .map(i => (typeof i === "string" ? i : i.contenido || i.caption || "[Audio/Imagen]"))
      .join("\n");

    bot.sendChatAction(chatId, 'typing').catch(() => {});
    const intervaloTyping = setInterval(() => {
      bot.sendChatAction(chatId, 'typing').catch(() => {});
    }, 4000);

    let respuesta;
    try {
      respuesta = await procesarConIA(userData.gemini_api_key, itemsJuntos, userData);
    } finally {
      clearInterval(intervaloTyping);
    }

    if (solicitudesCanceladas.get(chatId) === tokenEjecucion) {
      solicitudesCanceladas.delete(chatId);
      return;
    }

    if (respuesta.startsWith("⚠️ *Diagnóstico del sistema IA:*")) {
      const nuevosEnCola = bufferMensajes.get(chatId) || [];
      bufferMensajes.set(chatId, [...itemsJuntos, ...nuevosEnCola]);
      return bot.sendMessage(
        chatId,
        "⏳ <b>Límite temporal de Gemini alcanzado</b>\n\n" +
        "<blockquote>Tu mensaje quedó guardado en cola.\nEspera <b>30 a 60 segundos</b> y pulsa reintentar.</blockquote>",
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

    let nuevoResumen = null;
    const matchMemoria = respuesta.match(/\[MEMORIA:([\s\S]*?)\]/i);
    if (matchMemoria) {
      nuevoResumen = matchMemoria[1].trim();
      respuesta = respuesta.replace(matchMemoria[0], "").trim();
    }

    let nuevasPrioridades = null;
    const matchPrioridades = respuesta.match(/\[ACTUALIZAR_PRIORIDADES:([\s\S]*?)\]/i);
    if (matchPrioridades) {
      nuevasPrioridades = matchPrioridades[1].trim();
      respuesta = respuesta.replace(matchPrioridades[0], "").trim();
    }

    const extraccionProg = extraerEtiquetaJSON(respuesta, "[PROGRESO_JSON:");
    respuesta = extraccionProg.textoLimpio;
    const datosProgGuardar = extraccionProg.datos;

    const extraccionCal = extraerEtiquetaJSON(respuesta, "[CALENDAR_JSON:");
    const datosCal = extraccionCal.datos;
    const respuestaLimpia = extraccionCal.textoLimpio.replace(/\*\*/g, '*');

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

    if (respuestaLimpia.includes("[SEPARADOR_BLOQUE]")) {
      const partes = respuestaLimpia.split("[SEPARADOR_BLOQUE]");
      const bloque1 = partes[0].trim();
      const bloque2 = partes.slice(1).join("\n\n").trim();

      if (bloque1) await enviarMensajeSeguro(bot, chatId, bloque1);
      if (bloque2) await enviarMensajeSeguro(bot, chatId, bloque2, opcionesPropuesta);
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

    const tareasFirebase = [
      actualizarMemoria(
        chatId,
        textosParaMemoria,
        respuestaLimpia.replace(/\[SEPARADOR_BLOQUE\]/g, "\n\n"),
        nuevoResumen
      )
    ];

    if (datosProgGuardar) {
      tareasFirebase.push(registrarProgresoDetallado(chatId, datosProgGuardar));
    }

    if (nuevasPrioridades !== null) {
      tareasFirebase.push(saveUser(chatId, { prioridades_texto: nuevasPrioridades }));
    }

    await Promise.all(tareasFirebase);
  } catch (err) {
    console.error("Error en ejecutarAnalisisBuffer:", err);
    await bot.sendMessage(
      chatId,
      "⚠️ Ocurrió un error procesando tu mensaje. Intenta nuevamente o usa /cancelar."
    ).catch(() => {});
  } finally {
    if (procesandoIA.get(chatId) === tokenEjecucion) {
      procesandoIA.delete(chatId);
    }
  }
}

function cancelarOperacionActual(chatId) {
  const tokenActivo = procesandoIA.get(chatId);
  if (tokenActivo) {
    solicitudesCanceladas.set(chatId, tokenActivo);
    procesandoIA.delete(chatId);
  }
  if (temporizadores.has(chatId)) {
    clearTimeout(temporizadores.get(chatId));
    temporizadores.delete(chatId);
  }
  bufferMensajes.delete(chatId);
  modoPausa.delete(chatId);
  eventosPendientes.delete(chatId);
  saveUser(chatId, { eventos_pendientes: null }).catch(() => {});
}

function activarModoPausa(bot, chatId, mensajePersonalizado = null) {
  if (temporizadores.has(chatId)) {
    clearTimeout(temporizadores.get(chatId));
    temporizadores.delete(chatId);
  }

  const yaEnPausa = Boolean(modoPausa.get(chatId));
  modoPausa.set(chatId, true);

  if (!bufferMensajes.has(chatId)) {
    bufferMensajes.set(chatId, []);
  }

  const cantidadActual = bufferMensajes.get(chatId).length;
  const lineaCola = cantidadActual > 0
    ? `\n\n📥 <b>En cola:</b> ${cantidadActual} mensaje(s).`
    : "";

  let textoMostrar = mensajePersonalizado;
  if (!textoMostrar) {
    if (yaEnPausa) {
      textoMostrar =
        "⏸️ <b>Pausa ya activa</b>\n\n" +
        `<blockquote>📥 Mensajes en cola: <b>${cantidadActual}</b>\nSigue enviando audios, fotos o textos y al terminar pulsa <b>Procesar</b>.</blockquote>`;
    } else {
      textoMostrar =
        "⏸️ <b>Pausa activada</b>\n\n" +
        "<blockquote>Envía tus audios, imágenes o textos seguidos.\nAl terminar, pulsa <b>Procesar</b>.</blockquote>" +
        lineaCola;
    }
  }

  bot.sendMessage(chatId, textoMostrar, {
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [{ text: "🚀 Procesar", callback_data: "PROCESAR_COLA_MANUAL" }],
        [{ text: "❌ Salir de pausa", callback_data: "SALIR_MODO_PAUSA" }]
      ]
    }
  });
}

function desactivarModoPausa(bot, chatId) {
  const estabaEnPausa = Boolean(modoPausa.get(chatId));
  modoPausa.delete(chatId);

  if (temporizadores.has(chatId)) {
    clearTimeout(temporizadores.get(chatId));
    temporizadores.delete(chatId);
  }

  const pendientes = (bufferMensajes.get(chatId) || []).length;
  bufferMensajes.delete(chatId);

  if (!estabaEnPausa && pendientes === 0) {
    return bot.sendMessage(chatId, "▶️ Ya estás en modo normal.");
  }

  const detalleCola = pendientes > 0
    ? `\n<i>Se descartaron ${pendientes} mensaje(s) en espera.</i>`
    : "";

  return bot.sendMessage(
    chatId,
    "▶️ <b>Pausa desactivada</b>\n\n" +
    `<blockquote>Volviste al modo normal (respuesta automática en ~3 s).${detalleCola}</blockquote>`,
    { parse_mode: 'HTML' }
  );
}

async function manejarMensaje(bot, msg, userData, esInstantaneo = false) {
  const chatId = msg.chat.id;

  if (!modoPausa.get(chatId) || esInstantaneo) {
    bot.sendChatAction(chatId, 'typing').catch(() => {});
  }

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
            [{ text: "🚀 Procesar", callback_data: "PROCESAR_COLA_MANUAL" }],
            [{ text: "❌ Salir de pausa", callback_data: "SALIR_MODO_PAUSA" }]
          ]
        }
      }
    );
  }

  if (temporizadores.has(chatId)) {
    clearTimeout(temporizadores.get(chatId));
  }

  const tiempoEspera = esInstantaneo ? 100 : 3000;

  const nuevoTimer = setTimeout(async () => {
    await ejecutarAnalisisBuffer(bot, chatId, userData, false);
  }, tiempoEspera);

  temporizadores.set(chatId, nuevoTimer);
}

module.exports = {
  manejarMensaje,
  eventosPendientes,
  activarModoPausa,
  desactivarModoPausa,
  ejecutarAnalisisBuffer,
  cancelarOperacionActual
};