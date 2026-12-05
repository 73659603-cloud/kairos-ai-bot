const { google } = require('googleapis');

const serviceAccount = process.env.FIREBASE_CREDENTIALS
  ? JSON.parse(process.env.FIREBASE_CREDENTIALS)
  : null;

// Caché en RAM aprovechando que Oracle mantiene el servidor encendido (30 minutos)
const cacheCalendario = new Map();
const CACHE_TTL_MS = 30 * 60 * 1000;
const CALENDAR_TIMEOUT_MS = 12000;

// Cliente JWT reutilizable en RAM (Singleton) para ahorrar latencia en cada operación
let clienteCalendarSingleton = null;

function conTimeout(promesa, ms = CALENDAR_TIMEOUT_MS, mensaje = "Tiempo de espera agotado en Google Calendar") {
  return Promise.race([
    promesa,
    new Promise((_, reject) => setTimeout(() => reject(new Error(mensaje)), ms))
  ]);
}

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
  if (clienteCalendarSingleton) return clienteCalendarSingleton;

  const privateKey = serviceAccount.private_key
    ? serviceAccount.private_key.replace(/\\n/g, '\n')
    : null;

  const auth = new google.auth.JWT(
    serviceAccount.client_email,
    null,
    privateKey,
    ['https://www.googleapis.com/auth/calendar']
  );
  clienteCalendarSingleton = google.calendar({ version: 'v3', auth });
  return clienteCalendarSingleton;
}

function invalidarCacheCalendar(correoUsuario) {
  if (!correoUsuario) return;
  const prefijo = correoUsuario.trim().toLowerCase();
  for (const key of cacheCalendario.keys()) {
    if (key.startsWith(prefijo)) {
      cacheCalendario.delete(key);
    }
  }
}

async function validarPermisoCalendar(correoUsuario) {
  const calendar = obtenerClienteCalendar();
  if (!calendar) return { valido: false, error: "Sin credenciales de servicio." };

  let ultimoError = "";
  for (let intento = 1; intento <= 2; intento++) {
    try {
      await conTimeout(calendar.events.list({
        calendarId: correoUsuario.trim(),
        maxResults: 1,
        timeZone: 'America/Lima'
      }));
      return { valido: true };
    } catch (error) {
      ultimoError = error.message;
      console.error(`⚠️ Error validando Calendar (${correoUsuario.trim()}) [intento ${intento}/2]:`, error.message);
      if (intento === 1) {
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
    }
  }
  return { valido: false, error: ultimoError };
}

async function buscarEventoId(calendar, correoUsuario, tituloBuscar, fechaReferencia) {
  try {
    const baseDate = fechaReferencia ? new Date(normalizarFechaPeru(fechaReferencia)) : new Date();
    const min = new Date(baseDate.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const max = new Date(baseDate.getTime() + 24 * 60 * 60 * 1000).toISOString();

    const res = await conTimeout(calendar.events.list({
      calendarId: correoUsuario.trim(),
      timeMin: min,
      timeMax: max,
      singleEvents: true,
      timeZone: 'America/Lima'
    }));

    const items = res.data.items || [];
    const buscado = (tituloBuscar || '').toLowerCase().trim();
    const encontrado = items.find(e => (e.summary || '').toLowerCase().includes(buscado));
    return encontrado ? encontrado.id : null;
  } catch (e) {
    return null;
  }
}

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
      if (exitos > 0) invalidarCacheCalendar(correoUsuario);
      return { exito: exitos > 0, cantidad: exitos, error: ultimoError };
    }

    const operacion = (datosEvento.operacion || 'CREAR').toUpperCase().trim();
    const calId = correoUsuario.trim();

    if (operacion === 'ELIMINAR') {
      const eventId = datosEvento.id || await buscarEventoId(calendar, calId, datosEvento.titulo, datosEvento.inicio);
      if (!eventId) throw new Error(`No se encontró el evento "${datosEvento.titulo}" para eliminar.`);

      await conTimeout(calendar.events.delete({
        calendarId: calId,
        eventId: eventId
      }));
      invalidarCacheCalendar(calId);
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

    if (operacion === 'EDITAR') {
      const eventId = datosEvento.id || await buscarEventoId(calendar, calId, datosEvento.titulo_original || datosEvento.titulo, datosEvento.inicio);
      if (eventId) {
        const respuesta = await conTimeout(calendar.events.patch({
          calendarId: calId,
          eventId: eventId,
          resource: recursoEvento
        }));
        invalidarCacheCalendar(calId);
        console.log("✏️ Evento editado en Google Calendar:", datosEvento.titulo);
        return { exito: true, link: respuesta.data.htmlLink, operacion: 'EDITAR' };
      }
    }

    const respuesta = await conTimeout(calendar.events.insert({
      calendarId: calId,
      resource: recursoEvento,
    }));

    invalidarCacheCalendar(calId);
    console.log("✅ Evento creado en Google Calendar:", datosEvento.titulo);
    return { exito: true, link: respuesta.data.htmlLink, operacion: 'CREAR' };
  } catch (error) {
    console.error("❌ Error en operación de Calendar:", error.message);
    return { exito: false, error: error.message };
  }
}

