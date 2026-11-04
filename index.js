const TelegramBot = require('node-telegram-bot-api');
const cron = require('node-cron');
const { manejarMensaje } = require('./handler');
const { getUser, saveUser } = require('./firebase');

const token = process.env.TELEGRAM_TOKEN;
const bot = new TelegramBot(token, { polling: true });

console.log("🤖 KAIROS AI Iniciando...");

// Memoria temporal para saber en qué paso del registro está cada usuario
const estadoRegistro = new Map(); 

// Comando de inicio / Onboarding
bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;
  
  // Guardamos un perfil vacío inicial
  await saveUser(chatId, { chat_id: chatId, registrado: false });
  
  estadoRegistro.set(chatId, 'ESPERANDO_CORREO');
  
  bot.sendMessage(chatId, 
    "¡Hola! Soy KAIROS AI 🤖, tu asistente táctico universitario.\n\n" +
    "Vamos a configurarte rápido. Por favor, **escribe tu correo de Google Calendar** (el que usas para la U):", 
    { parse_mode: 'Markdown' }
  );
});

// Escuchar todos los mensajes
bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const texto = msg.text;
  
  if (!texto || texto.startsWith('/')) return; // Ignorar comandos aquí

  const estadoActual = estadoRegistro.get(chatId);

  // --- FLUJO DE REGISTRO ---
  if (estadoActual === 'ESPERANDO_CORREO') {
    await saveUser(chatId, { calendar_email: texto });
    estadoRegistro.set(chatId, 'ESPERANDO_API_KEY');
    
    // Aquí puedes poner el correo largo de tu Service Account para que lo copien
    const botEmail = "AQUI_TU_CORREO_DE_SERVICE_ACCOUNT@tu-proyecto.iam.gserviceaccount.com"; // CAMBIA ESTO LUEGO
    
    bot.sendMessage(chatId, 
      `¡Excelente! 📅\nAhora, entra a tu Google Calendar, ve a Configuración > Compartir, y añade este correo como **Editor**:\n\`${botEmail}\`\n\n` +
      "Cuando lo hayas hecho, **envíame tu API Key de Gemini Studio** para conectarte a la IA:",
      { parse_mode: 'Markdown' }
    );
    return;
  }

  if (estadoActual === 'ESPERANDO_API_KEY') {
    await saveUser(chatId, { gemini_api_key: texto });
    estadoRegistro.set(chatId, 'ESPERANDO_DESAFIOS');
    
    bot.sendMessage(chatId, 
      "¡Llave guardada! 🔑\nPor último, cuéntame: **¿Cuáles son tus principales desafíos o metas esta semana?**\n" +
      "Escríbelo como quieras, yo usaré esto para armar tu Matriz de Eisenhower."
    );
    return;
  }

  if (estadoActual === 'ESPERANDO_DESAFIOS') {
    await saveUser(chatId, { prioridades_texto: texto, registrado: true });
    estadoRegistro.delete(chatId); // Terminamos el registro
    
    bot.sendMessage(chatId, 
      "¡Todo listo! 🎉 Ya estás configurado.\n\n" +
      "A partir de ahora, puedes escribirme, mandarme audios o fotos de tu horario. Yo me encargaré de organizarlo."
    );
    return;
  }

  // --- FLUJO NORMAL (Usuario ya registrado usando la IA) ---
  const userData = await getUser(chatId);
  
  if (userData && userData.registrado) {
    // Si ya está registrado, mandamos el mensaje al handler de 10 segundos
    manejarMensaje(bot, msg, userData);
  } else {
    bot.sendMessage(chatId, "⚠️ Aún no has terminado tu configuración. Usa /start para iniciar.");
  }
});