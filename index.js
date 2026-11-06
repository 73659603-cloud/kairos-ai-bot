const TelegramBot = require('node-telegram-bot-api');
const cron = require('node-cron');
const { manejarMensaje, eventosPendientes } = require('./handler');
const { getUser, saveUser, getAllUsers, registrarLogro } = require('./firebase');
const { agendarEvento } = require('./calendar');

const token = process.env.TELEGRAM_TOKEN;
const bot = new TelegramBot(token, { polling: true });

// 🔗 PEGA TUS LINKS ENTRE LAS COMILLAS (NO BORRES LAS COMILLAS DEL FINAL):
const LINK_TUTORIAL_CALENDAR = "https://youtu.be/J2-Sp8YdWuY?si=xlhlX7AbZgzZE5NM";
const LINK_TUTORIAL_GEMINI = "https://youtu.be/_F8ykOC6rHk?si=5a5tJS3XIn5C1OJI";
const BOT_SERVICE_EMAIL = "firebase-adminsdk-fbsvc@kairos-ai-c1f51.iam.gserviceaccount.com";

console.log("🤖 KAIROS AI Iniciando...");

bot.setMyCommands([
  { command: 'plantilla', description: '📋 Abrir cuadro editor para crear evento' },
  { command: 'prioridades', description: '🎯 Abrir cuadro editor de mis prioridades' },
  { command: 'probar_quizz', description: '🌙 Probar el Quizz nocturno en vivo' },
  { command: 'start', description: '⚙️ Reiniciar configuración de cuenta' }
]);

const estadoRegistro = new Map(); 
const borradoresPrioridades = new Map();
const borradoresEventos = new Map();
const campoEditando = new Map();

// ==========================================
// CUADRO EDITOR INTERACTIVO DE PRIORIDADES
// ==========================================
function obtenerTextoCuadroPrioridades(datos) {
  return (
    `🎯 <b>CUADRO EDITOR DE PRIORIDADES</b>\n` +
    `<i>Toca cualquier botón de abajo para rellenar o editar ese campo:</i>\n\n` +
    `🥇 <b>Prioridad 1 (Urgente/Estudios):</b> ${datos.p1 || '<i>(Sin definir)</i>'}\n` +
    `🥈 <b>Prioridad 2 (Salud/Hábitos):</b> ${datos.p2 || '<i>(Sin definir)</i>'}\n` +
    `🥉 <b>Prioridad 3 (Personal/Otros):</b> ${datos.p3 || '<i>(Sin definir)</i>'}\n` +
    `⏰ <b>Horario fijo ocupado:</b> ${datos.horario || '<i>(Sin definir)</i>'}\n` +
    `⏳ <b>Mayor problema de tiempo:</b> ${datos.problema || '<i>(Sin definir)</i>'}`
  );
}

function obtenerTecladoPrioridades() {
  return {
    inline_keyboard: [
      [
        { text: "🥇 Editar Prioridad 1", callback_data: "PRIO_CAMPO_p1" },
        { text: "🥈 Editar Prioridad 2", callback_data: "PRIO_CAMPO_p2" }
      ],
      [
        { text: "🥉 Editar Prioridad 3", callback_data: "PRIO_CAMPO_p3" },
        { text: "⏰ Horario Ocupado", callback_data: "PRIO_CAMPO_horario" }
      ],
      [
        { text: "⏳ Mi problema de tiempo", callback_data: "PRIO_CAMPO_problema" }
      ],
      [
        { text: "✅ GUARDAR MIS PRIORIDADES", callback_data: "PRIO_GUARDAR" }
      ]
    ]
  };
}

async function abrirCuadroPrioridades(chatId) {
  if (!borradoresPrioridades.has(chatId)) {
    borradoresPrioridades.set(chatId, { p1: '', p2: '', p3: '', horario: '', problema: '' });
  }
  const datos = borradoresPrioridades.get(chatId);
  const sent = await bot.sendMessage(chatId, obtenerTextoCuadroPrioridades(datos), {
    parse_mode: 'HTML',
    reply_markup: obtenerTecladoPrioridades()
  });
  datos.messageId = sent.message_id;
}

