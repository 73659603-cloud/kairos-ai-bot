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
  { command: 'mi_dia', description: '☀️ Ver mi agenda de hoy en Calendar' },
  { command: 'progreso', description: '📊 Ver mi balance real de victorias y avances' },
  { command: 'pausa', description: '⏸️ Pausar para explicar mi día o enviar varios archivos' },
  { command: 'procesar', description: '🚀 Procesar todo lo enviado en pausa' },
  { command: 'guia', description: '📘 Guía rápida de todo lo que puedes pedirme' },
  { command: 'prioridades', description: '🎯 Ver o editar mi Matriz de Prioridades' },
  { command: 'probar_quizz', description: '🌙 Iniciar revisión nocturna del día' },
  { command: 'start', description: '⚙️ reiniciar cuenta' }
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
    `🥇 Prioridad 1 (Misión Beca - Universidad - No Negociable Diario): Mantener notas sobresalientes en Ing. de Sistemas y prepararme con anticipación para las evaluaciones continuas cada 4 semanas (bloques de 45-60 min).\n\n` +
    `🥈 Prioridad 2 (Físico, Aseo y Confianza - No Negociable Diario): Bajar de 88kg con déficit sostenible (meta: ~1,950 kcal/día, alta proteína, cero calorías líquidas, 3L de agua, entrenar/caminar 30-45 min diarios), mantener corte de pelo limpio, aseo impecable y postura segura para elevar mi confianza personal y social.\n\n` +
    `🥉 Prioridad 3 (Emprendimiento FLUXIA - 3 bloques por semana): Avanzar mi agencia de automatización con IA (fluxiaperu.com) y prospección B2B sin descuidar la beca.\n\n` +
    `🏅 Prioridad 4 (Heldyn Audio - Bloques de fin de semana): Crear contenido para mi canal de YouTube (1.44K+ suscriptores, videos de 50K-76K vistas) y mejorar mi web comparadora de IEMs.\n\n` +
    `🎬 Prioridad 5 (Inglés por Inmersión - 0 min extra de agenda): Consumir series, videos y entretenimiento en inglés con subtítulos en inglés.\n\n` +
    `💼 Prioridad 6 (Portafolio Profesional y LinkedIn - Domingos): Documentar y publicar 1 avance semanal de lo que ya construyo (Fluxia, Heldyn Audio, bots con IA).\n\n` +
    `⚠️ REGLA ESPECIAL DEL ENTRENADOR PERSONAL PARA ESTE USUARIO: 1) Lleva en la etiqueta [MEMORIA: ...] su CONTADOR DIARIO DE DÉFICIT (~1,950 kcal y 3L de agua) cada vez que consulte o mencione comidas, calculando calorías aproximadas, proteína, cuánto lleva en el día y a qué hora exacta debe hacer su siguiente comida según su Google Calendar de hoy. 2) Registra con honestidad en [PROGRESO_JSON:{...}] tanto sus bloques de estudio, minutos de ejercicio y días de déficit cumplido como sus RETROCESOS cuando falle. 3) Si se desanima, dice que "no ve cambios en el espejo" o minimiza sus logros diciendo que "solo usó IA", confróntalo con sus métricas reales de Firebase, recuérdale que construyó Heldyn Audio y Fluxia en 1er ciclo, que su Porqué es la BECA (#1) y su FÍSICO/CONFIANZA (#2), y que un retroceso no borra su progreso acumulado.`;

  await saveUser(chatId, {
    prioridades_texto: perfilMaestroBenjamin,
    registrado: true,
    resumen_memoria: "Peso inicial: 88kg | Meta diaria: ~1950 kcal (alta proteína, 0 calorías líquidas) y 3L agua | Consumo registrado hoy: 0 kcal | Foco #1: Beca U | Foco #2: Físico y Confianza."
  });
  estadoRegistro.delete(chatId);
  campoEditando.delete(chatId);

  bot.sendMessage(chatId, "🔒 <b>Modo Personal Maestro Activado.</b>\nTus 6 niveles, tu contador diario de déficit (~1,950 kcal / 3L agua) y tu sistema de métricas honestas (avances vs. retrocesos) ya están activos.", { parse_mode: 'HTML' });
});

