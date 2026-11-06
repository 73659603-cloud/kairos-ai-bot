const TelegramBot = require('node-telegram-bot-api');
const cron = require('node-cron');
const { manejarMensaje } = require('./handler');
const { getUser, saveUser } = require('./firebase');

const token = process.env.TELEGRAM_TOKEN;
const bot = new TelegramBot(token, { polling: true });

// 🔗 TUS 2 LINKS DE YOUTUBE:
const LINK_TUTORIAL_CALENDAR = "https://youtu.be/J2-Sp8YdWuY?si=xIhlX7AbZgzZE5NM";
const LINK_TUTORIAL_GEMINI = "https://youtu.be/_F8ykOC6rHk?si=5a5tJS3XIn5C1OJI";
const BOT_SERVICE_EMAIL = "firebase-adminsdk-fbsvc@kairos-ai-c1f51.iam.gserviceaccount.com";

console.log("🤖 KAIROS AI Iniciando...");

// Configuramos el Menú de Comandos oficial de Telegram (aparece como botón en el chat)
bot.setMyCommands([
  { command: 'plantilla', description: '📋 Abrir plantilla rápida para crear evento' },
  { command: 'prioridades', description: '🎯 Ver o actualizar mis prioridades' },
  { command: 'start', description: '⚙️ Reiniciar configuración de cuenta' }
]);

const estadoRegistro = new Map(); 

// ==========================================
// COMANDO /plantilla (La mejora para agendar sin confundirse)
// ==========================================
bot.onText(/\/plantilla/, async (msg) => {
  const chatId = msg.chat.id;
  enviarPlantillaEvento(chatId);
});

function enviarPlantillaEvento(chatId) {
  const textoPlantilla = 
    "📌 Título: \n" +
    "📅 Día (ej. Hoy / Mañana / Lunes 10): \n" +
    "⏰ Horario (Inicio - Fin): \n" +
    "🔔 Notificación (ej. 30 min antes): \n" +
    "🎨 Color (Verde menta / Rojo / Azul / Amarillo): \n" +
    "📝 Descripción: ";

  bot.sendMessage(chatId,
    "📋 *PLANTILLA RÁPIDA DE EVENTO*\n\n" +
    "Tienes *2 formas* de pedirme un evento:\n" +
    "1️⃣ *Con plantilla:* Toca el cuadro de abajo para copiarlo, rellena los datos y envíalo.\n" +
    "2️⃣ *Texto libre o voz:* Solo escríbeme o mándame audio como prefieras y yo lo ordeno por ti.\n\n" +
    "```text\n" +
    textoPlantilla + "\n" +
    "```\n" +
    "👆 *Toca el cuadro para copiarlo en 1 toque.*",
    { parse_mode: 'Markdown' }
  );
}

// ==========================================
// COMANDO /prioridades (Para ver o editar su Matriz rápido)
// ==========================================
bot.onText(/\/prioridades/, async (msg) => {
  const chatId = msg.chat.id;
  const userData = await getUser(chatId);

  if (!userData || !userData.registrado) {
    return bot.sendMessage(chatId, "⚠️ Primero debes configurarte con /start");
  }

  bot.sendMessage(chatId,
    "🎯 *TUS PRIORIDADES ACTUALES:*\n\n" +
    `${userData.prioridades_texto}\n\n` +
    "💡 *¿Quieres cambiarlas?* Toca el botón de abajo:",
    {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [{ text: "✏️ Actualizar mis prioridades", callback_data: "EDITAR_PRIORIDADES" }]
        ]
      }
    }
  );
});

// ==========================================
// PASO 1: Comando /start -> Pide SOLO el correo
// ==========================================
bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;
  
  await saveUser(chatId, { chat_id: chatId, registrado: false });
  estadoRegistro.set(chatId, 'ESPERANDO_CORREO');
  
  bot.sendMessage(chatId, 
    "¡Hola! Soy *KAIROS AI* ⚡, tu asistente táctico universitario.\n\n" +
    "*PASO 1 de 4:* Por favor, escribe tu correo de *Google Calendar* (ej. tu.correo@gmail.com):", 
    { parse_mode: 'Markdown' }
  );
});

