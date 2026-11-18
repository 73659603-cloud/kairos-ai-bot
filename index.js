const TelegramBot = require('node-telegram-bot-api');
const cron = require('node-cron');
const { manejarMensaje, eventosPendientes, activarModoPausa, ejecutarAnalisisBuffer } = require('./handler');
const { getUser, saveUser, getAllUsers, registrarLogro, actualizarMemoria, limpiarUsuariosInactivos } = require('./firebase');
const { agendarEvento, leerCalendarioDia } = require('./calendar');

const token = process.env.TELEGRAM_TOKEN;
const bot = new TelegramBot(token, { polling: true });

// 🔗 TUS 2 LINKS DE TUTORIALES:
const LINK_TUTORIAL_CALENDAR = "https://youtu.be/J2-Sp8YdWuY?si=xlhlX7AbZgzZE5NM";
const LINK_TUTORIAL_GEMINI = "https://youtu.be/pChPDe87ltw?si=iLv4fC2iukN6jxsi";
const BOT_SERVICE_EMAIL = "firebase-adminsdk-fbsvc@kairos-ai-c1f51.iam.gserviceaccount.com";

console.log("🤖 KAIROS AI Iniciando...");

bot.setMyCommands([
  { command: 'mi_dia', description: '☀️ Agenda de hoy' },
  { command: 'progreso', description: '📊 Tablero de progreso' },
  { command: 'pausa', description: '⏸️ Modo pausa (acumular mensajes)' },
  { command: 'procesar', description: '🚀 Procesar mensajes en pausa' },
  { command: 'prioridades', description: '🎯 Mis prioridades' },
  { command: 'guia', description: '📘 Guía de uso' },
  { command: 'probar_quizz', description: '🌙 Cierre de jornada' },
  { command: 'start', description: '⚙️ Cuenta y conexión' }
]);

const estadoRegistro = new Map(); 
const borradoresPrioridades = new Map();
const campoEditando = new Map();

// =========================================================================
// 🔒 COMANDOS SECRETOS EXCLUSIVOS PARA TI (NO APARECEN EN EL MENÚ PÚBLICO)
// =========================================================================

bot.onText(/\/heldyn/, async (msg) => {
  const chatId = msg.chat.id;
  const perfilMaestroBenjamin = 
    `🥇 <b>1. Misión Beca (U):</b> Notas sobresalientes y evaluaciones cada 4 semanas (bloques de 45-60 min).\n\n` +
    `🥈 <b>2. Físico y Confianza:</b> Bajar de 88kg (~1,950 kcal/día, alta proteína, 0 calorías líquidas, 3L agua, entrenar 30-45 min) y cuidado personal impecable.\n\n` +
    `🥉 <b>3. Fluxia:</b> Agencia B2B fluxiaperu.com (3 bloques/semana).\n\n` +
    `🏅 <b>4. Heldyn Audio:</b> YouTube y web IEMs (fines de semana).\n\n` +
    `🎬 <b>5. Inglés:</b> Inmersión pasiva en series/videos.\n\n` +
    `💼 <b>6. Portafolio y LinkedIn:</b> 1 publicación cada domingo.\n\n` +
    `⚠️ REGLA ESPECIAL DEL ENTRENADOR PERSONAL PARA ESTE USUARIO: 1) Lleva en la etiqueta [MEMORIA: ...] su CONTADOR DIARIO DE DÉFICIT (~1,950 kcal y 3L de agua) separando cada dato con " | " (ej. Peso: 88kg | Meta: 1950 kcal y 3L agua | Hoy: 280 kcal | Almuerzo: 12:35pm). 2) Registra con honestidad en [PROGRESO_JSON:{...}] sus bloques de estudio, minutos de ejercicio, hábitos cumplidos y también sus RETROCESOS cuando falle. 3) Si se desanima o cae en el "Todo o Nada", confróntalo con sus métricas reales de Firebase, recuérdale que construyó Heldyn Audio y Fluxia en 1er ciclo y que su foco es la BECA (#1) y su FÍSICO (#2).`;

  await saveUser(chatId, {
    prioridades_texto: perfilMaestroBenjamin,
    registrado: true,
    resumen_memoria: "Peso inicial: 88 kg | Meta diaria: ~1,950 kcal y 3L agua | Consumo hoy: 0 kcal | Foco #1: Beca U | Foco #2: Físico y Confianza"
  });
  estadoRegistro.delete(chatId);
  campoEditando.delete(chatId);

  bot.sendMessage(
    chatId,
    "🔒 <b>Modo Personal Activado</b>\n─────────────────\n\n• Matriz de 6 niveles cargada.\n• Meta diaria: ~1,950 kcal y 3L agua.\n• Métricas honestas activas.",
    { parse_mode: 'HTML' }
  );
});