// Lee el calendario:
// - incluirIds = true (para la IA): HOY + próximos 2 días con caché RAM (30 min)
// - incluirIds = false (para Telegram): HOY por Mañana / Tarde / Noche
// - soloRestantes = true (para /mi_dia): oculta eventos cuya hora de fin ya pasó
async function leerCalendarioDia(correoUsuario, incluirIds = false, forzarRefresco = false, soloRestantes = false) {
  try {
    const calId = correoUsuario.trim();
    const usarCache = !forzarRefresco && !soloRestantes;
    const cacheKey = `${calId.toLowerCase()}_${incluirIds ? 'ia3d' : 'tg1d'}`;
    const ahora = Date.now();

    if (usarCache && cacheCalendario.has(cacheKey)) {
      const cached = cacheCalendario.get(cacheKey);
      if (ahora - cached.timestamp < CACHE_TTL_MS) {
        return cached.data;
      }
    }

    const calendar = obtenerClienteCalendar();
    if (!calendar) return "No se pudo conectar al calendario.";

    const hoyDate = new Date();
    const partesHoy = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Lima',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(hoyDate);

    const inicioPeru = `${partesHoy}T00:00:00-05:00`;

    let finPeru = `${partesHoy}T23:59:59-05:00`;
    if (incluirIds) {
      const enDosDias = new Date(hoyDate.getTime() + 2 * 24 * 60 * 60 * 1000);
      const partesFin = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Lima',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(enDosDias);
      finPeru = `${partesFin}T23:59:59-05:00`;
    }

    const res = await conTimeout(calendar.events.list({
      calendarId: calId,
      timeMin: inicioPeru,
      timeMax: finPeru,
      maxResults: incluirIds ? 45 : 30,
      singleEvents: true,
      orderBy: 'startTime',
      timeZone: 'America/Lima'
    }));

    let eventos = res.data.items || [];
    let salida = "";

    if (soloRestantes && !incluirIds) {
      eventos = eventos.filter((e) => {
        if (!e.start.dateTime) return true; // Mantiene eventos de todo el día
        const finEvento = e.end && e.end.dateTime
          ? new Date(e.end.dateTime)
          : new Date(e.start.dateTime);
        return finEvento.getTime() > ahora;
      });
    }

    if (eventos.length === 0) {
      if (incluirIds) {
        salida = "Sin bloques agendados para hoy ni los próximos 2 días.";
      } else if (soloRestantes) {
        salida = "No te quedan bloques pendientes por el resto de hoy.";
      } else {
        salida = "Hoy no tienes ningún bloque agendado en tu Google Calendar.";
      }
      if (!soloRestantes) {
        cacheCalendario.set(cacheKey, { data: salida, timestamp: ahora });
      }
      return salida;
    }

    if (incluirIds) {
      salida = eventos.map((e, idx) => {
        const esTodoElDia = !e.start.dateTime;
        const fechaBase = e.start.dateTime || e.start.date;
        const fechaCorta = new Date(fechaBase).toLocaleDateString("es-PE", {
          timeZone: "America/Lima",
          weekday: 'short',
          day: '2-digit',
          month: '2-digit'
        });

        if (esTodoElDia) {
          return `${idx + 1}. [ID:${e.id}] ${fechaCorta} (Todo el día) | ${e.summary}`;
        }

        const inicio = new Date(e.start.dateTime).toLocaleTimeString("es-PE", {
          timeZone: "America/Lima",
          hour: '2-digit',
          minute: '2-digit',
          hour12: false
        });
        const fin = e.end.dateTime
          ? new Date(e.end.dateTime).toLocaleTimeString("es-PE", {
              timeZone: "America/Lima",
              hour: '2-digit',
              minute: '2-digit',
              hour12: false
            })
          : "";

        return `${idx + 1}. [ID:${e.id}] ${fechaCorta} ${inicio}${fin ? '-' + fin : ''} | ${e.summary}`;
      }).join("\n");

      cacheCalendario.set(cacheKey, { data: salida, timestamp: ahora });
      return salida;
    }

    const todoElDia = [];
    const manana = [];
    const tarde = [];
    const noche = [];

    for (const e of eventos) {
      if (!e.start.dateTime) {
        todoElDia.push(`• 📌 <b>${e.summary}</b> <i>(Todo el día)</i>`);
        continue;
      }

      const dInicio = new Date(e.start.dateTime);
      const hora24 = parseInt(
        new Intl.DateTimeFormat('en-US', {
          timeZone: 'America/Lima',
          hour: '2-digit',
          hour12: false
        }).format(dInicio),
        10
      );

      const inicioTxt = dInicio.toLocaleTimeString("es-PE", {
        timeZone: "America/Lima",
        hour: '2-digit',
        minute: '2-digit'
      });
      const finTxt = e.end.dateTime
        ? new Date(e.end.dateTime).toLocaleTimeString("es-PE", {
            timeZone: "America/Lima",
            hour: '2-digit',
            minute: '2-digit'
          })
        : "";
      const horarioTexto = finTxt ? `${inicioTxt} – ${finTxt}` : inicioTxt;
      const linea = `• <b>${e.summary}</b>\n   ⏰ ${horarioTexto}`;

      if (hora24 < 12) manana.push(linea);
      else if (hora24 < 18) tarde.push(linea);
      else noche.push(linea);
    }

    const secciones = [];
    if (todoElDia.length > 0) secciones.push(`📌 <b>Todo el día</b>\n${todoElDia.join("\n\n")}`);
    if (manana.length > 0) secciones.push(`🌅 <b>Mañana</b>\n${manana.join("\n\n")}`);
    if (tarde.length > 0) secciones.push(`🌤️ <b>Tarde</b>\n${tarde.join("\n\n")}`);
    if (noche.length > 0) secciones.push(`🌙 <b>Noche</b>\n${noche.join("\n\n")}`);

    salida = secciones.join("\n\n");
    if (!soloRestantes) {
      cacheCalendario.set(cacheKey, { data: salida, timestamp: ahora });
    }
    return salida;
  } catch (error) {
    console.error("Error leyendo Calendar:", error.message);
    return "No se pudo leer tu Google Calendar (verifica que compartiste permiso de editor).";
  }
}

module.exports = {
  agendarEvento,
  leerCalendarioDia,
  validarPermisoCalendar,
  invalidarCacheCalendar
};