// ==========================================
// MANEJADOR DE BOTONES INTERACTIVOS
// ==========================================
bot.on('callback_query', async (query) => {
  const chatId = query.message.chat.id;
  const data = query.data;

  if (data === 'CALENDAR_COMPARTIDO') {
    await bot.answerCallbackQuery(query.id, { text: "¡Genial! Pasemos a tu llave de IA." });
    estadoRegistro.set(chatId, 'ESPERANDO_API_KEY');

    bot.sendMessage(chatId,
      "🔑 *PASO 3 de 4: Conecta tu IA Gratuita*\n\n" +
      "Genera tu clave en Google AI Studio y pégala aquí para usar tu propia capa gratuita.\n\n" +
      `🎥 *¿No sabes cómo sacarla? Mira este tutorial de 1 minuto:*\n${LINK_TUTORIAL_GEMINI}\n\n` +
      "👇 *Envíame tu API Key de Gemini ahora:*",
      { parse_mode: 'Markdown' }
    );
  }

  if (data === 'ABRIR_PLANTILLA') {
    await bot.answerCallbackQuery(query.id);
    enviarPlantillaEvento(chatId);
  }

  if (data === 'EDITAR_PRIORIDADES') {
    await bot.answerCallbackQuery(query.id);
    estadoRegistro.set(chatId, 'ESPERANDO_DESAFIOS');
    enviarCuadroPrioridades(chatId);
  }
});

function enviarCuadroPrioridades(chatId) {
  bot.sendMessage(chatId, 
    "🎯 *TABLERO TÁCTICO DE PRIORIDADES*\n\n" +
    "Toca el cuadro de abajo para copiar la plantilla, rellénala en orden de importancia y envíala (o escríbelo con tus palabras):\n\n" +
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
}

// ==========================================
// ESCUCHAR MENSAJES DE TEXTO
// ==========================================
bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const texto = msg.text;
  
  if (!texto || texto.startsWith('/')) return;

  const estadoActual = estadoRegistro.get(chatId);

  // PASO 2: Recibe el correo -> Muestra SOLO las instrucciones de compartir + Video 1 + Permiso Exacto + Botón
  if (estadoActual === 'ESPERANDO_CORREO') {
    await saveUser(chatId, { calendar_email: texto.trim() });
    estadoRegistro.set(chatId, 'CONFIRMAR_CALENDAR');
    
    bot.sendMessage(chatId, 
      "📅 *PASO 2 de 4: Conecta tu Google Calendar*\n\n" +
      "1️⃣ Toca el siguiente correo para copiarlo:\n" +
      `\`${BOT_SERVICE_EMAIL}\`\n\n` +
      "2️⃣ Entra a tu Google Calendar > *Configuración* > *Compartido con* y agrégalo.\n\n" +
      "3️⃣ Selecciona el permiso exacto:\n" +
      "🔘 *\"Realizar cambios y consultar todos los detalles del evento\"*\n\n" +
      `🎥 *¿Dudas de cómo hacerlo en el celular? Mira este video rápido:*\n${LINK_TUTORIAL_CALENDAR}\n\n` +
      "Cuando le hayas dado a Guardar en tu Calendar, presiona el botón de abajo 👇:",
      {
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [{ text: "✅ Ya compartí mi Calendar con ese permiso", callback_data: "CALENDAR_COMPARTIDO" }]
          ]
        }
      }
    );
    return;
  }

  // Si el usuario escribe en vez de tocar el botón en el Paso 2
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

  // PASO 3: Recibe la API Key -> Envía el Cuadro Táctico de Prioridades
  if (estadoActual === 'ESPERANDO_API_KEY') {
    await saveUser(chatId, { gemini_api_key: texto.trim() });
    estadoRegistro.set(chatId, 'ESPERANDO_DESAFIOS');
    enviarCuadroPrioridades(chatId);
    return;
  }

  // PASO 4: Guarda las prioridades y deja botón de plantilla rápida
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
      "Ya tengo tus prioridades y tu memoria semanal activada.\n\n" +
      "💡 *¿Cómo usarme?*\n" +
      "• Escríbeme de forma natural (o envía audio/foto).\n" +
      "• O usa el comando /plantilla (o el botón de abajo) si prefieres rellenar una ficha ordenada para tus eventos.",
      {
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [{ text: "📋 Ver Plantilla para crear Evento", callback_data: "ABRIR_PLANTILLA" }]
          ]
        }
      }
    );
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