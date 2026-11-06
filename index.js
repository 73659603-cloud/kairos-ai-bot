const TelegramBot = require('node-telegram-bot-api');
const cron = require('node-cron');
const { manejarMensaje } = require('./handler');
const { getUser, saveUser, getAllUsers, registrarLogro } = require('./firebase');

const token = process.env.TELEGRAM_TOKEN;
const bot = new TelegramBot(token, { polling: true });

// 🔗 PEGA TUS LINKS ADENTRO DE LAS COMILLAS (SIN BORRAR LAS COMILLAS):
const LINK_TUTORIAL_CALENDAR = "https://youtu.be/J2-Sp8YdWuY?si=xIhlX7AbZgzZE5NM";
const LINK_TUTORIAL_GEMINI = "https://youtu.be/_F8ykOC6rHk?si=5a5tJS3XIn5C1OJI";
const BOT_SERVICE_EMAIL = "firebase-adminsdk-fbsvc@kairos-ai-c1f51.iam.gserviceaccount.com";

console.log("🤖 KAIROS AI Iniciando...");

// Configuramos el Menú de Comandos oficial de Telegram (aparece como botón en el chat)
bot.setMyCommands([
  { command: 'plantilla', description: '📋 Abrir plantilla rápida para crear evento' },
  { command: 'prioridades', description: '🎯 Ver o actualizar mis prioridades' },
  { command: 'probar_quizz', description: '🌙 Probar el Quizz nocturno en vivo' },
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

  // Botones del Quizz Nocturno (Actualiza el contador en Firebase)
  if (data.startsWith('QUIZZ_')) {
    const resultado = data.replace('QUIZZ_', ''); // CUMPLIDO, PARCIAL o FALLIDO
    const metricas = await registrarLogro(chatId, resultado);
    await bot.answerCallbackQuery(query.id, { text: "¡Progreso guardado en Firebase!" });

    if (metricas) {
      bot.sendMessage(chatId,
        `📊 *Check-in Nocturno Registrado*\n` +
        `✅ Días al 100%: *${metricas.cumplidos}* | ⚠️ Parciales: *${metricas.parciales}* | ❌ Pendientes: *${metricas.fallidos}*\n\n` +
        `💬 *Opcional:* Si deseas, cuéntame brevemente qué imprevisto tuviste hoy o qué quedó pendiente para reprogramarlo mañana. Si no, ¡a descansar! 🌙`,
        { parse_mode: 'Markdown' }
      );
    }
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

  // PASO 4: Guarda o actualiza las prioridades sin borrar la memoria si ya estaba registrado
  if (estadoActual === 'ESPERANDO_DESAFIOS') {
    const usuarioPrevio = await getUser(chatId);
    await saveUser(chatId, { 
      prioridades_texto: texto, 
      registrado: true,
      inicio_semana: (usuarioPrevio && usuarioPrevio.inicio_semana) ? usuarioPrevio.inicio_semana : Date.now(),
      historial_activo: (usuarioPrevio && usuarioPrevio.historial_activo) ? usuarioPrevio.historial_activo : [],
      resumen_memoria: `Prioridades vigentes: ${texto}`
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

// ==========================================
// COMANDO PARA DEMOSTRAR EL QUIZZ EN VIVO (/probar_quizz)
// ==========================================
bot.onText(/\/probar_quizz/, (msg) => {
  enviarQuizzNocturno(msg.chat.id);
});

function enviarQuizzNocturno(chatId) {
  bot.sendMessage(chatId,
    "🌙 *CHECK-IN NOCTURNO KAIROS AI*\n\n" +
    "¡Terminó el día! Para actualizar tu *Contador de Rendimiento*, marca cómo te fue hoy con tus bloques prioritarios:",
    {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [{ text: "✅ Cumplí todas mis prioridades", callback_data: "QUIZZ_CUMPLIDO" }],
          [{ text: "⚠️ Cumplí solo una parte", callback_data: "QUIZZ_PARCIAL" }],
          [{ text: "❌ Hoy tuve imprevistos / No pude", callback_data: "QUIZZ_FALLIDO" }]
        ]
      }
    }
  );
}

// ==========================================
// RUTINAS AUTOMÁTICAS DIARIAS (MAÑANA Y NOCHE - HORA PERÚ)
// ==========================================

// 1. INICIO DEL DÍA (7:30 AM): Motivación + Recordatorio de Matriz + ¿Deseas editar hoy?
cron.schedule('30 7 * * *', async () => {
  console.log("☀️ Enviando recordatorio matutino...");
  const usuarios = await getAllUsers();
  for (const u of usuarios) {
    if (u.chat_id) {
      bot.sendMessage(u.chat_id,
        "☀️ *¡Buenos días! Es hora de ganar el día con KAIROS AI* ⚡\n\n" +
        "🎯 *Recuerda tu Matriz de Prioridades:*\n" +
        `${u.prioridades_texto}\n\n` +
        "📅 *¿Deseas agendar o hacer alguna edición en tu calendario de hoy?* Escríbeme tus cambios o usa /plantilla.",
        { parse_mode: 'Markdown' }
      );
    }
  }
}, { timezone: "America/Lima" });

// 2. FINAL DEL DÍA (9:00 PM / 21:00): Quizz de cumplimiento para Firebase
cron.schedule('0 21 * * *', async () => {
  console.log("🌙 Enviando Quizz nocturno...");
  const usuarios = await getAllUsers();
  for (const u of usuarios) {
    if (u.chat_id) {
      enviarQuizzNocturno(u.chat_id);
    }
  }
}, { timezone: "America/Lima" });
