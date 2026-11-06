  const { procesarConIA } = require("./gemini");
const { actualizarMemoria } = require("./firebase");

const bufferMensajes = new Map();
const temporizadores = new Map();

async function manejarMensaje(bot, msg, userData) {
  const chatId = msg.chat.id;
  const texto = msg.text;

  // 1. Guardamos el mensaje en el historial temporal de 10 segundos
  if (!bufferMensajes.has(chatId)) {
    bufferMensajes.set(chatId, []);
  }
  bufferMensajes.get(chatId).push(texto);

  // 2. Si ya había una cuenta regresiva, la reiniciamos
  if (temporizadores.has(chatId)) {
    clearTimeout(temporizadores.get(chatId));
  }

  // 3. Espera de 10 segundos
  const nuevoTimer = setTimeout(async () => {
    const mensajesJuntos = bufferMensajes.get(chatId);
    const textoUnido = mensajesJuntos.join("\n");
    
    bot.sendMessage(chatId, "⏳ Analizando...");

    const apiKey = userData.gemini_api_key; 
    let respuesta = await procesarConIA(apiKey, mensajesJuntos, userData);

    // Extraemos si la IA generó una nota de [MEMORIA: ...] para guardarla en Firebase
    let nuevoResumen = null;
    const matchMemoria = respuesta.match(/\[MEMORIA:(.*?)\]/i);
    if (matchMemoria) {
      nuevoResumen = matchMemoria[1].trim();
      respuesta = respuesta.replace(matchMemoria[0], "").trim();
    }

    // Limpiamos doble asterisco (**) por un solo asterisco (*) para que Telegram pinte negritas limpias
    const respuestaLimpia = respuesta.replace(/\*\*/g, '*');
    
    try {
      await bot.sendMessage(chatId, respuestaLimpia, { parse_mode: 'Markdown' });
    } catch (err) {
      // Si el usuario puso algún símbolo extraño que rompa el Markdown, lo enviamos limpio sin signos
      await bot.sendMessage(chatId, respuestaLimpia.replace(/\*/g, ''));
    }

    // Guardamos la conversación en Firebase para no perder el hilo
    await actualizarMemoria(chatId, textoUnido, respuestaLimpia, nuevoResumen);

    bufferMensajes.delete(chatId);
    temporizadores.delete(chatId);

  }, 10000);

  temporizadores.set(chatId, nuevoTimer);
}

module.exports = { manejarMensaje };