// ==========================================
// CUADRO EDITOR INTERACTIVO DE EVENTOS (/plantilla)
// ==========================================
function obtenerTextoCuadroEvento(ev) {
  return (
    `📋 <b>CUADRO EDITOR DE EVENTO</b>\n` +
    `<i>Toca los botones de abajo para llenar cada dato y luego dale a Enviar:</i>\n\n` +
    `📌 <b>Título:</b> ${ev.titulo || '<i>(Toca abajo para escribir)</i>'}\n` +
    `📅 <b>Día:</b> ${ev.dia || 'Hoy'}\n` +
    `⏰ <b>Horario:</b> ${ev.horario || '<i>(Toca abajo para escribir)</i>'}\n` +
    `🔔 <b>Notificación:</b> ${ev.aviso || '30 min antes'}\n` +
    `🎨 <b>Color:</b> ${ev.color || 'Verde menta'}\n` +
    `📝 <b>Descripción:</b> ${ev.desc || '<i>(Opcional)</i>'}`
  );
}

function obtenerTecladoEvento() {
  return {
    inline_keyboard: [
      [
        { text: "📌 Poner Título", callback_data: "EV_CAMPO_titulo" },
        { text: "📅 Cambiar Día", callback_data: "EV_CAMPO_dia" }
      ],
      [
        { text: "⏰ Poner Horario", callback_data: "EV_CAMPO_horario" },
        { text: "🔔 Cambiar Aviso", callback_data: "EV_CAMPO_aviso" }
      ],
      [
        { text: "🎨 Elegir Color", callback_data: "EV_ELEGIR_COLOR" },
        { text: "📝 Descripción", callback_data: "EV_CAMPO_desc" }
      ],
      [
        { text: "🚀 ENVIAR EVENTO A KAIROS AI", callback_data: "EV_ENVIAR" }
      ]
    ]
  };
}

async function abrirCuadroEvento(chatId) {
  const nuevoEv = { titulo: '', dia: 'Hoy', horario: '', aviso: '30 min antes', color: 'Verde menta', desc: '' };
  borradoresEventos.set(chatId, nuevoEv);
  const sent = await bot.sendMessage(chatId, obtenerTextoCuadroEvento(nuevoEv), {
    parse_mode: 'HTML',
    reply_markup: obtenerTecladoEvento()
  });
  nuevoEv.messageId = sent.message_id;
}

// ==========================================
// COMANDOS PRINCIPALES
// ==========================================
bot.onText(/\/plantilla/, (msg) => {
  abrirCuadroEvento(msg.chat.id);
});

bot.onText(/\/prioridades/, async (msg) => {
  const chatId = msg.chat.id;
  const userData = await getUser(chatId);
  if (!userData || !userData.registrado) {
    return bot.sendMessage(chatId, "⚠️ Primero debes configurarte con /start");
  }
  await bot.sendMessage(chatId, `🎯 <b>Tus prioridades guardadas actualmente:</b>\n\n${userData.prioridades_texto}`, { parse_mode: 'HTML' });
  abrirCuadroPrioridades(chatId);
});

bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;
  campoEditando.delete(chatId);
  await saveUser(chatId, { chat_id: chatId, registrado: false });
  estadoRegistro.set(chatId, 'ESPERANDO_CORREO');
  
  bot.sendMessage(chatId, 
    "¡Hola! Soy <b>KAIROS AI</b> ⚡, tu asistente táctico universitario.\n\n" +
    "<b>PASO 1 de 4:</b> Por favor, escribe tu correo de <b>Google Calendar</b> (ej. tu.correo@gmail.com):", 
    { parse_mode: 'HTML' }
  );
});