bot.onText(/\/demo/, async (msg) => {
  const chatId = msg.chat.id;
  const perfilDemoClase = 
    `🥇 Prioridad 1 (Urgente/Estudios): Aprobar las evaluaciones continuas cada 4 semanas (Cálculo, Programación e Introducción a Ing. de Sistemas).\n\n` +
    `🥈 Prioridad 2 (Salud/Hábitos): Dormir 7 horas diarias y hacer 40 minutos de deporte 4 veces por semana.\n\n` +
    `🥉 Prioridad 3 (Personal/Otros): Avanzar proyectos de programación y practicar inglés.\n\n` +
    `⏰ Horario ocupado: Clases de universidad por la mañana.\n\n` +
    `⏳ Problema de tiempo: Procrastinación con el celular después de almorzar.`;

  await saveUser(chatId, {
    prioridades_texto: perfilDemoClase,
    registrado: true,
    historial_activo: [],
    resumen_memoria: "Estudiante de 1er ciclo de Ingeniería de Sistemas enfocado en aprobar sus evaluaciones continuas."
  });
  estadoRegistro.delete(chatId);
  campoEditando.delete(chatId);

  bot.sendMessage(chatId, "🎓 <b>Modo Exposición Activado.</b>\nPerfil académico estándar cargado en limpio.", { parse_mode: 'HTML' });
});

// ==========================================
// COMANDO /progreso (CERO GASTO DE IA - TABLERO HONESTO DE VICTORIAS VS RETROCESOS)
// ==========================================
async function enviarTableroProgreso(chatId) {
  const userData = await getUser(chatId);
  if (!userData || !userData.registrado) {
    return bot.sendMessage(chatId, "⚠️ Primero debes configurarte con /start");
  }

  const m = userData.metricas_rendimiento || {};
  const cumplidos = m.cumplidos || 0;
  const parciales = m.parciales || 0;
  const fallidos = m.fallidos || 0;
  const bloquesEstudio = m.bloques_estudio || 0;
  const minEjercicio = m.minutos_ejercicio || 0;
  const diasHabitos = m.dias_habitos_ok || 0;
  const retrocesos = m.retrocesos || 0;

  // Calculamos el % de Consistencia Real ponderando todas las acciones positivas frente a los retrocesos
  const puntosPositivos = (cumplidos * 2) + parciales + bloquesEstudio + diasHabitos + (minEjercicio > 0 ? Math.ceil(minEjercicio / 30) : 0);
  const totalEventos = puntosPositivos + retrocesos;
  const porcentaje = totalEventos > 0 ? Math.round((puntosPositivos / totalEventos) * 100) : 100;

  const bloquesLlenos = Math.max(0, Math.min(10, Math.round(porcentaje / 10)));
  const barraVisual = "█".repeat(bloquesLlenos) + "░".repeat(10 - bloquesLlenos);

  const lineaPeso = m.peso_actual ? `\n⚖️ <b>Último peso registrado:</b> ${m.peso_actual} kg` : "";

  const textoProgreso = 
    `📊 <b>TABLERO DE EVIDENCIA Y CONSISTENCIA REAL</b>\n` +
    `─────────────────\n\n` +
    `📈 <b>Consistencia Neta:</b> <code>[${barraVisual}] ${porcentaje}%</code>\n` +
    `<i>(Calculado con honestidad entre tus avances acumulados y tus retrocesos)</i>\n\n` +
    `✅ <b>Jornadas al 100%:</b> ${cumplidos} | ⚠️ <b>Parciales:</b> ${parciales} | ❌ <b>Fallidas:</b> ${fallidos}\n\n` +
    `📚 <b>Bloques de Estudio / Proyectos cumplidos:</b> ${bloquesEstudio}\n\n` +
    `🏋️ <b>Tiempo de Ejercicio acumulado:</b> ${minEjercicio} min\n\n` +
    `💧 <b>Días cumpliendo Alimentación / Agua:</b> ${diasHabitos}\n\n` +
    `🔻 <b>Retrocesos / Tropiezos registrados:</b> ${retrocesos}${lineaPeso}\n\n` +
    `─────────────────\n` +
    `📝 <b>Bitácora Activa del Día:</b>\n` +
    `${userData.resumen_memoria || 'Sin registros activos hoy.'}`;

  bot.sendMessage(chatId, textoProgreso, { parse_mode: 'HTML' });
}

bot.onText(/\/progreso/, (msg) => {
  enviarTableroProgreso(msg.chat.id);
});