bot.onText(/\/demo/, async (msg) => {
  const chatId = msg.chat.id;
  const perfilDemoClase = 
    `🥇 <b>Prioridad 1 (Estudios):</b> Evaluaciones continuas cada 4 semanas.\n\n` +
    `🥈 <b>Prioridad 2 (Salud):</b> Dormir 7h y entrenar 40 min.\n\n` +
    `🥉 <b>Prioridad 3 (Proyectos):</b> Práctica de programación e inglés.\n\n` +
    `⏰ <b>Horario fijo:</b> Clases en la mañana.\n\n` +
    `⏳ <b>Obstáculo:</b> Procrastinación en la tarde.`;

  await saveUser(chatId, {
    prioridades_texto: perfilDemoClase,
    registrado: true,
    historial_activo: [],
    resumen_memoria: "Perfil: Estudiante Ing. de Sistemas | Meta: Aprobar evaluaciones continuas"
  });
  estadoRegistro.delete(chatId);
  campoEditando.delete(chatId);

  bot.sendMessage(chatId, "🎓 <b>Modo Exposición Activado</b>\nPerfil académico estándar cargado.", { parse_mode: 'HTML' });
});

// ==========================================
// COMANDO /progreso (LIMPIO, CORTO Y ORDENADO PARA CELULAR)
// ==========================================
async function enviarTableroProgreso(chatId) {
  const userData = await getUser(chatId);
  if (!userData || !userData.registrado) {
    return bot.sendMessage(chatId, "⚠️ Usa /start para configurar tu cuenta.");
  }

  const m = userData.metricas_rendimiento || {};
  const cumplidos = m.cumplidos || 0;
  const parciales = m.parciales || 0;
  const fallidos = m.fallidos || 0;
  const bloquesEstudio = m.bloques_estudio || 0;
  const minEjercicio = m.minutos_ejercicio || 0;
  const diasHabitos = m.dias_habitos_ok || 0;
  const retrocesos = m.retrocesos || 0;

  const puntosPositivos = (cumplidos * 2) + parciales + bloquesEstudio + diasHabitos + (minEjercicio > 0 ? Math.ceil(minEjercicio / 30) : 0);
  const totalEventos = puntosPositivos + retrocesos;
  const porcentaje = totalEventos > 0 ? Math.round((puntosPositivos / totalEventos) * 100) : 100;

  const bloquesLlenos = Math.max(0, Math.min(10, Math.round(porcentaje / 10)));
  const barraVisual = "█".repeat(bloquesLlenos) + "░".repeat(10 - bloquesLlenos);

  const lineaPeso = m.peso_actual ? `\n⚖️ <b>Peso actual:</b> ${m.peso_actual} kg` : "";

  // Formateamos la bitácora en viñetas verticales limpias en vez de un párrafo pegado con "|"
  const bitacoraCruda = userData.resumen_memoria || "Sin registros hoy.";
  const bitacoraEnLista = bitacoraCruda
    .split("|")
    .map(item => `• ${item.trim()}`)
    .join("\n");

  const textoProgreso = 
    `📊 <b>PROGRESO Y CONSISTENCIA</b>\n` +
    `─────────────────\n\n` +
    `📈 <b>Consistencia:</b> <code>[${barraVisual}]</code> <b>${porcentaje}%</b>\n\n` +
    `✅ <b>Días al 100%:</b> ${cumplidos}\n` +
    `⚠️ <b>Días parciales:</b> ${parciales}\n` +
    `❌ <b>Días fallidos:</b> ${fallidos}\n\n` +
    `─────────────────\n\n` +
    `📚 <b>Bloques cumplidos:</b> ${bloquesEstudio}\n` +
    `🏋️ <b>Ejercicio total:</b> ${minEjercicio} min\n` +
    `💧 <b>Días de hábitos:</b> ${diasHabitos}\n` +
    `🔻 <b>Retrocesos:</b> ${retrocesos}${lineaPeso}\n\n` +
    `─────────────────\n\n` +
    `📝 <b>Bitácora activa:</b>\n` +
    `${bitacoraEnLista}`;

  bot.sendMessage(chatId, textoProgreso, { parse_mode: 'HTML' });
}

