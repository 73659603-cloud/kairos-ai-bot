const { google } = require('googleapis');

const serviceAccount = process.env.FIREBASE_CREDENTIALS 
  ? JSON.parse(process.env.FIREBASE_CREDENTIALS) 
  : null;

const COLORES_CALENDAR = {
  'lavanda': '1',
  'salvia': '2',
  'verde menta': '2',
  'uva': '3',
  'morado': '3',
  'flamenco': '4',
  'rosado': '4',
  'platano': '5',
  'amarillo': '5',
  'mandarina': '6',
  'naranja': '6',
  'pavo real': '7',
  'celeste': '7',
  'grafito': '8',
  'gris': '8',
  'arandano': '9',
  'azul': '9',
  'albahaca': '10',
  'verde': '10',
  'tomate': '11',
  'rojo': '11'
};

function obtenerColorId(colorTexto = '') {
  const c = colorTexto.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  if (COLORES_CALENDAR[c]) return COLORES_CALENDAR[c];

  if (c.includes('tomat') || c.includes('roj')) return '11';
  if (c.includes('albahac') || c.includes('verde osc')) return '10';
  if (c.includes('salvi') || c.includes('menta') || c.includes('verde cla')) return '2';
  if (c.includes('verd')) return '10';
  if (c.includes('pavo') || c.includes('celest') || c.includes('turques') || c.includes('cian')) return '7';
  if (c.includes('arandan') || c.includes('azul')) return '9';
  if (c.includes('mandarin') || c.includes('naranj') || c.includes('ambar')) return '6';
  if (c.includes('platan') || c.includes('banan') || c.includes('amarill') || c.includes('dorad')) return '5';
  if (c.includes('flamenc') || c.includes('rosa') || c.includes('salmon') || c.includes('coral')) return '4';
  if (c.includes('lavand') || c.includes('lila')) return '1';
  if (c.includes('uva') || c.includes('morad') || c.includes('violet') || c.includes('purpur')) return '3';
  if (c.includes('grafit') || c.includes('gris') || c.includes('negro') || c.includes('plomo')) return '8';

  return '2';
}

function normalizarFechaPeru(fechaStr) {
  if (!fechaStr) return null;
  let limpia = fechaStr.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(limpia)) {
    limpia += ':00';
  }
  if (!/Z$|[+-]\d{2}:\d{2}$/.test(limpia)) {
    limpia += '-05:00';
  }
  return limpia;
}

function obtenerClienteCalendar() {
  if (!serviceAccount) return null;
  const privateKey = serviceAccount.private_key 
    ? serviceAccount.private_key.replace(/\\n/g, '\n') 
    : null;

  const auth = new google.auth.JWT(
    serviceAccount.client_email,
    null,
    privateKey,
    ['https://www.googleapis.com/auth/calendar']
  );
  return google.calendar({ version: 'v3', auth });
}

