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

async function agendarEvento(correoUsuario, datosEvento) {
  try {
    const calendar = obtenerClienteCalendar();
    if (!calendar) throw new Error("Sin credenciales de servicio");

    if (Array.isArray(datosEvento)) {
      let exitos = 0;
      let ultimoError = "";
      let links = [];

      for (const ev of datosEvento) {
        const res = await agendarEvento(correoUsuario, ev);
        if (res.exito) {
          exitos++;
          links.push(res.link);
        } else {
          ultimoError = res.error;
        }
      }
      return { exito: exitos > 0, cantidad: exitos, link: links[0] || "", error: ultimoError };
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
      description: datosEvento.descripcion || 'Agendado por KAIROS AI',
      colorId: colorId,
      start: {
        dateTime: fechaInicio,
        timeZone: 'America/Lima',
      },
      end: {
        dateTime: fechaFin,
        timeZone: 'America/Lima',
      },
      reminders: {
        useDefault: false,
        overrides: [
          { method: 'popup', minutes: minutosAviso }
        ],
      },
    };

    const respuesta = await calendar.events.insert({
      calendarId: correoUsuario.trim(),
      resource: recursoEvento,
    });

    console.log("✅ Evento creado en Google Calendar:", datosEvento.titulo);
    return { exito: true, link: respuesta.data.htmlLink };
  } catch (error) {
    console.error("❌ Error creando evento en Calendar:", error.message);
    return { exito: false, error: error.message };
  }
}

// Lee exclusivamente los eventos de HOY (de 00:00 a 23:59 hora de Perú) para el reporte matutino y el Quizz nocturno
async function leerCalendarioDia(correoUsuario) {
  try {
    const calendar = obtenerClienteCalendar();
    if (!calendar) return "No se pudo conectar al calendario.";

    // Obtenemos la fecha exacta de hoy en Perú (YYYY-MM-DD)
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
      maxResults: 25,
      singleEvents: true,
      orderBy: 'startTime',
      timeZone: 'America/Lima'
    });

    const eventos = res.data.items;
    if (!eventos || eventos.length === 0) {
      return "Hoy no tienes ningún bloque agendado todavía en tu Google Calendar.";
    }

    return eventos.map((e, idx) => {
      const inicio = e.start.dateTime 
        ? new Date(e.start.dateTime).toLocaleTimeString("es-PE", { timeZone: "America/Lima", hour: '2-digit', minute: '2-digit' })
        : "Todo el día";
      const fin = e.end.dateTime 
        ? new Date(e.end.dateTime).toLocaleTimeString("es-PE", { timeZone: "America/Lima", hour: '2-digit', minute: '2-digit' })
        : "";
      return `${idx + 1}. 📌 <b>${e.summary}</b> (${inicio}${fin ? ' - ' + fin : ''})`;
    }).join("\n");
  } catch (error) {
    console.error("Error leyendo Calendar:", error.message);
    return "No se pudo leer tu Google Calendar (verifica que compartiste permiso de editor).";
  }
}

module.exports = { agendarEvento, leerCalendarioDia };