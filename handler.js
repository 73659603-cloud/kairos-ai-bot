const { procesarConIA } = require("./gemini");
const { actualizarMemoria } = require("./firebase");
const { agendarEvento } = require("./calendar");

const bufferMensajes = new Map();
const temporizadores = new Map();
const mensajesEspera = new Map();
const eventosPendientes = new Map(); // Guarda el evento listo para cuando el usuario confirme

async function manejarMensaje(bot, msg, userData, esInstantaneo = false) {
  const chatId = msg.chat.id;
  const texto = msg.text;

  if (!bufferMensajes.has(chatId)) {
    bufferMensajes.set(chatId, []);
  }
  bufferMensajes.get(chatId).push(texto);

  if (temporizadores.has(chatId)) {
    clearTimeout(temporizadores.get(chatId));
  }

  // Si viene de un botón (como la plantilla), espera 0 segundos; si es texto normal, espera 10 segundos
  const tiempoEspera = esInstantaneo ? 100 : 10000;

  // Para que NUNCA parezca muerto, avisamos al instante
  if (!mensajesEspera.has(chatId)) {
    const aviso = esInstantaneo 
      ? "⏳ <i>Analizando tu evento con KAIROS AI...</i>" 
      : "⏳ <i>Escuchando... (esperando 10s por si sigues escribiendo)</i>";
    const sent = await bot.sendMessage(chatId, aviso, { parse_mode: 'HTML' });
    mensajesEspera.set(chatId, sent.message_id);
  }

  const nuevoTimer = setTimeout(async () => {
    const mensajesJuntos = bufferMensajes.get(chatId) || [texto];
    const textoUnido = mensajesJuntos.join("\n");
    
    bufferMensajes.delete(chatId);
    temporizadores.delete(chatId);
    mensajesEspera.delete(chatId);

    const apiKey = userData.gemini_api_key; 
    let respuesta = await procesarConIA(apiKey, mensajesJuntos, userData);

    // 1. Extraer nota de [MEMORIA: ...] si existe
    let nuevoResumen = null;
    const matchMemoria = respuesta.match(/\[MEMORIA:(.*?)\]/i);
    if (matchMemoria) {
      nuevoResumen = matchMemoria[1].trim();
      respuesta = respuesta.replace(matchMemoria[0], "").trim();
    }

    // 2. Extraer datos de Google Calendar [CALENDAR_JSON:{...}] si existe
    let datosCal = null;
    const matchCal = respuesta.match(/\[CALENDAR_JSON:(\{.*?\})\]/s);
    if (matchCal) {
      try {
        datosCal = JSON.parse(matchCal[1]);
      } catch (e) {
        console.error("Error parseando JSON de Calendar:", e);
      }
      respuesta = respuesta.replace(matchCal[0], "").trim();
    }

    const respuestaLimpia = respuesta.replace(/\*\*/g, '*');
    
    // Si la IA está proponiendo el evento (Paso 1), guardamos los datos y ponemos un botón de confirmación rápida
    let opcionesEnvio = { parse_mode: 'Markdown' };
    if (datosCal && datosCal.accion === 'PROPONER') {
      eventosPendientes.set(chatId, datosCal);
      opcionesEnvio.reply_markup = {
        inline_keyboard: [
          [{ text: "✅ Sí, agendar ahora en Google Calendar", callback_data: "CONFIRMAR_EVENTO_IA" }],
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

    // Si el usuario confirmó por texto ("Sí") y la IA mandó accion: GUARDAR
    if (datosCal && datosCal.accion === 'GUARDAR') {
      const eventoAGuardar = eventosPendientes.get(chatId) || datosCal;
      const resultado = await agendarEvento(userData.calendar_email, eventoAGuardar);
      if (resultado.exito) {
        await bot.sendMessage(chatId, `🎉 <b>¡Evento pintado en tu Google Calendar!</b>\n📌 <b>${eventoAGuardar.titulo}</b> ya aparece en tu agenda.`, { parse_mode: 'HTML' });
        eventosPendientes.delete(chatId);
      } else {
        await bot.sendMessage(chatId, `⚠️ <b>No pude escribir en tu Google Calendar.</b>\nDetalle: ${resultado.error}\n<i>Asegúrate de haber compartido tu calendario con el correo del bot como Editor.</i>`, { parse_mode: 'HTML' });
      }
    }

    await actualizarMemoria(chatId, textoUnido, respuestaLimpia, nuevoResumen);

  }, tiempoEspera);

  temporizadores.set(chatId, nuevoTimer);
}

module.exports = { manejarMensaje, eventosPendientes };