// ==========================================
// MANEJADOR DE TODOS LOS BOTONES INTERACTIVOS
// ==========================================
bot.on('callback_query', async (query) => {
  const chatId = query.message.chat.id;
  const data = query.data;

  // --- BOTÓN PARA CONFIRMAR Y GUARDAR EN GOOGLE CALENDAR EN 1 CLIC ---
  if (data === 'CONFIRMAR_EVENTO_IA') {
    await bot.answerCallbackQuery(query.id, { text: "Conectando con Google Calendar..." });
    const eventoAGuardar = eventosPendientes.get(chatId);
    if (!eventoAGuardar) {
      return bot.sendMessage(chatId, "⚠️ Este evento ya fue procesado o expiró.");
    }

    await bot.sendMessage(chatId, "⏳ <i>Guardando evento en tu Google Calendar...</i>", { parse_mode: 'HTML' });
    const userData = await getUser(chatId);
    const resultado = await agendarEvento(userData.calendar_email, eventoAGuardar);

    if (resultado.exito) {
      eventosPendientes.delete(chatId);
      await bot.sendMessage(chatId, 
        `🎉 <b>¡Agendado exitosamente en tu Google Calendar!</b>\n\n` +
        `📌 <b>Evento:</b> ${eventoAGuardar.titulo}\n` +
        `🎨 <b>Color:</b> ${eventoAGuardar.color}\n` +
        `✅ <i>Ya puedes verlo reflejado en tu aplicación de Google Calendar.</i>`, 
        { parse_mode: 'HTML' }
      );
    } else {
      await bot.sendMessage(chatId, 
        `❌ <b>Error al guardar en Google Calendar:</b> ${resultado.error}\n\n` +
        `<i>Verifica que compartiste tu calendario con <code>${BOT_SERVICE_EMAIL}</code> con el permiso "Realizar cambios y consultar todos los detalles".</i>`, 
        { parse_mode: 'HTML' }
      );
    }
    return;
  }

  if (data === 'CANCELAR_EVENTO_IA') {
    eventosPendientes.delete(chatId);
    await bot.answerCallbackQuery(query.id, { text: "Evento cancelado" });
    await bot.sendMessage(chatId, "❌ Agendamiento cancelado. Dime si deseas cambiar la hora o crear otro evento.");
    return;
  }

  // --- BOTÓN PASO 2 -> PASO 3 (CONECTAR GEMINI) ---
  if (data === 'CALENDAR_COMPARTIDO') {
    await bot.answerCallbackQuery(query.id, { text: "¡Perfecto! Vamos al Paso 3." });
    estadoRegistro.set(chatId, 'ESPERANDO_API_KEY');
    campoEditando.delete(chatId);

    await bot.sendMessage(chatId,
      "🔑 <b>PASO 3 de 4: Conecta tu IA Gratuita (Gemini)</b>\n\n" +
      "Genera tu clave en Google AI Studio y pégala aquí en el chat.\n\n" +
      `🎥 <b>¿No sabes cómo sacarla? Mira este tutorial rápido:</b>\n${LINK_TUTORIAL_GEMINI}\n\n` +
      "👇 <b>Escribe o pega tu API Key de Gemini ahora:</b>",
      { parse_mode: 'HTML' }
    );
    return;
  }

  if (data === 'ABRIR_PLANTILLA') {
    await bot.answerCallbackQuery(query.id);
    abrirCuadroEvento(chatId);
    return;
  }

  // --- BOTONES DEL CUADRO EDITOR DE PRIORIDADES ---
  if (data.startsWith('PRIO_CAMPO_')) {
    const campo = data.replace('PRIO_CAMPO_', '');
    const nombres = {
      p1: '🥇 Prioridad 1 (Urgente/Estudios)',
      p2: '🥈 Prioridad 2 (Salud/Hábitos)',
      p3: '🥉 Prioridad 3 (Personal/Otros)',
      horario: '⏰ Tu horario fijo ocupado (ej. 7am a 12pm)',
      problema: '⏳ Tu mayor problema de tiempo'
    };
    campoEditando.set(chatId, { tipo: 'PRIORIDAD', campo });
    await bot.answerCallbackQuery(query.id);
    bot.sendMessage(chatId, `✍️ Escribe ahora <b>${nombres[campo]}</b>:`, { parse_mode: 'HTML' });
    return;
  }

  if (data === 'PRIO_GUARDAR') {
    await bot.answerCallbackQuery(query.id, { text: "Guardando prioridades..." });
    const datos = borradoresPrioridades.get(chatId) || {};
    const textoFinal = 
      `🥇 Prioridad 1: ${datos.p1 || 'No definida'}\n` +
      `🥈 Prioridad 2: ${datos.p2 || 'No definida'}\n` +
      `🥉 Prioridad 3: ${datos.p3 || 'No definida'}\n` +
      `⏰ Horario ocupado: ${datos.horario || 'No definido'}\n` +
      `⏳ Problema de tiempo: ${datos.problema || 'No definido'}`;

    const usuarioPrevio = await getUser(chatId);
    await saveUser(chatId, { 
      prioridades_texto: textoFinal, 
      registrado: true,
      inicio_semana: (usuarioPrevio && usuarioPrevio.inicio_semana) ? usuarioPrevio.inicio_semana : Date.now(),
      historial_activo: (usuarioPrevio && usuarioPrevio.historial_activo) ? usuarioPrevio.historial_activo : [],
      resumen_memoria: `Prioridades vigentes:\n${textoFinal}`
    });

    estadoRegistro.delete(chatId);
    campoEditando.delete(chatId);

    bot.sendMessage(chatId, 
      "🎉 <b>¡Configuración Táctica Completada!</b>\n\n" +
      "Tus prioridades quedaron guardadas en Firebase.\n\n" +
      "💡 <b>¿Cómo agendar un evento ahora?</b>\n" +
      "• Toca el botón de abajo (o usa /plantilla) para abrir el <b>Cuadro Editor de Eventos</b>.\n" +
      "• O simplemente escríbeme directo en el chat lo que quieres agendar.",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "📋 Abrir Cuadro Editor de Evento", callback_data: "ABRIR_PLANTILLA" }]
          ]
        }
      }
    );
    return;
  }

  // --- BOTONES DEL CUADRO EDITOR DE EVENTOS ---
  if (data.startsWith('EV_CAMPO_')) {
    const campo = data.replace('EV_CAMPO_', '');
    const nombres = {
      titulo: '📌 el Título del evento (ej. Ver película / Estudiar Mate)',
      dia: '📅 el Día (ej. Hoy / Mañana / Viernes 10)',
      horario: '⏰ el Horario de inicio a fin (ej. 1:30pm a 4:00pm)',
      aviso: '🔔 cuándo quieres la notificación (ej. 30 min antes / 1 hora antes)',
      desc: '📝 la Descripción del evento'
    };
    campoEditando.set(chatId, { tipo: 'EVENTO', campo });
    await bot.answerCallbackQuery(query.id);
    bot.sendMessage(chatId, `✍️ Escribe <b>${nombres[campo]}</b>:`, { parse_mode: 'HTML' });
    return;
  }

  if (data === 'EV_ELEGIR_COLOR') {
    await bot.answerCallbackQuery(query.id);
    bot.sendMessage(chatId, "🎨 <b>Elige un color para tu evento:</b>", {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            { text: "🟢 Verde menta", callback_data: "EV_COLOR_Verde menta" },
            { text: "🔴 Rojo", callback_data: "EV_COLOR_Rojo" }
          ],
          [
            { text: "🔵 Azul", callback_data: "EV_COLOR_Azul" },
            { text: "🟡 Amarillo", callback_data: "EV_COLOR_Amarillo" }
          ],
          [
            { text: "🟣 Morado", callback_data: "EV_COLOR_Morado" }
          ]
        ]
      }
    });
    return;
  }

  if (data.startsWith('EV_COLOR_')) {
    const colorElegido = data.replace('EV_COLOR_', '');
    const ev = borradoresEventos.get(chatId);
    await bot.answerCallbackQuery(query.id, { text: `Color seleccionado: ${colorElegido}` });
    if (ev) {
      ev.color = colorElegido;
      // Volvemos a mostrar el cuadro actualizado abajo para que el usuario lo vea al instante sin subir el chat
      const sent = await bot.sendMessage(chatId, obtenerTextoCuadroEvento(ev), {
        parse_mode: 'HTML',
        reply_markup: obtenerTecladoEvento()
      });
      ev.messageId = sent.message_id;
    }
    return;
  }

  if (data === 'EV_ENVIAR') {
    const ev = borradoresEventos.get(chatId);
    if (!ev || !ev.titulo || !ev.horario) {
      return bot.answerCallbackQuery(query.id, { 
        text: "⚠️ Por favor llena al menos el Título y el Horario en el cuadro.", 
        show_alert: true 
      });
    }
    await bot.answerCallbackQuery(query.id, { text: "Procesando evento..." });
    campoEditando.delete(chatId);

    const textoEstructurado = 
      `Quiero agendar este evento:\n` +
      `- Título: ${ev.titulo}\n` +
      `- Día: ${ev.dia}\n` +
      `- Horario: ${ev.horario}\n` +
      `- Notificación: ${ev.aviso}\n` +
      `- Color: ${ev.color}\n` +
      `- Descripción: ${ev.desc || 'Sin descripción adicional'}`;

    const userData = await getUser(chatId);
    if (userData && userData.registrado) {
      // true = ¡Es instantáneo! No espera 10 segundos porque ya presionó el botón Enviar
      manejarMensaje(bot, { chat: { id: chatId }, text: textoEstructurado }, userData, true);
    } else {
      bot.sendMessage(chatId, "⚠️ Primero completa tu registro con /start");
    }
    return;
  }

  // --- BOTONES DEL QUIZZ NOCTURNO ---
  if (data.startsWith('QUIZZ_')) {
    const resultado = data.replace('QUIZZ_', '');
    const metricas = await registrarLogro(chatId, resultado);
    await bot.answerCallbackQuery(query.id, { text: "¡Progreso guardado en Firebase!" });

    if (metricas) {
      bot.sendMessage(chatId,
        `📊 <b>Check-in Nocturno Registrado</b>\n` +
        `✅ Días al 100%: <b>${metricas.cumplidos}</b> | ⚠️ Parciales: <b>${metricas.parciales}</b> | ❌ Pendientes: <b>${metricas.fallidos}</b>\n\n` +
        `💬 <b>Opcional:</b> Si deseas, cuéntame brevemente qué imprevisto tuviste hoy o qué quedó pendiente para reprogramarlo mañana. Si no, ¡a descansar! 🌙`,
        { parse_mode: 'HTML' }
      );
    }
  }
});