bot.onText(/\/progreso/, (msg) => {
  enviarTableroProgreso(msg.chat.id);
});

// ==========================================
// COMANDO /guia (LIMPIO Y ESPACIADO)
// ==========================================
function enviarGuiaUso(chatId) {
  const textoGuia = 
    `📘 <b>GUÍA RÁPIDA — KAIROS AI</b>\n` +
    `─────────────────\n\n` +
    `🎙️ <b>1. Organizar tu día</b>\n` +
    `Envía un audio, texto o imagen con tus pendientes. Analizaré tu Calendar para armar tu horario.\n\n` +
    `📅 <b>2. Agendar bloques</b>\n` +
    `• <b>Rápido:</b> Indica actividad y hora.\n` +
    `• <b>Detallado:</b> Indica título, día, hora, aviso, color y descripción.\n\n` +
    `🎨 <b>3. Colores oficiales</b>\n` +
    `• Tomate (Rojo) • Mandarina (Naranja)\n` +
    `• Plátano (Amarillo) • Salvia (Menta)\n` +
    `• Albahaca (Verde) • Pavo real (Celeste)\n` +
    `• Arándano (Azul) • Lavanda (Lila)\n` +
    `• Uva (Morado) • Flamenco (Rosa)\n` +
    `• Grafito (Gris)\n\n` +
    `✏️ <b>4. Editar o eliminar</b>\n` +
    `Pídeme mover horarios, cambiar detalles o borrar eventos.\n\n` +
    `📊 <b>5. Métricas (/progreso)</b>\n` +
    `Indícame tus avances o retrocesos para mantener tu estadística al día.`;

  bot.sendMessage(chatId, textoGuia, { parse_mode: 'HTML' });
}

bot.onText(/\/guia/, (msg) => {
  enviarGuiaUso(msg.chat.id);
});

// ==========================================
// COMANDOS DE PAUSA Y PROCESAMIENTO
// ==========================================
bot.onText(/\/pausa/, (msg) => {
  activarModoPausa(bot, msg.chat.id);
});

bot.onText(/\/procesar/, async (msg) => {
  const chatId = msg.chat.id;
  const userData = await getUser(chatId);
  if (!userData || !userData.registrado) {
    return bot.sendMessage(chatId, "⚠️ Usa /start para configurar tu cuenta.");
  }
  await ejecutarAnalisisBuffer(bot, chatId, userData);
});

// ==========================================
// CUADRO EDITOR DE PRIORIDADES
// ==========================================
function obtenerTextoCuadroPrioridades(datos) {
  return (
    `🎯 <b>EDITAR PRIORIDADES</b>\n` +
    `─────────────────\n\n` +
    `🥇 <b>Prioridad 1:</b> ${datos.p1 || '<i>(Vacío)</i>'}\n\n` +
    `🥈 <b>Prioridad 2:</b> ${datos.p2 || '<i>(Vacío)</i>'}\n\n` +
    `🥉 <b>Prioridad 3:</b> ${datos.p3 || '<i>(Vacío)</i>'}\n\n` +
    `⏰ <b>Horario fijo:</b> ${datos.horario || '<i>(Vacío)</i>'}\n\n` +
    `⏳ <b>Obstáculo:</b> ${datos.problema || '<i>(Vacío)</i>'}`
  );
}

function obtenerTecladoPrioridades() {
  return {
    inline_keyboard: [
      [
        { text: "🥇 Prioridad 1", callback_data: "PRIO_CAMPO_p1" },
        { text: "🥈 Prioridad 2", callback_data: "PRIO_CAMPO_p2" }
      ],
      [
        { text: "🥉 Prioridad 3", callback_data: "PRIO_CAMPO_p3" },
        { text: "⏰ Horario Fijo", callback_data: "PRIO_CAMPO_horario" }
      ],
      [
        { text: "⏳ Obstáculo", callback_data: "PRIO_CAMPO_problema" }
      ],
      [
        { text: "✅ Guardar Prioridades", callback_data: "PRIO_GUARDAR" }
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

bot.onText(/\/prioridades/, async (msg) => {
  const chatId = msg.chat.id;
  const userData = await getUser(chatId);
  if (!userData || !userData.registrado) {
    return bot.sendMessage(chatId, "⚠️ Usa /start para configurar tu cuenta.");
  }
  const prioridadesLimpias = (userData.prioridades_texto || '').split('⚠️ REGLA ESPECIAL')[0].trim();
  await bot.sendMessage(
    chatId,
    `🎯 <b>MATRIZ ACTUAL</b>\n─────────────────\n\n${prioridadesLimpias}`,
    {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: "✏️ Modificar Prioridades", callback_data: "ABRIR_EDITOR_PRIO" }]
        ]
      }
    }
  );
});

