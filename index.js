const TelegramBot = require('node-telegram-bot-api');
const cron = require('node-cron');
const { manejarMensaje, eventosPendientes, activarModoPausa, ejecutarAnalisisBuffer } = require('./handler');
const { getUser, saveUser, getAllUsers, registrarLogro, actualizarMemoria } = require('./firebase');
const { agendarEvento, leerCalendarioDia } = require('./calendar');

const token = process.env.TELEGRAM_TOKEN;
const bot = new TelegramBot(token, { polling: true });

// 🔗 TUS 2 LINKS DE YOUTUBE (Mantén tu segundo link en la línea 11):
const LINK_TUTORIAL_CALENDAR = "https://youtu.be/J2-Sp8YdWuY?si=xlhlX7AbZgzZE5NM";
const LINK_TUTORIAL_GEMINI = "https://aistudio.google.com/app/apikey";
const BOT_SERVICE_EMAIL = "firebase-adminsdk-fbsvc@kairos-ai-c1f51.iam.gserviceaccount.com";

console.log("🤖 KAIROS AI Iniciando...");

bot.setMyCommands([
  { command: 'mi_dia', description: '☀️ Ver mi calendario de hoy y editar' },
  { command: 'probar_quizz', description: '🌙 Revisión nocturna de mi calendario de hoy' },
  { command: 'pausa', description: '⏸️ Acumular varios audios/fotos antes de analizar' },
  { command: 'procesar', description: '🚀 Analizar todo lo acumulado de golpe' },
  { command: 'plantilla', description: '📋 Abrir cuadro editor para crear evento' },
  { command: 'prioridades', description: '🎯 Ver o editar mis prioridades' },
  { command: 'start', description: '⚙️ Reiniciar configuración de cuenta' }
]);

const estadoRegistro = new Map(); 
const borradoresPrioridades = new Map();
const borradoresEventos = new Map();
const campoEditando = new Map();

// =========================================================================
// 🔒 COMANDOS SECRETOS EXCLUSIVOS PARA TI (NO APARECEN EN EL MENÚ PÚBLICO)
// =========================================================================

bot.onText(/\/heldyn/, async (msg) => {
  const chatId = msg.chat.id;
  const perfilMaestroBenjamin = 
    `🥇 Prioridad 1 (Misión Beca - Universidad - No Negociable Diario): Mantener notas sobresalientes en Ing. de Sistemas y prepararme con anticipación para las evaluaciones continuas cada 4 semanas (bloques de 45-60 min).\n` +
    `🥈 Prioridad 2 (Físico, Aseo y Confianza - No Negociable Diario): Bajar de 88kg con déficit sostenible (cero calorías líquidas, caminar/entrenar 30-45 min diarios), mantener corte de pelo limpio, aseo impecable y postura segura para elevar mi confianza personal y social.\n` +
    `🥉 Prioridad 3 (Emprendimiento FLUXIA - 3 bloques por semana): Avanzar mi agencia de automatización con IA (fluxiaperu.com) y prospección B2B sin descuidar la beca.\n` +
    `🏅 Prioridad 4 (Heldyn Audio - Bloques de fin de semana): Crear contenido para mi canal de YouTube (1.44K+ suscriptores, videos de 50K-76K vistas) y mejorar mi web comparadora de IEMs.\n` +
    `🎬 Prioridad 5 (Inglés por Inmersión - 0 min extra de agenda): Consumir series, videos y entretenimiento en inglés con subtítulos en inglés.\n` +
    `💼 Prioridad 6 (Portafolio Profesional y LinkedIn - Domingos): Documentar y publicar 1 avance semanal de lo que ya construyo (Fluxia, Heldyn Audio, bots con IA).\n\n` +
    `⚠️ REGLA ESPECIAL DEL ENTRENADOR PERSONAL PARA ESTE USUARIO: Si este usuario pone excusas, procrastina, dice que "no ve cambios en el espejo" o minimiza sus logros diciendo que "solo usó IA", confróntalo directo. Recuérdale que ya construyó Heldyn Audio y Fluxia en 1er ciclo, que su Porqué Principal es ganar la BECA (#1) y transformar su FÍSICO y CONFIANZA (#2), y exígele cumplir solo su Piso Mínimo de hoy sin caer en la trampa del "Todo o Nada".`;

  await saveUser(chatId, {
    prioridades_texto: perfilMaestroBenjamin,
    registrado: true,
    resumen_memoria: "Modo Personal Maestro activo: Foco #1 Beca U, #2 Físico/Confianza (88kg), #3 Fluxia, #4 Heldyn Audio, #5 Inglés pasivo, #6 LinkedIn."
  });
  estadoRegistro.delete(chatId);
  campoEditando.delete(chatId);

  bot.sendMessage(chatId, "🔒 <b>Modo Personal Maestro Activado.</b>\nTus 6 niveles, tu detector de excusas y tu ancla de realidad ya están cargados en tu perfil privado de Firebase.", { parse_mode: 'HTML' });
});