// ==========================================
// COMANDO /guia (CERO GASTO DE IA - REFERENCIA RÁPIDA Y SERIA)
// ==========================================
function enviarGuiaUso(chatId) {
  const textoGuia = 
    `📘 <b>GUÍA DE CAPACIDADES DE KAIROS AI</b>\n\n` +
    `Puedes hablarme por <b>nota de voz</b>, <b>texto</b> o enviarme <b>imágenes</b> (horarios, sílabos o capturas).\n\n` +
    `<b>1. Asesoría y Organización del Día</b>\n` +
    `Cuéntame qué pendientes tienes hoy (o usa /pausa para enviarme varios audios/fotos). Analizaré tus horas libres en Google Calendar y tu Matriz para recomendarte cómo dividir tu día.\n\n` +
    `<b>2. Agendamiento Rápido vs. Detallado</b>\n` +
    `• <b>Rápido:</b> Solo indica <i>Título y Hora</i> (ej. <i>"Hoy de 4 a 5 pm estudiar Cálculo"</i>).\n` +
    `• <b>Detallado:</b> Puedes especificar cualquiera de estos parámetros:\n` +
    `  📌 <b>Título</b> del bloque\n` +
    `  📅 <b>Día o repetición</b> (ej. <i>hoy, mañana, o repetir por 3 semanas</i>)\n` +
    `  ⏰ <b>Horario</b> de inicio y fin\n` +
    `  🔔 <b>Notificación</b> (ej. <i>15 min antes, 1 hora antes</i>)\n` +
    `  🎨 <b>Color oficial:</b> <i>Tomate (Rojo), Mandarina (Naranja), Plátano (Amarillo), Albahaca (Verde oscuro), Salvia (Verde menta), Pavo real (Celeste), Arándano (Azul), Lavanda (Lila), Uva (Morado), Flamenco (Rosa) o Grafito (Gris)</i>\n` +
    `  📝 <b>Descripción</b> o notas internas del evento\n\n` +
    `<b>3. Editar o Eliminar Eventos</b>\n` +
    `Pídeme modificar cualquier evento existente (cambiar hora, color, título, aviso o descripción) o eliminar bloques cancelados.\n\n` +
    `<b>4. Registro de Progreso y Retrocesos (/progreso)</b>\n` +
    `Cuéntame cuando completes bloques de estudio, minutos de ejercicio, hábitos de agua/alimentación o si tuviste un retroceso para mantener tu estadística 100% real.`;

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
    return bot.sendMessage(chatId, "⚠️ Primero debes configurarte con /start");
  }
  await ejecutarAnalisisBuffer(bot, chatId, userData);
});

// ==========================================
// CUADRO EDITOR DE PRIORIDADES
// ==========================================
function obtenerTextoCuadroPrioridades(datos) {
  return (
    `🎯 <b>MATRIZ DE PRIORIDADES</b>\n` +
    `<i>Selecciona un campo abajo para editarlo, o envíame un audio/texto directo con tus metas:</i>\n\n` +
    `🥇 <b>Prioridad 1 (Urgente/Estudios):</b> ${datos.p1 || '<i>(Sin definir)</i>'}\n` +
    `🥈 <b>Prioridad 2 (Salud/Hábitos):</b> ${datos.p2 || '<i>(Sin definir)</i>'}\n` +
    `🥉 <b>Prioridad 3 (Proyectos/Otros):</b> ${datos.p3 || '<i>(Sin definir)</i>'}\n` +
    `⏰ <b>Horario fijo ocupado:</b> ${datos.horario || '<i>(Sin definir)</i>'}\n` +
    `⏳ <b>Principal obstáculo a vencer:</b> ${datos.problema || '<i>(Sin definir)</i>'}`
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
        { text: "⏳ Obstáculo a vencer", callback_data: "PRIO_CAMPO_problema" }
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
    return bot.sendMessage(chatId, "⚠️ Primero debes configurarte con /start");
  }
  const prioridadesLimpias = (userData.prioridades_texto || '').split('⚠️ REGLA ESPECIAL')[0].trim();
  await bot.sendMessage(chatId, `🎯 <b>Prioridades actuales:</b>\n\n${prioridadesLimpias}`, { parse_mode: 'HTML' });
  abrirCuadroPrioridades(chatId);
});

bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;
  campoEditando.delete(chatId);
  await saveUser(chatId, { chat_id: chatId, registrado: false });
  estadoRegistro.set(chatId, 'ESPERANDO_CORREO');
  
  bot.sendMessage(chatId, 
    "<b>KAIROS AI</b> ⚡\nAsistente Táctico de Organización Académica.\n\n" +
    "<b>PASO 1 de 4:</b> Ingresa tu correo de <b>Google Calendar</b> (ej. usuario@gmail.com):", 
    { parse_mode: 'HTML' }
  );
});