// ==========================================
// ESCUCHAR MENSAJES DE TEXTO
// ==========================================
bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const texto = msg.text;
  
  if (!texto || texto.startsWith('/')) return;

  // 1. ¿El usuario está editando un campo dentro de un Cuadro Interactivo?
  if (campoEditando.has(chatId)) {
    const edicion = campoEditando.get(chatId);
    campoEditando.delete(chatId);

    if (edicion.tipo === 'PRIORIDAD') {
      const datos = borradoresPrioridades.get(chatId) || {};
      datos[edicion.campo] = texto.trim();
      borradoresPrioridades.set(chatId, datos);

      // Enviamos el cuadro actualizado abajo para que lo vea al instante
      const sent = await bot.sendMessage(chatId, obtenerTextoCuadroPrioridades(datos), {
        parse_mode: 'HTML',
        reply_markup: obtenerTecladoPrioridades()
      });
      datos.messageId = sent.message_id;
      return;
    }

    if (edicion.tipo === 'EVENTO') {
      const ev = borradoresEventos.get(chatId) || {};
      ev[edicion.campo] = texto.trim();
      borradoresEventos.set(chatId, ev);

      // Enviamos el cuadro actualizado abajo para que lo vea al instante
      const sent = await bot.sendMessage(chatId, obtenerTextoCuadroEvento(ev), {
        parse_mode: 'HTML',
        reply_markup: obtenerTecladoEvento()
      });
      ev.messageId = sent.message_id;
      return;
    }
  }

  const estadoActual = estadoRegistro.get(chatId);

  if (estadoActual === 'ESPERANDO_CORREO') {
    await saveUser(chatId, { calendar_email: texto.trim() });
    estadoRegistro.set(chatId, 'CONFIRMAR_CALENDAR');
    
    bot.sendMessage(chatId, 
      "📅 <b>PASO 2 de 4: Conecta tu Google Calendar</b>\n\n" +
      "1️⃣ Copia este correo:\n" +
      `<code>${BOT_SERVICE_EMAIL}</code>\n\n` +
      "2️⃣ Entra a tu Google Calendar &gt; <b>Configuración</b> &gt; <b>Compartido con</b> y agrégalo.\n\n" +
      "3️⃣ Selecciona el permiso exacto:\n" +
      "🔘 <b>\"Realizar cambios y consultar todos los detalles del evento\"</b>\n\n" +
      `🎥 <b>¿Dudas de cómo hacerlo en el celular? Mira este video rápido:</b>\n${LINK_TUTORIAL_CALENDAR}\n\n` +
      "Cuando le hayas dado a Guardar en tu Calendar, presiona el botón verde de abajo 👇:",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "✅ Ya compartí mi Calendar con ese permiso", callback_data: "CALENDAR_COMPARTIDO" }]
          ]
        }
      }
    );
    return;
  }

  if (estadoActual === 'CONFIRMAR_CALENDAR') {
    estadoRegistro.set(chatId, 'ESPERANDO_API_KEY');
    bot.sendMessage(chatId,
      "🔑 <b>PASO 3 de 4: Conecta tu IA Gratuita (Gemini)</b>\n\n" +
      `🎥 <b>Tutorial de cómo crear tu clave en Google AI Studio:</b>\n${LINK_TUTORIAL_GEMINI}\n\n` +
      "👇 <b>Escribe o pega tu API Key de Gemini ahora:</b>",
      { parse_mode: 'HTML' }
    );
    return;
  }

  if (estadoActual === 'ESPERANDO_API_KEY') {
    if (texto.trim().length < 15) {
      return bot.sendMessage(chatId, "⚠️ Eso no parece una API Key válida de Google AI Studio. Por favor pega tu llave larga aquí:");
    }
    await saveUser(chatId, { gemini_api_key: texto.trim() });
    estadoRegistro.set(chatId, 'ESPERANDO_DESAFIOS');
    
    await bot.sendMessage(chatId, "✅ <b>¡API Key guardada con éxito!</b>\n\n<b>PASO 4 de 4:</b> Ahora arma tus prioridades en el cuadro interactivo de abajo:", { parse_mode: 'HTML' });
    await abrirCuadroPrioridades(chatId);
    return;
  }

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
      "🎉 <b>¡Configuración Táctica Completada!</b>\n\n" +
      "Ya puedes escribirme lo que quieres agendar o tocar el botón de abajo para abrir el <b>Cuadro Editor de Eventos</b>:",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "📋 Abrir Cuadro Editor de Evento", callback_data: "ABRIR_PLANTILLA" }]
          ]
        }
      }
    );
    return;
  }

  const userData = await getUser(chatId);
  
  if (userData && userData.registrado) {
    manejarMensaje(bot, msg, userData, false);
  } else {
    bot.sendMessage(chatId, "⚠️ Aún no has terminado tu configuración. Escribe /start para comenzar paso a paso.");
  }
});