bot.onText(/\/demo/, async (msg) => {
  const chatId = msg.chat.id;
  const perfilDemoClase = 
    `🥇 Prioridad 1 (Urgente/Estudios): Aprobar las evaluaciones continuas cada 4 semanas (Cálculo, Programación e Introducción a Ing. de Sistemas).\n` +
    `🥈 Prioridad 2 (Salud/Hábitos): Dormir 7 horas diarias y hacer 40 minutos de deporte 4 veces por semana.\n` +
    `🥉 Prioridad 3 (Personal/Otros): Avanzar proyectos de programación y practicar inglés.\n` +
    `⏰ Horario ocupado: Clases de universidad por la mañana.\n` +
    `⏳ Problema de tiempo: Procrastinación con el celular después de almorzar.`;

  await saveUser(chatId, {
    prioridades_texto: perfilDemoClase,
    registrado: true,
    historial_activo: [],
    resumen_memoria: "Estudiante de 1er ciclo de Ingeniería de Sistemas enfocado en aprobar sus evaluaciones continuas."
  });
  estadoRegistro.delete(chatId);
  campoEditando.delete(chatId);

  bot.sendMessage(chatId, "🎓 <b>Modo Exposición Universitaria Activado.</b>\nTu perfil y tu historial quedaron limpios con datos académicos de ejemplo para mostrar en clase. (Cuando termines de exponer, escribe /heldyn para volver a tu modo personal).", { parse_mode: 'HTML' });
});

// ==========================================
// COMANDOS DEL MODO 2 (/pausa y /procesar)
// ==========================================
bot.onText(/\/pausa/, (msg) => {
  activarModoPausa(bot, msg.chat.id);
});

bot.onText(/\/procesar/, async (msg) => {
  const chatId = msg.chat.id;
  const userData = await getUser(chatId);
  if (!userData || !userData.registrado) {
    return bot.sendMessage(chatId, "⚠️ Primero debes configurarte con /start");
  }
  await ejecutarAnalisisBuffer(bot, chatId, userData);
});