// ==========================================
// MANEJADOR DE BOTONES INTERACTIVOS
// ==========================================
bot.on('callback_query', async (query) => {
  const chatId = query.message.chat.id;
  const data = query.data;

  if (data === 'PROCESAR_COLA_MANUAL' || data === 'REINTENTAR_ANALISIS_IA') {
    await bot.answerCallbackQuery(query.id, { text: "Procesando..." });
    const userData = await getUser(chatId);
    if (!userData || !userData.registrado) {
      return bot.sendMessage(chatId, "⚠️ Primero debes configurarte con /start");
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
      "✍️ <b>Ajustar propuesta:</b>\nIndícame brevemente por texto o audio qué horario o detalle deseas corregir de estos bloques.",
      { parse_mode: 'HTML' }
    );
    return;
  }

  if (data === 'CONFIRMAR_EVENTO_IA') {
    await bot.answerCallbackQuery(query.id, { text: "Actualizando Google Calendar..." });
    const pendientes = eventosPendientes.get(chatId);
    if (!pendientes) {
      return bot.sendMessage(chatId, "⚠️ Esta solicitud ya fue procesada.");
    }

    const listaEventos = Array.isArray(pendientes) ? pendientes : [pendientes];
    await bot.sendMessage(chatId, `⏳ <i>Aplicando ${listaEventos.length} cambio(s) en Google Calendar...</i>`, { parse_mode: 'HTML' });
    const userData = await getUser(chatId);

    let exitos = 0;
    let detalleCambios = [];
    let ultimoError = "";

    for (const ev of listaEventos) {
      const resultado = await agendarEvento(userData.calendar_email, ev);
      if (resultado.exito) {
        exitos++;
        const op = (ev.operacion || 'CREAR').toUpperCase();
        const etiquetaOp = op === 'ELIMINAR' ? '🗑️ Eliminado' : (op === 'EDITAR' ? '✏️ Editado' : '📌 Agendado');
        detalleCambios.push(`• ${etiquetaOp}: <b>${ev.titulo}</b>`);
      } else {
        ultimoError = resultado.error;
      }
    }

    if (exitos > 0) {
      eventosPendientes.delete(chatId);
      await bot.sendMessage(chatId, 
        `✅ <b>Google Calendar actualizado (${exitos} bloque(s)):</b>\n\n` +
        `${detalleCambios.join('\n')}`, 
        { parse_mode: 'HTML' }
      );
    } else {
      await bot.sendMessage(chatId, 
        `❌ <b>No se pudo actualizar Google Calendar:</b> ${ultimoError}\n\n` +
        `<i>Verifica haber compartido tu calendario con <code>${BOT_SERVICE_EMAIL}</code> con permiso de edición.</i>`, 
        { parse_mode: 'HTML' }
      );
    }
    return;
  }

  if (data === 'CANCELAR_EVENTO_IA') {
    eventosPendientes.delete(chatId);
    await bot.answerCallbackQuery(query.id, { text: "Cancelado" });
    await bot.sendMessage(chatId, "❌ Operación cancelada. Indícame si deseas realizar otro ajuste.");
    return;
  }

  if (data === 'CALENDAR_COMPARTIDO') {
    await bot.answerCallbackQuery(query.id);
    estadoRegistro.set(chatId, 'ESPERANDO_API_KEY');
    campoEditando.delete(chatId);

    await bot.sendMessage(chatId,
      "🔑 <b>PASO 3 de 4: Conexión con Google AI Studio</b>\n\n" +
      "Genera tu API Key gratuita de Gemini y pégala en este chat.\n\n" +
      `🎥 <b>Guía en video:</b>\n${LINK_TUTORIAL_GEMINI}\n\n` +
      "👇 <b>Ingresa tu API Key de Gemini:</b>",
      { parse_mode: 'HTML' }
    );
    return;
  }

  if (data.startsWith('PRIO_CAMPO_')) {
    const campo = data.replace('PRIO_CAMPO_', '');
    const nombres = {
      p1: '🥇 Prioridad 1 (Urgente/Estudios)',
      p2: '🥈 Prioridad 2 (Salud/Hábitos)',
      p3: '🥉 Prioridad 3 (Proyectos/Otros)',
      horario: '⏰ Tu horario fijo ocupado',
      problema: '⏳ Tu principal obstáculo de tiempo'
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
      `🥇 Prioridad 1: ${datos.p1 || 'No definida'}\n\n` +
      `🥈 Prioridad 2: ${datos.p2 || 'No definida'}\n\n` +
      `🥉 Prioridad 3: ${datos.p3 || 'No definida'}\n\n` +
      `⏰ Horario ocupado: ${datos.horario || 'No definido'}\n\n` +
      `⏳ Obstáculo a vencer: ${datos.problema || 'No definido'}`;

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
      "✅ <b>Configuración completada.</b>\n\n" +
      "• Envíame un <b>audio</b>, <b>texto</b> o <b>imagen</b> para organizar tu día o gestionar tus eventos.\n" +
      "• Usa /pausa cuando quieras explicarme tu día en varios mensajes antes de procesar.\n" +
      "• Usa /progreso para ver tu tablero de consistencia y avances.\n" +
      "• Usa /guia para ver todas las funciones disponibles.",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "📘 Ver Guía de Funciones", callback_data: "ABRIR_GUIA" }]
          ]
        }
      }
    );
    return;
  }

  // --- BOTONES DEL QUIZZ NOCTURNO CON ACTIVACIÓN AUTOMÁTICA DE PAUSA ---
  if (data.startsWith('QUIZZ_')) {
    const resultado = data.replace('QUIZZ_', '');
    const metricas = await registrarLogro(chatId, resultado);
    const userData = await getUser(chatId);
    const agendaHoy = (userData && userData.calendar_email)
      ? await leerCalendarioDia(userData.calendar_email)
      : "Sin eventos registrados hoy";

    await bot.answerCallbackQuery(query.id, { text: "Registro actualizado" });

    if (metricas) {
      const textoPlanoEventos = agendaHoy.replace(/<[^>]*>/g, '');
      await actualizarMemoria(
        chatId,
        `[Revisión Nocturna: ${resultado}] Bloques del día en Calendar:\n${textoPlanoEventos}`,
        "Revisión nocturna registrada."
      );

      if (resultado === 'CUMPLIDO') {
        return bot.sendMessage(
          chatId,
          `📊 <b>Revisión Nocturna Registrada</b>\n` +
          `✅ Días al 100%: <b>${metricas.cumplidos}</b> | ⚠️ Parciales: <b>${metricas.parciales}</b> | ❌ Pendientes: <b>${metricas.fallidos}</b>\n\n` +
          `Jornada completada con éxito. Usa /progreso cuando desees consultar tu balance general.`,
          { parse_mode: 'HTML' }
        );
      }

      const mensajePausaQuizz = 
        `📊 <b>Revisión Nocturna Registrada</b>\n` +
        `✅ Días al 100%: <b>${metricas.cumplidos}</b> | ⚠️ Parciales: <b>${metricas.parciales}</b> | ❌ Pendientes: <b>${metricas.fallidos}</b>\n\n` +
        `⏸️ <b>Pausa activada. Te escucho.</b>\n` +
        `Envíame por audio o texto qué bloques sí cumpliste, cuánto tiempo entrenaste o qué retroceso tuviste hoy. Cuando termines, presiona <b>Procesar</b> para actualizar tus métricas y reorganizar mañana.`;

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
    
    bot.sendMessage(chatId, 
      "📅 <b>PASO 2 de 4: Permiso en Google Calendar</b>\n\n" +
      "1️⃣ Copia este correo de servicio:\n" +
      `<code>${BOT_SERVICE_EMAIL}</code>\n\n` +
      "2️⃣ En Google Calendar ve a <b>Configuración</b> &gt; <b>Compartido con</b> y agrégalo.\n\n" +
      "3️⃣ Asígnale el permiso:\n" +
      "🔘 <b>\"Realizar cambios y consultar todos los detalles del evento\"</b>\n\n" +
      `🎥 <b>Guía en video:</b>\n${LINK_TUTORIAL_CALENDAR}\n\n` +
      "Una vez guardado, presiona el botón de confirmación 👇:",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "✅ Permiso configurado en Calendar", callback_data: "CALENDAR_COMPARTIDO" }]
          ]
        }
      }
    );
    return;
  }

  if (estadoActual === 'CONFIRMAR_CALENDAR' && texto) {
    estadoRegistro.set(chatId, 'ESPERANDO_API_KEY');
    bot.sendMessage(chatId,
      "🔑 <b>PASO 3 de 4: Conexión con Google AI Studio</b>\n\n" +
      `🎥 <b>Guía en video:</b>\n${LINK_TUTORIAL_GEMINI}\n\n` +
      "👇 <b>Ingresa tu API Key de Gemini:</b>",
      { parse_mode: 'HTML' }
    );
    return;
  }

  if (estadoActual === 'ESPERANDO_API_KEY' && texto) {
    if (texto.trim().length < 15) {
      return bot.sendMessage(chatId, "⚠️ Clave no válida. Pega tu API Key completa de Google AI Studio:");
    }
    await saveUser(chatId, { gemini_api_key: texto.trim() });
    estadoRegistro.set(chatId, 'ESPERANDO_DESAFIOS');
    
    await bot.sendMessage(chatId, "✅ <b>API Key registrada.</b>\n\n<b>PASO 4 de 4:</b> Define tus prioridades en el panel inferior o envíalas en un solo mensaje:", { parse_mode: 'HTML' });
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
      "✅ <b>Configuración completada.</b>\n\n" +
      "Envíame un <b>audio</b>, <b>texto</b> o <b>imagen</b> para organizar tu agenda, o revisa /guia para ver todas las opciones.",
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "📘 Ver Guía de Funciones", callback_data: "ABRIR_GUIA" }]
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
    bot.sendMessage(chatId, "⚠️ Configuración incompleta. Usa /start para iniciar.");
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

    // Ocultamos la instrucción técnica interna del entrenador para que la lectura matutina sea limpia y espaciada
    const prioridadesVisibles = (userData.prioridades_texto || '').split('⚠️ REGLA ESPECIAL')[0].trim();

    const mensajeManana = 
      `☀️ <b>REPORTE TÁCTICO DEL DÍA (6:30 AM)</b>\n` +
      `─────────────────\n\n` +
      `📅 <b>Agenda de HOY en tu Google Calendar:</b>\n\n` +
      `${agendaHoy}\n\n` +
      `─────────────────\n` +
      `🎯 <b>Matriz de Enfoque:</b>\n\n` +
      `${prioridadesVisibles}\n\n` +
      `─────────────────\n` +
      `🎙️ <b>¿Cómo viene tu día hoy?</b> Cuéntame por audio o texto (o usa /pausa) para recomendarte cómo dividir tus actividades y ajustar tu calendario.`;

    await bot.sendMessage(chatId, mensajeManana, { parse_mode: 'HTML' });
    await actualizarMemoria(
      chatId,
      "[Reporte Matutino 6:30 AM]",
      `Agenda mostrada al inicio del día:\n${agendaHoy.replace(/<[^>]*>/g, '')}`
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
      `🌙 <b>REVISIÓN NOCTURNA DE JORNADA</b>\n` +
      `─────────────────\n\n` +
      `📅 <b>Bloques programados para hoy:</b>\n\n` +
      `${agendaHoy}\n\n` +
      `─────────────────\n` +
      `🎯 <b>Selecciona el balance de tu día:</b>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: "✅ Cumplí todos los bloques de hoy", callback_data: "QUIZZ_CUMPLIDO" }],
            [{ text: "⚠️ Cumplí parcial (explicar y reprogramar)", callback_data: "QUIZZ_PARCIAL" }],
            [{ text: "❌ No cumplí / Tuve imprevistos", callback_data: "QUIZZ_FALLIDO" }]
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

// 1. Reporte matutino automático a las 6:30 AM (Hora Perú)
cron.schedule('30 6 * * *', async () => {
  const usuarios = await getAllUsers();
  for (const u of usuarios) {
    if (u.chat_id) {
      await enviarResumenMatutino(u.chat_id);
    }
  }
}, { timezone: "America/Lima" });

// 2. Revisión nocturna automática a las 9:00 PM / 21:00 (Hora Perú)
cron.schedule('0 21 * * *', async () => {
  const usuarios = await getAllUsers();
  for (const u of usuarios) {
    if (u.chat_id) {
      await enviarQuizzNocturno(u.chat_id);
    }
  }
}, { timezone: "America/Lima" });

// 3. Limpieza diaria a las 3:00 AM: elimina de Firebase usuarios con 7 días de inactividad
cron.schedule('0 3 * * *', async () => {
  await limpiarUsuariosInactivos();
}, { timezone: "America/Lima" });