// ==========================================
// COMANDO /start BLINDADO (NO PIERDE TU CUENTA SI BORRAS EL CHAT)
// ==========================================
function iniciarFlujoRegistro(chatId) {
  campoEditando.delete(chatId);
  saveUser(chatId, { chat_id: chatId, registrado: false });
  estadoRegistro.set(chatId, 'ESPERANDO_CORREO');
  
  bot.sendMessage(
    chatId, 
    "⚡ <b>KAIROS AI — Configuración</b>\n─────────────────\n\n" +
    "<b>PASO 1 de 4:</b> Ingresa tu correo de <b>Google Calendar</b>:", 
    { parse_mode: 'HTML' }
  );
}

bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;
  const userData = await getUser(chatId);

  // Si el usuario ya estaba registrado y solo borró/limpió el chat, mantenemos su sesión intacta
  if (userData && userData.registrado) {
    estadoRegistro.delete(chatId);
    campoEditando.delete(chatId);
    return bot.sendMessage(
      chatId,
      "⚡ <b>KAIROS AI — Sesión Activa</b>\n─────────────────\n\n" +
      "Tu Google Calendar, tu API Key y tu memoria siguen conectados.\n\n" +
      "Envíame un audio, texto o imagen directamente.",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "🔄 Reconfigurar correo o API Key", callback_data: "REINICIAR_CUENTA_CERO" }]
          ]
        }
      }
    );
  }

  iniciarFlujoRegistro(chatId);
});