// ==========================================
// CUADRO EDITOR INTERACTIVO DE PRIORIDADES
// ==========================================
function obtenerTextoCuadroPrioridades(datos) {
  return (
    `🎯 <b>CUADRO EDITOR DE PRIORIDADES</b>\n` +
    `<i>Toca cualquier botón de abajo para rellenar ese campo, o simplemente envíame un audio/texto libre con tus metas:</i>\n\n` +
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
    `<i>Toca los botones de abajo para llenar cada dato y luego dale a Enviar (o mándame un audio directo):</i>\n\n` +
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
// COMANDOS PÚBLICOS PRINCIPALES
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

  // --- BOTÓN DEL MODO 2: PROCESAR TODA LA COLA ACUMULADA ---
  if (data === 'PROCESAR_COLA_MANUAL') {
    await bot.answerCallbackQuery(query.id, { text: "Analizando todo el paquete..." });
    const userData = await getUser(chatId);
    if (!userData || !userData.registrado) {
      return bot.sendMessage(chatId, "⚠️ Primero debes configurarte con /start");
    }
    await ejecutarAnalisisBuffer(bot, chatId, userData);
    return;
  }

  // --- BOTÓN PARA CONFIRMAR Y GUARDAR 1 O VARIOS EVENTOS EN GOOGLE CALENDAR ---
  if (data === 'CONFIRMAR_EVENTO_IA') {
    await bot.answerCallbackQuery(query.id, { text: "Conectando con Google Calendar..." });
    const pendientes = eventosPendientes.get(chatId);
    if (!pendientes) {
      return bot.sendMessage(chatId, "⚠️ Estos eventos ya fueron procesados o expiraron.");
    }

    const listaEventos = Array.isArray(pendientes) ? pendientes : [pendientes];
    await bot.sendMessage(chatId, `⏳ <i>Guardando ${listaEventos.length} evento(s) en tu Google Calendar...</i>`, { parse_mode: 'HTML' });
    const userData = await getUser(chatId);

    let exitos = 0;
    let nombresAgendados = [];
    let ultimoError = "";

    for (const ev of listaEventos) {
      const resultado = await agendarEvento(userData.calendar_email, ev);
      if (resultado.exito) {
        exitos++;
        nombresAgendados.push(`• <b>${ev.titulo}</b> (${ev.color || 'Verde menta'})`);
      } else {
        ultimoError = resultado.error;
      }
    }

    if (exitos > 0) {
      eventosPendientes.delete(chatId);
      await bot.sendMessage(chatId, 
        `🎉 <b>¡${exitos} Evento(s) agendado(s) exitosamente en tu Google Calendar!</b>\n\n` +
        `${nombresAgendados.join('\n')}\n\n` +
        `✅ <i>Ya puedes verlos reflejados en tu aplicación de Google Calendar.</i>`, 
        { parse_mode: 'HTML' }
      );
    } else {
      await bot.sendMessage(chatId, 
        `❌ <b>Error al guardar en Google Calendar:</b> ${ultimoError}\n\n` +
        `<i>Verifica que compartiste tu calendario con <code>${BOT_SERVICE_EMAIL}</code> con el permiso "Realizar cambios y consultar todos los detalles".</i>`, 
        { parse_mode: 'HTML' }
      );
    }
    return;
  }

  if (data === 'CANCELAR_EVENTO_IA') {
    eventosPendientes.delete(chatId);
    await bot.answerCallbackQuery(query.id, { text: "Cancelado" });
    await bot.sendMessage(chatId, "❌ Agendamiento cancelado. Mándame un audio o texto si deseas cambiar los horarios.");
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
      "• Envíame una <b>nota de voz</b>, un <b>texto libre</b> o una <b>foto</b> de tu horario.\n" +
      "• Usa /pausa si quieres enviarme varios archivos juntos antes de que analice.\n" +
      "• O toca el botón de abajo (o /plantilla) para abrir el <b>Cuadro Editor de Eventos</b>.",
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
      manejarMensaje(bot, { chat: { id: chatId }, text: textoEstructurado }, userData, true);
    } else {
      bot.sendMessage(chatId, "⚠️ Primero completa tu registro con /start");
    }
    return;
  }

  // --- BOTONES DEL QUIZZ NOCTURNO PERSONALIZADO CON GUARDADO EN MEMORIA ---
  if (data.startsWith('QUIZZ_')) {
    const resultado = data.replace('QUIZZ_', '');
    const metricas = await registrarLogro(chatId, resultado);
    const userData = await getUser(chatId);
    const agendaHoy = (userData && userData.calendar_email)
      ? await leerCalendarioDia(userData.calendar_email)
      : "Sin eventos registrados hoy";

    await bot.answerCallbackQuery(query.id, { text: "¡Revisión guardada en Firebase!" });

    if (metricas) {
      const resumenRevision = 
        `📊 <b>Revisión Nocturna Guardada en Firebase</b>\n` +
        `✅ Días al 100%: <b>${metricas.cumplidos}</b> | ⚠️ Parciales: <b>${metricas.parciales}</b> | ❌ Pendientes: <b>${metricas.fallidos}</b>\n\n` +
        `💬 <b>Cuéntame por audio o texto:</b> ¿Qué bloque de hoy te faltó o quieres mover para mañana? (Ya dejé tus eventos de hoy cargados en mi memoria para reprogramarlos al toque).`;

      await bot.sendMessage(chatId, resumenRevision, { parse_mode: 'HTML' });

      // Guardamos en el historial de Firebase los eventos de hoy y cómo le fue para que la IA lo sepa si el usuario le habla después
      const textoPlanoEventos = agendaHoy.replace(/<[^>]*>/g, '');
      await actualizarMemoria(
        chatId,
        `[Check-in Nocturno del Estudiante: ${resultado}] Eventos que tenía hoy en Calendar:\n${textoPlanoEventos}`,
        "Revisión nocturna registrada. Quedo atento por si deseas reprogramar algún bloque pendiente para mañana."
      );
    }
  }
});

