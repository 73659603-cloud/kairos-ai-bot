const { google } = require('googleapis');

const serviceAccount = process.env.FIREBASE_CREDENTIALS 
  ? JSON.parse(process.env.FIREBASE_CREDENTIALS) 
  : null;

// Los 11 colores oficiales exactos de la API de Google Calendar
const COLORES_CALENDAR = {
  'lavanda': '1',     // Lavender (Lila / Violeta claro)
  'salvia': '2',      // Sage (Verde menta)
  'verde menta': '2',
  'uva': '3',         // Grape (Morado)
  'morado': '3',
  'flamenco': '4',    // Flamingo (Rosado / Salmón)
  'rosado': '4',
  'platano': '5',     // Banana (Amarillo)
  'amarillo': '5',
  'mandarina': '6',   // Tangerine (Naranja)
  'naranja': '6',
  'pavo real': '7',   // Peacock (Celeste / Turquesa)
  'celeste': '7',
  'grafito': '8',     // Graphite (Gris)
  'gris': '8',
  'arandano': '9',    // Blueberry (Azul intenso)
  'azul': '9',
  'albahaca': '10',   // Basil (Verde oscuro)
  'verde': '10',
  'tomate': '11',     // Tomato (Rojo)
  'rojo': '11'
};

function obtenerColorId(colorTexto = '') {
  // Quitamos tildes para comparar sin fallos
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

  return '2'; // Verde menta (Salvia) por defecto
}

// Asegura que la fecha siempre tenga el huso horario de Perú (-05:00) que exige Google Calendar
function normalizarFechaPeru(fechaStr) {
  if (!fechaStr) return null;
  let limpia = fechaStr.trim();
  // Si solo tiene YYYY-MM-DDTHH:mm, le agregamos los segundos :00
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(limpia)) {
    limpia += ':00';
  }
  // Si no termina en Z ni en -05:00, le inyectamos el huso horario de Perú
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

// Crear 1 o múltiples eventos reales en el Google Calendar del estudiante
async function agendarEvento(correoUsuario, datosEvento) {
  try {
    const calendar = obtenerClienteCalendar();
    if (!calendar) throw new Error("Sin credenciales de servicio");

    // Si recibe un array de varios eventos, los procesa todos en serie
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

    // Si el usuario solo dijo la hora de inicio, le damos 1 hora de duración automática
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

// Leer eventos del día y próximos días en hora de Perú
async function leerCalendarioDia(correoUsuario) {
  try {
    const calendar = obtenerClienteCalendar();
    if (!calendar) return "No se pudo conectar al calendario.";

    const ahora = new Date();
    const inicioHoy = new Date(ahora.getTime() - 12 * 60 * 60 * 1000).toISOString();
    const finSemana = new Date(ahora.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const res = await calendar.events.list({
      calendarId: correoUsuario.trim(),
      timeMin: inicioHoy,
      timeMax: finSemana,
      maxResults: 25,
      singleEvents: true,
      orderBy: 'startTime',
      timeZone: 'America/Lima'
    });

    const eventos = res.data.items;
    if (!eventos || eventos.length === 0) {
      return "El estudiante tiene el calendario libre (sin eventos próximos agendados).";
    }

    return eventos.map(e => {
      const inicio = e.start.dateTime 
        ? new Date(e.start.dateTime).toLocaleString("es-PE", { timeZone: "America/Lima", dateStyle: "short", timeStyle: "short" })
        : e.start.date;
      const fin = e.end.dateTime 
        ? new Date(e.end.dateTime).toLocaleTimeString("es-PE", { timeZone: "America/Lima", timeStyle: "short" })
        : "";
      return `- ${e.summary} (${inicio}${fin ? ' a ' + fin : ''})`;
    }).join("\n");
  } catch (error) {
    console.error("Error leyendo Calendar:", error.message);
    return "No se pudo leer el calendario (verificar que compartió permiso de editor).";
  }
}

module.exports = { agendarEvento, leerCalendarioDia };