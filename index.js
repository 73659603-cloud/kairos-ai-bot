const TelegramBot = require('node-telegram-bot-api');
const cron = require('node-cron');
const { manejarMensaje } = require('./handler');
const { getUser, saveUser } = require('./firebase');

const token = process.env.TELEGRAM_TOKEN;
const bot = new TelegramBot(token, { polling: true });

// 🔗 PEGA AQUÍ LOS 2 LINKS DE YOUTUBE DE TUS VIDEOS TUTORIALES:
const LINK_TUTORIAL_CALENDAR = "https://youtu.be/J2-Sp8YdWuY?si=xIhlX7AbZgzZE5NM";
const LINK_TUTORIAL_GEMINI = "https://youtu.be/_F8ykOC6rHk?si=5a5tJS3XIn5C1OJI";
const BOT_SERVICE_EMAIL = "firebase-adminsdk-fbsvc@kairos-ai-c1f51.iam.gserviceaccount.com";

console.log("🤖 KAIROS AI Iniciando...");

const estadoRegistro = new Map(); 

// PASO 1: Comando /start -> Pide SOLO el correo
bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;
  
  await saveUser(chatId, { chat_id: chatId, registrado: false });
  estadoRegistro.set(chatId, 'ESPERANDO_CORREO');
  
  bot.sendMessage(chatId, 
    "¡Hola! Soy *KAIROS AI* 🤖, tu asistente táctico universitario.\n\n" +
    "*PASO 1 de 4:* Por favor, escribe tu correo de *Google Calendar* (ej. tu.correo@gmail.com):", 
    { parse_mode: 'Markdown' }
  );
});

// Manejador del botón interactivo cuando el usuario termina de compartir su Calendar
bot.on('callback_query', async (query) => {
  const chatId = query.message.chat.id;
  const data = query.data;

  if (data === 'CALENDAR_COMPARTIDO') {
    await bot.answerCallbackQuery(query.id, { text: "¡Genial! Pasemos a tu llave de IA." });
    estadoRegistro.set(chatId, 'ESPERANDO_API_KEY');

    bot.sendMessage(chatId,
      "🔑 *PASO 3 de 4: Conecta tu IA Gratuita*\n\n" +
      "Para que uses tu propia capa gratuita sin límites, genera tu clave en Google AI Studio y pégala aquí.\n\n" +
      `🎥 *¿No sabes cómo sacarla? Mira este tutorial de 1 minuto:*\n${LINK_TUTORIAL_GEMINI}\n\n` +
      "👇 *Envíame tu API Key de Gemini ahora:*",
      { parse_mode: 'Markdown' }
    );
  }
});

// Escuchar mensajes de texto
bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const texto = msg.text;
  
  if (!texto || texto.startsWith('/')) return;

  const estadoActual = estadoRegistro.get(chatId);

  // PASO 2: Recibe el correo -> Muestra SOLO las instrucciones de compartir + Video 1 + Botón
  if (estadoActual === 'ESPERANDO_CORREO') {
    await saveUser(chatId, { calendar_email: texto.trim() });
    estadoRegistro.set(chatId, 'CONFIRMAR_CALENDAR');
    
    bot.sendMessage(chatId, 
      "📅 *PASO 2 de 4: Conecta tu Google Calendar*\n\n" +
      "1️⃣ Toca el siguiente correo para copiarlo:\n" +
      `\`${BOT_SERVICE_EMAIL}\`\n\n` +
      "2️⃣ Entra a tu Google Calendar > *Configuración* > *Compartido con* y agrégalo con el permiso de *\"Realizar cambios y consultar todos los detalles del evento\"*.\n\n" +
      `🎥 *¿Dudas de cómo hacerlo en el celular? Mira este video rápido:*\n${LINK_TUTORIAL_CALENDAR}\n\n` +
      "Cuando lo hayas guardado en tu Calendar, presiona el botón de abajo 👇:",
      {
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [{ text: "✅ Ya compartí mi Calendar como Editor", callback_data: "CALENDAR_COMPARTIDO" }]
          ]
        }
      }
    );
    return;
  }

  // Si el usuario escribe "listo" en vez de tocar el botón en el Paso 2, también lo dejamos avanzar
  if (estadoActual === 'CONFIRMAR_CALENDAR') {
    estadoRegistro.set(chatId, 'ESPERANDO_API_KEY');
    bot.sendMessage(chatId,
      "🔑 *PASO 3 de 4: Conecta tu IA Gratuita*\n\n" +
      `🎥 *Tutorial de cómo crear tu clave en Google AI Studio:*\n${LINK_TUTORIAL_GEMINI}\n\n` +
      "👇 *Envíame tu API Key de Gemini ahora:*",
      { parse_mode: 'Markdown' }
    );
    return;
  }

  // PASO 3: Recibe la API Key -> Envía el Cuadro Táctico Innovador de Prioridades
  if (estadoActual === 'ESPERANDO_API_KEY') {
    await saveUser(chatId, { gemini_api_key: texto.trim() });
    estadoRegistro.set(chatId, 'ESPERANDO_DESAFIOS');
    
    bot.sendMessage(chatId, 
      "🎯 *PASO 4 de 4: Tu Tablero Táctico de Prioridades*\n\n" +
      "Para armar tu *Matriz de Eisenhower*, toca el cuadro de abajo para copiar la plantilla, rellénala con tus metas en orden de importancia y envíamela (o escríbelo con tus propias palabras):\n\n" +
      "```text\n" +
      "🥇 Prioridad 1 (Urgente/Estudios): \n" +
      "🥈 Prioridad 2 (Salud/Hábitos): \n" +
      "🥉 Prioridad 3 (Personal/Otros): \n" +
      "⏰ Mi horario fijo ocupado es: \n" +
      "⏳ Mi mayor problema de tiempo es: \n" +
      "```\n" +
      "👆 *Toca el cuadro para copiarlo, complétalo y envíalo:*",
      { parse_mode: 'Markdown' }
    );
    return;
  }

  // PASO 4: Guarda las prioridades e inicia la memoria limpia
  if (estadoActual === 'ESPERANDO_DESAFIOS') {
    await saveUser(chatId, { 
      prioridades_texto: texto, 
      registrado: true,
      inicio_semana: Date.now(),
      historial_activo: [],
      resumen_memoria: `Prioridades iniciales: ${texto}`
    });
    estadoRegistro.delete(chatId);
    
    bot.sendMessage(chatId, 
      "🎉 *¡Configuración Táctica Completada!*\n\n" +
      "Ya tengo tus prioridades y tu memoria semanal activada en Firebase.\n" +
      "Escríbeme qué tareas o eventos tienes hoy y armaremos tu horario."
    , { parse_mode: 'Markdown' });
    return;
  }

  // --- FLUJO NORMAL (Usuario ya registrado) ---
  const userData = await getUser(chatId);
  
  if (userData && userData.registrado) {
    manejarMensaje(bot, msg, userData);
  } else {
    bot.sendMessage(chatId, "⚠️ Aún no has terminado tu configuración. Escribe /start para comenzar paso a paso.");
  }
});