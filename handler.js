const { procesarConIA } = require("./gemini");

// Guardaremos los mensajes y los temporizadores temporalmente en la memoria
const bufferMensajes = new Map();
const temporizadores = new Map();

async function manejarMensaje(bot, msg, userData) {
  const chatId = msg.chat.id;
  const texto = msg.text; // Luego adaptaremos para fotos/audios

  // 1. Guardamos el mensaje en el historial temporal de este usuario
  if (!bufferMensajes.has(chatId)) {
    bufferMensajes.set(chatId, []);
  }
  bufferMensajes.get(chatId).push(texto);

  // 2. Si ya había una cuenta regresiva, la cancelamos porque el usuario sigue escribiendo
  if (temporizadores.has(chatId)) {
    clearTimeout(temporizadores.get(chatId));
  }

  // 3. Creamos una nueva espera de 10 segundos (10000 milisegundos)
  const nuevoTimer = setTimeout(async () => {
    // Si pasan los 10 segundos y no escribió nada más:
    const mensajesJuntos = bufferMensajes.get(chatId);
    
    // Le avisamos que la IA está pensando (opcional)
    bot.sendMessage(chatId, "⏳ Analizando tu información...");

    // Llamamos a Gemini usando la api key que sacamos de Firebase (userData)
    const apiKey = userData.gemini_api_key; 
    const respuesta = await procesarConIA(apiKey, mensajesJuntos);
    
    bot.sendMessage(chatId, respuesta);

    // Limpiamos el buffer para la siguiente vez
    bufferMensajes.delete(chatId);
    temporizadores.delete(chatId);

  }, 10000); // 10 segundos

  temporizadores.set(chatId, nuevoTimer);
}

module.exports = { manejarMensaje };