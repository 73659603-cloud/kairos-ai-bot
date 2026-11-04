const TelegramBot = require('node-telegram-bot-api');
const cron = require('node-cron');
const { manejarMensaje } = require('./handler');
const { getUser, saveUser } = require('./firebase');

// Token de Telegram (Railway env)
const token = process.env.TELEGRAM_TOKEN;
const bot = new TelegramBot(token, { polling: true });

console.log("🤖 KAIROS AI Iniciando...");

// Manejador del comando /start (Onboarding)
bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;
  bot.sendMessage(chatId, "Hola! Soy KAIROS AI. Vamos a configurarte. Por favor, envíame tu correo de Google Calendar.");
  // Aquí luego programaremos el flujo paso a paso del Onboarding
});

// Escuchar cualquier mensaje de texto (y luego fotos/audio)
bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  
  // Ignorar comandos como /start
  if (msg.text && msg.text.startsWith('/')) return;

  // Obtener datos del usuario desde Firebase (para sacar su API Key de Gemini)
  // const userData = await getUser(chatId); // Comentado por ahora hasta conectar BD
  const userData = { gemini_api_key: "TU_API_KEY_SIMULADA" }; // Mock temporal

  if (userData && userData.gemini_api_key) {
    // Enviamos el mensaje al handler de 10 segundos
    manejarMensaje(bot, msg, userData);
  } else {
    bot.sendMessage(chatId, "⚠️ Aún no has configurado tu API Key. Usa /start para iniciar.");
  }
});

// Tareas Diarias (Mañana y Noche)
cron.schedule('0 7 * * *', () => {
  console.log("⏰ 7:00 AM - Enviando resumen matutino a todos los usuarios");
  // Aquí llamaremos a Calendar para ver eventos y mandar mensajes
}, { timezone: "America/Lima" });

cron.schedule('0 21 * * *', () => {
  console.log("🌙 9:00 PM - Iniciando Quizz nocturno de evaluación");
  // Aquí la lógica de cierre del día
}, { timezone: "America/Lima" });