// Busca el ID de un evento por su título y fecha si la IA no tenía el ID exacto a la mano
async function buscarEventoId(calendar, correoUsuario, tituloBuscar, fechaReferencia) {
  try {
    const baseDate = fechaReferencia ? new Date(normalizarFechaPeru(fechaReferencia)) : new Date();
    const min = new Date(baseDate.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const max = new Date(baseDate.getTime() + 24 * 60 * 60 * 1000).toISOString();

    const res = await calendar.events.list({
      calendarId: correoUsuario.trim(),
      timeMin: min,
      timeMax: max,
      singleEvents: true,
      timeZone: 'America/Lima'
    });

    const items = res.data.items || [];
    const buscado = (tituloBuscar || '').toLowerCase().trim();
    const encontrado = items.find(e => (e.summary || '').toLowerCase().includes(buscado));
    return encontrado ? encontrado.id : null;
  } catch (e) {
    return null;
  }
}

// Ejecuta CREAR, EDITAR o ELIMINAR (1 o múltiples eventos en serie) en Google Calendar
async function agendarEvento(correoUsuario, datosEvento) {
  try {
    const calendar = obtenerClienteCalendar();
    if (!calendar) throw new Error("Sin credenciales de servicio");

    if (Array.isArray(datosEvento)) {
      let exitos = 0;
      let ultimoError = "";
      for (const ev of datosEvento) {
        const res = await agendarEvento(correoUsuario, ev);
        if (res.exito) exitos++;
        else ultimoError = res.error;
      }
      return { exito: exitos > 0, cantidad: exitos, error: ultimoError };
    }

    const operacion = (datosEvento.operacion || 'CREAR').toUpperCase().trim();
    const calId = correoUsuario.trim();

    // 1. OPERACIÓN ELIMINAR EVENTO
    if (operacion === 'ELIMINAR') {
      const eventId = datosEvento.id || await buscarEventoId(calendar, calId, datosEvento.titulo, datosEvento.inicio);
      if (!eventId) throw new Error(`No se encontró el evento "${datosEvento.titulo}" para eliminar.`);

      await calendar.events.delete({
        calendarId: calId,
        eventId: eventId
      });
      console.log("🗑️ Evento eliminado de Google Calendar:", datosEvento.titulo);
      return { exito: true, operacion: 'ELIMINAR' };
    }

    const colorId = obtenerColorId(datosEvento.color);
    const minutosAviso = parseInt(datosEvento.minutos_aviso) || 30;
    const fechaInicio = normalizarFechaPeru(datosEvento.inicio);
    let fechaFin = normalizarFechaPeru(datosEvento.fin);

    if (fechaInicio && (!fechaFin || new Date(fechaFin) <= new Date(fechaInicio))) {
      const dFin = new Date(new Date(fechaInicio).getTime() + 60 * 60 * 1000);
      fechaFin = dFin.toISOString();
    }

    const recursoEvento = {
      summary: datosEvento.titulo || 'Actividad KAIROS AI',
      description: datosEvento.descripcion || 'Gestionado por KAIROS AI',
      colorId: colorId,
      reminders: {
        useDefault: false,
        overrides: [{ method: 'popup', minutes: minutosAviso }]
      }
    };

    if (fechaInicio) {
      recursoEvento.start = { dateTime: fechaInicio, timeZone: 'America/Lima' };
      recursoEvento.end = { dateTime: fechaFin, timeZone: 'America/Lima' };
    }

    // 2. OPERACIÓN EDITAR EVENTO EXISTENTE
    if (operacion === 'EDITAR') {
      const eventId = datosEvento.id || await buscarEventoId(calendar, calId, datosEvento.titulo_original || datosEvento.titulo, datosEvento.inicio);
      if (eventId) {
        const respuesta = await calendar.events.patch({
          calendarId: calId,
          eventId: eventId,
          resource: recursoEvento
        });
        console.log("✏️ Evento editado en Google Calendar:", datosEvento.titulo);
        return { exito: true, link: respuesta.data.htmlLink, operacion: 'EDITAR' };
      }
      // Si no existía previamente, lo crea como nuevo para no fallar
    }

    // 3. OPERACIÓN CREAR EVENTO NUEVO
    const respuesta = await calendar.events.insert({
      calendarId: calId,
      resource: recursoEvento,
    });

    console.log("✅ Evento creado en Google Calendar:", datosEvento.titulo);
    return { exito: true, link: respuesta.data.htmlLink, operacion: 'CREAR' };
  } catch (error) {
    console.error("❌ Error en operación de Calendar:", error.message);
    return { exito: false, error: error.message };
  }
}

// Lee los eventos de HOY (de 00:00 a 23:59 hora de Perú) con formato visual espaciado para lectura fácil
async function leerCalendarioDia(correoUsuario, incluirIds = false) {
  try {
    const calendar = obtenerClienteCalendar();
    if (!calendar) return "No se pudo conectar al calendario.";

    const partesPeru = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Lima',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());

    const inicioHoyPeru = `${partesPeru}T00:00:00-05:00`;
    const finHoyPeru = `${partesPeru}T23:59:59-05:00`;

    const res = await calendar.events.list({
      calendarId: correoUsuario.trim(),
      timeMin: inicioHoyPeru,
      timeMax: finHoyPeru,
      maxResults: 30,
      singleEvents: true,
      orderBy: 'startTime',
      timeZone: 'America/Lima'
    });

    const eventos = res.data.items;
    if (!eventos || eventos.length === 0) {
      return "Hoy no tienes ningún bloque agendado en tu Google Calendar.";
    }

    // Formato compacto con ID cuando lo lee la IA internamente
    if (incluirIds) {
      return eventos.map((e, idx) => {
        const inicio = e.start.dateTime 
          ? new Date(e.start.dateTime).toLocaleTimeString("es-PE", { timeZone: "America/Lima", hour: '2-digit', minute: '2-digit' })
          : "Todo el día";
        const fin = e.end.dateTime 
          ? new Date(e.end.dateTime).toLocaleTimeString("es-PE", { timeZone: "America/Lima", hour: '2-digit', minute: '2-digit' })
          : "";
        return `${idx + 1}. [ID:${e.id}] ${e.summary} (${inicio}${fin ? ' - ' + fin : ''}) | Desc: ${e.description || 'Sin descripción'}`;
      }).join("\n");
    }

    // Formato visual espaciado (doble salto de línea) cuando se muestra al usuario en Telegram
    return eventos.map((e, idx) => {
      const inicio = e.start.dateTime 
        ? new Date(e.start.dateTime).toLocaleTimeString("es-PE", { timeZone: "America/Lima", hour: '2-digit', minute: '2-digit' })
        : "Todo el día";
      const fin = e.end.dateTime 
        ? new Date(e.end.dateTime).toLocaleTimeString("es-PE", { timeZone: "America/Lima", hour: '2-digit', minute: '2-digit' })
        : "";
      const horarioTexto = fin ? `${inicio} – ${fin}` : inicio;
      return `${idx + 1}. 📌 <b>${e.summary}</b>\n   ⏰ ${horarioTexto}`;
    }).join("\n\n");
  } catch (error) {
    console.error("Error leyendo Calendar:", error.message);
    return "No se pudo leer tu Google Calendar (verifica que compartiste permiso de editor).";
  }
}

module.exports = { agendarEvento, leerCalendarioDia };