// ==========================================
// MANEJADOR DE BOTONES INTERACTIVOS
// ==========================================
bot.on('callback_query', async (query) => {
  const chatId = query.message.chat.id;
  const data = query.data;

  if (data === 'REINICIAR_CUENTA_CERO') {
    await bot.answerCallbackQuery(query.id);
    iniciarFlujoRegistro(chatId);
    return;
  }

  if (data === 'ABRIR_EDITOR_PRIO') {
    await bot.answerCallbackQuery(query.id);
    abrirCuadroPrioridades(chatId);
    return;
  }

  if (data === 'PROCESAR_COLA_MANUAL' || data === 'REINTENTAR_ANALISIS_IA') {
    await bot.answerCallbackQuery(query.id, { text: "Procesando..." });
    const userData = await getUser(chatId);
    if (!userData || !userData.registrado) {
      return bot.sendMessage(chatId, "⚠️ Usa /start para configurar tu cuenta.");
    }
    await ejecutarAnalisisBuffer(bot, chatId, userData);
    return;
  }

  if (data === 'ABRIR_GUIA') {
    await bot.answerCallbackQuery(query.id);
    enviarGuiaUso(chatId);
    return;
  }

  if (data === 'AJUSTAR_EVENTO_IA') {
    await bot.answerCallbackQuery(query.id);
    await bot.sendMessage(
      chatId,
      "✍️ <b>Ajustar propuesta</b>\nIndica por texto o audio qué horario o detalle deseas cambiar:",
      { parse_mode: 'HTML' }
    );
    return;
  }

  if (data === 'CONFIRMAR_EVENTO_IA') {
    await bot.answerCallbackQuery(query.id, { text: "Actualizando Calendar..." });
    const pendientes = eventosPendientes.get(chatId);
    if (!pendientes) {
      return bot.sendMessage(chatId, "⚠️ Esta propuesta ya fue procesada.");
    }

    const listaEventos = Array.isArray(pendientes) ? pendientes : [pendientes];
    await bot.sendMessage(chatId, `⏳ <i>Aplicando ${listaEventos.length} cambio(s)...</i>`, { parse_mode: 'HTML' });
    const userData = await getUser(chatId);

    let exitos = 0;
    let detalleCambios = [];
    let ultimoError = "";

    for (const ev of listaEventos) {
      const resultado = await agendarEvento(userData.calendar_email, ev);
      if (resultado.exito) {
        exitos++;
        const op = (ev.operacion || 'CREAR').toUpperCase();
        const icono = op === 'ELIMINAR' ? '🗑️' : (op === 'EDITAR' ? '✏️' : '📌');
        detalleCambios.push(`${icono} <b>${ev.titulo}</b>`);
      } else {
        ultimoError = resultado.error;
      }
    }

    if (exitos > 0) {
      eventosPendientes.delete(chatId);
      await bot.sendMessage(
        chatId, 
        `✅ <b>Calendar actualizado (${exitos})</b>\n─────────────────\n\n` +
        `${detalleCambios.join('\n\n')}`, 
        { parse_mode: 'HTML' }
      );
    } else {
      await bot.sendMessage(
        chatId, 
        `❌ <b>Error en Calendar:</b> ${ultimoError}\n\n` +
        `<i>Verifica el permiso de edición para <code>${BOT_SERVICE_EMAIL}</code>.</i>`, 
        { parse_mode: 'HTML' }
      );
    }
    return;
  }

  if (data === 'CANCELAR_EVENTO_IA') {
    eventosPendientes.delete(chatId);
    await bot.answerCallbackQuery(query.id, { text: "Cancelado" });
    await bot.sendMessage(chatId, "❌ Propuesta descartada.");
    return;
  }

  if (data === 'CALENDAR_COMPARTIDO') {
    await bot.answerCallbackQuery(query.id);
    estadoRegistro.set(chatId, 'ESPERANDO_API_KEY');
    campoEditando.delete(chatId);

    await bot.sendMessage(
      chatId,
      "🔑 <b>PASO 3 de 4: API Key de Gemini</b>\n─────────────────\n\n" +
      "Genera tu clave en Google AI Studio y pégala aquí.\n\n" +
      `🎥 <b>Video tutorial:</b>\n${LINK_TUTORIAL_GEMINI}\n\n` +
      "👇 <b>Pega tu API Key:</b>",
      { parse_mode: 'HTML' }
    );
    return;
  }

  if (data.startsWith('PRIO_CAMPO_')) {
    const campo = data.replace('PRIO_CAMPO_', '');
    const nombres = {
      p1: '🥇 Prioridad 1 (Estudios)',
      p2: '🥈 Prioridad 2 (Salud/Hábitos)',
      p3: '🥉 Prioridad 3 (Proyectos)',
      horario: '⏰ Horario fijo ocupado',
      problema: '⏳ Obstáculo principal'
    };
    campoEditando.set(chatId, { tipo: 'PRIORIDAD', campo });
    await bot.answerCallbackQuery(query.id);
    bot.sendMessage(chatId, `✍️ Ingresa <b>${nombres[campo]}</b>:`, { parse_mode: 'HTML' });
    return;
  }

  if (data === 'PRIO_GUARDAR') {
    await bot.answerCallbackQuery(query.id, { text: "Guardando..." });
    const datos = borradoresPrioridades.get(chatId) || {};
    const textoFinal = 
      `🥇 <b>Prioridad 1:</b> ${datos.p1 || 'No definida'}\n\n` +
      `🥈 <b>Prioridad 2:</b> ${datos.p2 || 'No definida'}\n\n` +
      `🥉 <b>Prioridad 3:</b> ${datos.p3 || 'No definida'}\n\n` +
      `⏰ <b>Horario fijo:</b> ${datos.horario || 'No definido'}\n\n` +
      `⏳ <b>Obstáculo:</b> ${datos.problema || 'No definido'}`;

    const usuarioPrevio = await getUser(chatId);
    await saveUser(chatId, { 
      prioridades_texto: textoFinal, 
      registrado: true,
      inicio_semana: (usuarioPrevio && usuarioPrevio.inicio_semana) ? usuarioPrevio.inicio_semana : Date.now(),
      historial_activo: (usuarioPrevio && usuarioPrevio.historial_activo) ? usuarioPrevio.historial_activo : [],
      resumen_memoria: (usuarioPrevio && usuarioPrevio.resumen_memoria) ? usuarioPrevio.resumen_memoria : "Cuenta configurada."
    });

    estadoRegistro.delete(chatId);
    campoEditando.delete(chatId);

    bot.sendMessage(
      chatId, 
      "✅ <b>Configuración Lista</b>\n─────────────────\n\n" +
      "• Envía un <b>audio</b>, <b>texto</b> o <b>imagen</b> para empezar.\n\n" +
      "• Usa /pausa para enviar varios mensajes juntos.\n\n" +
      "• Usa /progreso para ver tus métricas.",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "📘 Ver Guía Rápida", callback_data: "ABRIR_GUIA" }]
          ]
        }
      }
    );
    return;
  }

  // --- BOTONES DEL QUIZZ NOCTURNO ---
  if (data.startsWith('QUIZZ_')) {
    const resultado = data.replace('QUIZZ_', '');
    const metricas = await registrarLogro(chatId, resultado);
    const userData = await getUser(chatId);
    const agendaHoy = (userData && userData.calendar_email)
      ? await leerCalendarioDia(userData.calendar_email)
      : "Sin eventos registrados hoy";

    await bot.answerCallbackQuery(query.id, { text: "Registrado" });

    if (metricas) {
      const textoPlanoEventos = agendaHoy.replace(/<[^>]*>/g, '');
      await actualizarMemoria(
        chatId,
        `[Cierre Nocturno: ${resultado}]\n${textoPlanoEventos}`,
        "Cierre registrado."
      );

      if (resultado === 'CUMPLIDO') {
        return bot.sendMessage(
          chatId,
          `📊 <b>Cierre Registrado</b>\n─────────────────\n\n` +
          `✅ <b>Días al 100%:</b> ${metricas.cumplidos}\n` +
          `⚠️ <b>Parciales:</b> ${metricas.parciales}\n` +
          `❌ <b>Fallidos:</b> ${metricas.fallidos}\n\n` +
          `Jornada cumplida. Usa /progreso para ver tu balance.`,
          { parse_mode: 'HTML' }
        );
      }

      const mensajePausaQuizz = 
        `📊 <b>Cierre Registrado</b>\n─────────────────\n\n` +
        `⏸️ <b>Pausa activada. Te escucho.</b>\n\n` +
        `Indícame por audio o texto qué cumpliste, qué faltó o si tuviste algún retroceso. Al terminar, toca <b>Procesar</b>.`;

      activarModoPausa(bot, chatId, mensajePausaQuizz);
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
  }

  const estadoActual = estadoRegistro.get(chatId);

  if (estadoActual === 'ESPERANDO_CORREO' && texto) {
    await saveUser(chatId, { calendar_email: texto.trim() });
    estadoRegistro.set(chatId, 'CONFIRMAR_CALENDAR');
    
    bot.sendMessage(
      chatId, 
      "📅 <b>PASO 2 de 4: Permiso en Calendar</b>\n─────────────────\n\n" +
      "1️⃣ Copia este correo:\n" +
      `<code>${BOT_SERVICE_EMAIL}</code>\n\n` +
      "2️⃣ En Google Calendar ve a <b>Configuración &gt; Compartido con</b> y agrégalo.\n\n" +
      "3️⃣ Elige el permiso:\n" +
      "🔘 <b>Realizar cambios y consultar todos los detalles</b>\n\n" +
      `🎥 <b>Video tutorial:</b>\n${LINK_TUTORIAL_CALENDAR}`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "✅ Ya compartí mi Calendar", callback_data: "CALENDAR_COMPARTIDO" }]
          ]
        }
      }
    );
    return;
  }

  if (estadoActual === 'CONFIRMAR_CALENDAR' && texto) {
    estadoRegistro.set(chatId, 'ESPERANDO_API_KEY');
    bot.sendMessage(
      chatId,
      "🔑 <b>PASO 3 de 4: API Key de Gemini</b>\n─────────────────\n\n" +
      `🎥 <b>Video tutorial:</b>\n${LINK_TUTORIAL_GEMINI}\n\n` +
      "👇 <b>Pega tu API Key:</b>",
      { parse_mode: 'HTML' }
    );
    return;
  }

  if (estadoActual === 'ESPERANDO_API_KEY' && texto) {
    if (texto.trim().length < 15) {
      return bot.sendMessage(chatId, "⚠️ Clave inválida. Pega tu API Key completa:");
    }
    await saveUser(chatId, { gemini_api_key: texto.trim() });
    estadoRegistro.set(chatId, 'ESPERANDO_DESAFIOS');
    
    await bot.sendMessage(chatId, "✅ <b>API Key guardada.</b>\n\n<b>PASO 4 de 4:</b> Define tus prioridades abajo o escríbelas en un mensaje:", { parse_mode: 'HTML' });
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
      resumen_memoria: "Cuenta configurada."
    });
    estadoRegistro.delete(chatId);
    
    bot.sendMessage(
      chatId, 
      "✅ <b>Configuración Lista</b>\n─────────────────\n\n" +
      "Envía un <b>audio</b>, <b>texto</b> o <b>imagen</b> para organizar tu agenda.",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "📘 Ver Guía Rápida", callback_data: "ABRIR_GUIA" }]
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
    bot.sendMessage(chatId, "⚠️ Usa /start para configurar tu cuenta.");
  }
});