// ==========================================
// ESCUCHAR MENSAJES (TEXTO, NOTAS DE VOZ, AUDIOS Y FOTOS)
// ==========================================
bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const texto = msg.text;
  const tieneMultimedia = Boolean(msg.voice || msg.audio || msg.photo);
  
  if (texto && texto.startsWith('/')) return;
  if (!texto && !tieneMultimedia) return;

  if (texto && campoEditando.has(chatId)) {
    const edicion = campoEditando.get(chatId);
    campoEditando.delete(chatId);

    if (edicion.tipo === 'PRIORIDAD') {
      const datos = borradoresPrioridades.get(chatId) || {};
      datos[edicion.campo] = texto.trim();
      borradoresPrioridades.set(chatId, datos);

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

      const sent = await bot.sendMessage(chatId, obtenerTextoCuadroEvento(ev), {
        parse_mode: 'HTML',
        reply_markup: obtenerTecladoEvento()
      });
      ev.messageId = sent.message_id;
      return;
    }
  }

  const estadoActual = estadoRegistro.get(chatId);

  if (estadoActual === 'ESPERANDO_CORREO' && texto) {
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

  if (estadoActual === 'CONFIRMAR_CALENDAR' && texto) {
    estadoRegistro.set(chatId, 'ESPERANDO_API_KEY');
    bot.sendMessage(chatId,
      "🔑 <b>PASO 3 de 4: Conecta tu IA Gratuita (Gemini)</b>\n\n" +
      `🎥 <b>Tutorial de cómo crear tu clave en Google AI Studio:</b>\n${LINK_TUTORIAL_GEMINI}\n\n` +
      "👇 <b>Escribe o pega tu API Key de Gemini ahora:</b>",
      { parse_mode: 'HTML' }
    );
    return;
  }

  if (estadoActual === 'ESPERANDO_API_KEY' && texto) {
    if (texto.trim().length < 15) {
      return bot.sendMessage(chatId, "⚠️ Eso no parece una API Key válida de Google AI Studio. Por favor pega tu llave larga aquí:");
    }
    await saveUser(chatId, { gemini_api_key: texto.trim() });
    estadoRegistro.set(chatId, 'ESPERANDO_DESAFIOS');
    
    await bot.sendMessage(chatId, "✅ <b>¡API Key guardada con éxito!</b>\n\n<b>PASO 4 de 4:</b> Ahora arma tus prioridades en el cuadro interactivo de abajo (o envíalas en un solo texto):", { parse_mode: 'HTML' });
    await abrirCuadroPrioridades(chatId);
    return;
  }

  if (estadoActual === 'ESPERANDO_DESAFIOS' && texto) {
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
      "Ya puedes enviarme <b>notas de voz</b>, <b>textos</b> o <b>fotos</b> de lo que quieres agendar, o tocar el botón de abajo para abrir el <b>Cuadro Editor de Eventos</b>:",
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

// =========================================================================
// ☀️ REPORTE MATUTINO Y 🌙 QUIZZ NOCTURNO CONECTADOS A GOOGLE CALENDAR REAL
// =========================================================================

async function enviarResumenMatutino(chatId) {
  const userData = await getUser(chatId);
  if (!userData || !userData.registrado) {
    return bot.sendMessage(chatId, "⚠️ Primero debes configurarte con /start");
  }

  const agendaHoy = userData.calendar_email 
    ? await leerCalendarioDia(userData.calendar_email)
    : "Sin calendario conectado.";

  const mensajeManana = 
    `☀️ <b>¡BUENOS DÍAS! REPORTE TÁCTICO DE HOY</b> ⚡\n\n` +
    `📅 <b>Tus bloques agendados para HOY en Google Calendar:</b>\n` +
    `${agendaHoy}\n\n` +
    `🎯 <b>Tu Matriz de Enfoque:</b>\n` +
    `${userData.prioridades_texto}\n\n` +
    `🎙️ <b>¿Harás algún cambio hoy o quieres agregar bloques de estudio/entrenamiento en tus horas libres?</b> Mándame un audio o texto.`;

  await bot.sendMessage(chatId, mensajeManana, { parse_mode: 'HTML' });
  await actualizarMemoria(
    chatId,
    "[Sistema Matutino]",
    `Agenda de hoy mostrada al estudiante:\n${agendaHoy.replace(/<[^>]*>/g, '')}`
  );
}

async function enviarQuizzNocturno(chatId) {
  const userData = await getUser(chatId);
  if (!userData || !userData.registrado) {
    return bot.sendMessage(chatId, "⚠️ Primero debes configurarte con /start");
  }

  const agendaHoy = userData.calendar_email 
    ? await leerCalendarioDia(userData.calendar_email)
    : "Sin calendario conectado.";

  await bot.sendMessage(
    chatId,
    `🌙 <b>REVISIÓN NOCTURNA DE TU CALENDARIO DE HOY</b>\n\n` +
    `📅 <b>Esto es lo que tenías agendado para hoy:</b>\n` +
    `${agendaHoy}\n\n` +
    `🎯 <b>¿Cómo cerraste los bloques de tu agenda de hoy?</b>`,
    {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: "✅ Cumplí todos los bloques de hoy", callback_data: "QUIZZ_CUMPLIDO" }],
          [{ text: "⚠️ Cumplí parcial (reprogramar pendientes)", callback_data: "QUIZZ_PARCIAL" }],
          [{ text: "❌ Hoy tuve imprevistos / No cumplí", callback_data: "QUIZZ_FALLIDO" }]
        ]
      }
    }
  );
}

// Comandos para que puedas probar ambos en vivo cuando quieras (/mi_dia y /probar_quizz)
bot.onText(/\/mi_dia/, (msg) => {
  enviarResumenMatutino(msg.chat.id);
});

bot.onText(/\/probar_quizz/, (msg) => {
  enviarQuizzNocturno(msg.chat.id);
});

// 1. Aviso automático de la mañana (7:30 AM hora Perú)
cron.schedule('30 7 * * *', async () => {
  const usuarios = await getAllUsers();
  for (const u of usuarios) {
    if (u.chat_id) {
      await enviarResumenMatutino(u.chat_id);
    }
  }
}, { timezone: "America/Lima" });

// 2. Revisión nocturna automática (9:00 PM / 21:00 hora Perú)
cron.schedule('0 21 * * *', async () => {
  const usuarios = await getAllUsers();
  for (const u of usuarios) {
    if (u.chat_id) {
      await enviarQuizzNocturno(u.chat_id);
    }
  }
}, { timezone: "America/Lima" });