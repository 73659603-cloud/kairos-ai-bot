const { google } = require('googleapis');

const serviceAccount = process.env.FIREBASE_CREDENTIALS 
  ? JSON.parse(process.env.FIREBASE_CREDENTIALS) 
  : null;

// Mapa de colores oficiales de Google Calendar
const COLORES_CALENDAR = {
  'verde menta': '2', // Sage (Verde menta)
  'verde': '10',      // Basil
  'rojo': '11',       // Tomato (Rojo)
  'azul': '9',        // Blueberry (Azul)
  'amarillo': '5',    // Banana (Amarillo)
  'morado': '3'       // Grape (Morado)
};

function obtenerClienteCalendar() {
  if (!serviceAccount) return null;
  const auth = new google.auth.JWT(
    serviceAccount.client_email,
    null,
    serviceAccount.private_key,
    ['https://www.googleapis.com/auth/calendar']
  );
  return google.calendar({ version: 'v3', auth });
}

// Crear evento real en el Google Calendar del estudiante
async function agendarEvento(correoUsuario, datosEvento) {
  try {
    const calendar = obtenerClienteCalendar();
    if (!calendar) throw new Error("Sin credenciales de servicio");

    const colorKey = (datosEvento.color || 'verde menta').toLowerCase().trim();
    const colorId = COLORES_CALENDAR[colorKey] || '2';
    const minutosAviso = parseInt(datosEvento.minutos_aviso) || 30;

    const recursoEvento = {
      summary: datosEvento.titulo || 'Actividad KAIROS AI',
      description: datosEvento.descripcion || 'Agendado por KAIROS AI',
      colorId: colorId,
      start: {
        dateTime: datosEvento.inicio,
        timeZone: 'America/Lima',
      },
      end: {
        dateTime: datosEvento.fin,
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

    console.log("✅ Evento creado en Google Calendar:", respuesta.data.htmlLink);
    return { exito: true, link: respuesta.data.htmlLink };
  } catch (error) {
    console.error("❌ Error creando evento en Calendar:", error.message);
    return { exito: false, error: error.message };
  }
}

// Leer eventos del día para que la IA sepa si el usuario tiene el horario ocupado
async function leerCalendarioDia(correoUsuario) {
  try {
    const calendar = obtenerClienteCalendar();
    if (!calendar) return "No se pudo conectar al calendario.";

    const ahora = new Date();
    const inicioDia = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate(), 0, 0, 0).toISOString();
    const finDia = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate(), 23, 59, 59).toISOString();

    const res = await calendar.events.list({
      calendarId: correoUsuario.trim(),
      timeMin: inicioDia,
      timeMax: finDia,
      singleEvents: true,
      orderBy: 'startTime',
      timeZone: 'America/Lima'
    });

    const eventos = res.data.items;
    if (!eventos || eventos.length === 0) {
      return "El estudiante no tiene eventos agendados para hoy en Google Calendar.";
    }

    return eventos.map(e => {
      const inicio = e.start.dateTime || e.start.date;
      const fin = e.end.dateTime || e.end.date;
      return `- ${e.summary} (${inicio} a ${fin})`;
    }).join("\n");
  } catch (error) {
    console.error("Error leyendo Calendar:", error.message);
    return "No se pudo leer el calendario (verificar que compartió permiso de editor).";
  }
}

module.exports = { agendarEvento, leerCalendarioDia };