// =========================================================================
// ☀️ REPORTE MATUTINO (6:30 AM), 🌙 QUIZZ NOCTURNO (9:00 PM) Y LIMPIEZA
// =========================================================================

async function enviarResumenMatutino(chatId) {
  try {
    const userData = await getUser(chatId);
    if (!userData || !userData.registrado) return;

    const agendaHoy = userData.calendar_email 
      ? await leerCalendarioDia(userData.calendar_email, false)
      : "Sin calendario conectado.";

    const prioridadesVisibles = (userData.prioridades_texto || '').split('⚠️ REGLA ESPECIAL')[0].trim();

    const mensajeManana = 
      `☀️ <b>AGENDA DEL DÍA</b>\n` +
      `─────────────────\n\n` +
      `${agendaHoy}\n\n` +
      `─────────────────\n\n` +
      `🎯 <b>Enfoque Principal:</b>\n\n` +
      `${prioridadesVisibles}\n\n` +
      `─────────────────\n` +
      `🎙️ <i>Envía un audio o texto si deseas ajustar o planificar tu día.</i>`;

    await bot.sendMessage(chatId, mensajeManana, { parse_mode: 'HTML' });
    await actualizarMemoria(
      chatId,
      "[Reporte Matutino]",
      `Agenda del día:\n${agendaHoy.replace(/<[^>]*>/g, '')}`
    );
  } catch (err) {
    console.error(`Error enviando resumen matutino a ${chatId}:`, err.message);
  }
}