// ==========================================
// QUIZZ NOCTURNO Y RUTINAS AUTOMÁTICAS
// ==========================================
bot.onText(/\/probar_quizz/, (msg) => {
  enviarQuizzNocturno(msg.chat.id);
});

function enviarQuizzNocturno(chatId) {
  bot.sendMessage(chatId,
    "🌙 <b>CHECK-IN NOCTURNO KAIROS AI</b>\n\n" +
    "¡Terminó el día! Para actualizar tu <b>Contador de Rendimiento</b>, marca cómo te fue hoy con tus bloques prioritarios:",
    {
      parse_mode: 'HTML',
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

cron.schedule('30 7 * * *', async () => {
  const usuarios = await getAllUsers();
  for (const u of usuarios) {
    if (u.chat_id) {
      bot.sendMessage(u.chat_id,
        "☀️ <b>¡Buenos días! Es hora de ganar el día con KAIROS AI</b> ⚡\n\n" +
        "🎯 <b>Recuerda tu Matriz de Prioridades:</b>\n" +
        `${u.prioridades_texto}\n\n` +
        "📅 <b>¿Deseas agendar o hacer alguna edición en tu calendario de hoy?</b> Escríbeme o usa /plantilla.",
        { parse_mode: 'HTML' }
      );
    }
  }
}, { timezone: "America/Lima" });

cron.schedule('0 21 * * *', async () => {
  const usuarios = await getAllUsers();
  for (const u of usuarios) {
    if (u.chat_id) {
      enviarQuizzNocturno(u.chat_id);
    }
  }
}, { timezone: "America/Lima" });