async function enviarQuizzNocturno(chatId) {
  try {
    const userData = await getUser(chatId);
    if (!userData || !userData.registrado) return;

    const agendaHoy = userData.calendar_email 
      ? await leerCalendarioDia(userData.calendar_email, false)
      : "Sin calendario conectado.";

    await bot.sendMessage(
      chatId,
      `🌙 <b>CIERRE DE JORNADA</b>\n` +
      `─────────────────\n\n` +
      `${agendaHoy}\n\n` +
      `─────────────────\n` +
      `🎯 <b>¿Cómo cerraste el día?</b>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "✅ Cumplí todo", callback_data: "QUIZZ_CUMPLIDO" }],
            [{ text: "⚠️ Cumplí parcial", callback_data: "QUIZZ_PARCIAL" }],
            [{ text: "❌ No cumplí", callback_data: "QUIZZ_FALLIDO" }]
          ]
        }
      }
    );
  } catch (err) {
    console.error(`Error enviando quizz nocturno a ${chatId}:`, err.message);
  }
}

bot.onText(/\/mi_dia/, (msg) => {
  enviarResumenMatutino(msg.chat.id);
});

bot.onText(/\/probar_quizz/, (msg) => {
  enviarQuizzNocturno(msg.chat.id);
});

cron.schedule('30 6 * * *', async () => {
  const usuarios = await getAllUsers();
  for (const u of usuarios) {
    if (u.chat_id) {
      await enviarResumenMatutino(u.chat_id);
    }
  }
}, { timezone: "America/Lima" });

cron.schedule('0 21 * * *', async () => {
  const usuarios = await getAllUsers();
  for (const u of usuarios) {
    if (u.chat_id) {
      await enviarQuizzNocturno(u.chat_id);
    }
  }
}, { timezone: "America/Lima" });

cron.schedule('0 3 * * *', async () => {
  await limpiarUsuariosInactivos();
}, { timezone: "America/Lima" });
