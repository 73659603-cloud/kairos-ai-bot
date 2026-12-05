const admin = require("firebase-admin");
const crypto = require("crypto");

const serviceAccount = process.env.FIREBASE_CREDENTIALS
  ? JSON.parse(process.env.FIREBASE_CREDENTIALS)
  : null;

if (serviceAccount) {
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
  });
  console.log("🔥 Firebase conectado exitosamente.");
} else {
  console.error("❌ No se encontraron credenciales de Firebase.");
}

const db = admin.firestore();
const SIETE_DIAS_MS = 7 * 24 * 60 * 60 * 1000;

// Módulos opcionales (todos apagados por defecto para que cada usuario active solo lo que use)
const MODULOS_DEFAULT = {
  calorias: { activo: false, meta: 1800 },  // límite máximo diario (kcal)
  proteina: { activo: false, meta: 130 },   // mínimo diario (g)
  agua: { activo: false, meta: 3000 },      // mínimo diario (ml)
  ejercicio: { activo: false, meta: 30 },   // mínimo diario (min)
  bloques: { activo: false, meta: 3 }       // mínimo diario (bloques de enfoque)
};

// Cifrado AES-256 opcional para proteger las API Keys de los usuarios
function obtenerClaveCifrado() {
  const secreto = process.env.ENCRYPTION_KEY;
  if (!secreto) return null;
  return crypto.createHash('sha256').update(secreto).digest();
}

function cifrarTexto(texto) {
  if (!texto || texto.startsWith("enc:")) return texto;
  const clave = obtenerClaveCifrado();
  if (!clave) return texto;
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', clave, iv);
  let cifrado = cipher.update(texto, 'utf8', 'hex');
  cifrado += cipher.final('hex');
  return `enc:${iv.toString('hex')}:${cifrado}`;
}

function descifrarTexto(texto) {
  if (!texto || !texto.startsWith("enc:")) return texto;
  const clave = obtenerClaveCifrado();
  if (!clave) return texto;
  try {
    const partes = texto.split(':');
    const iv = Buffer.from(partes[1], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-cbc', clave, iv);
    let descifrado = decipher.update(partes[2], 'hex', 'utf8');
    descifrado += decipher.final('utf8');
    return descifrado;
  } catch (e) {
    console.error("Error descifrando API Key:", e.message);
    return texto;
  }
}

function obtenerFechaHoyPeru(desfaseDias = 0) {
  const fecha = new Date(Date.now() + desfaseDias * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(fecha);
}

// Normaliza y devuelve los módulos de cualquier usuario (compatible con cuentas anteriores)
function obtenerModulosUsuario(userData = {}) {
  const guardados = (userData && userData.modulos) ? userData.modulos : {};
  const resultado = {};
  for (const clave of Object.keys(MODULOS_DEFAULT)) {
    const def = MODULOS_DEFAULT[clave];
    const actual = guardados[clave] || {};
    resultado[clave] = {
      activo: Boolean(actual.activo),
      meta: Number(actual.meta) > 0 ? Number(actual.meta) : def.meta
    };
  }
  return resultado;
}

function tieneAlgunModuloActivo(modulos) {
  return Object.values(modulos || {}).some(m => m && m.activo);
}

// Guardar o actualizar datos de un usuario
async function saveUser(userId, data) {
  try {
    const payload = { ...data, ultima_actividad: Date.now() };
    if (payload.gemini_api_key) {
      payload.gemini_api_key = cifrarTexto(payload.gemini_api_key);
    }
    const userRef = db.collection('usuarios').doc(userId.toString());
    await userRef.set(payload, { merge: true });
    return true;
  } catch (error) {
    console.error("Error guardando en Firebase:", error);
    return false;
  }
}

// Leer datos de un usuario
async function getUser(userId) {
  try {
    const userRef = db.collection('usuarios').doc(userId.toString());
    const doc = await userRef.get();
    if (!doc.exists) return null;
    const data = doc.data();
    if (data && data.gemini_api_key) {
      data.gemini_api_key = descifrarTexto(data.gemini_api_key);
    }
    return data;
  } catch (error) {
    console.error("Error leyendo de Firebase:", error);
    return null;
  }
}

// Guardar mensajes en la memoria de Firebase (máximo 6 turnos)
async function actualizarMemoria(userId, mensajeUsuario, respuestaBot, nuevoResumenImportante = null) {
  try {
    const userData = await getUser(userId);
    if (!userData) return;

    const ahora = Date.now();
    let inicioSemana = userData.inicio_semana || ahora;
    let historial = userData.historial_activo || [];
    let resumen = userData.resumen_memoria || "Sin notas activas.";

    if (nuevoResumenImportante) {
      resumen = nuevoResumenImportante;
    }

    if (ahora - inicioSemana >= SIETE_DIAS_MS) {
      historial = [];
      inicioSemana = ahora;
    }

    const respuestaCompacta = respuestaBot && respuestaBot.length > 400
      ? respuestaBot.slice(0, 400) + "..."
      : respuestaBot;

    historial.push({
      usuario: mensajeUsuario,
      kairos: respuestaCompacta,
      fecha: new Date().toISOString()
    });

    if (historial.length > 6) {
      historial = historial.slice(-6);
    }

    await saveUser(userId, {
      historial_activo: historial,
      resumen_memoria: resumen,
      inicio_semana: inicioSemana
    });
  } catch (error) {
    console.error("Error actualizando memoria en Firebase:", error);
  }
}

// Obtener todos los usuarios registrados
async function getAllUsers() {
  try {
    const snapshot = await db.collection('usuarios').where('registrado', '==', true).get();
    const usuarios = [];
    snapshot.forEach(doc => {
      const data = doc.data();
      if (data && data.gemini_api_key) {
        data.gemini_api_key = descifrarTexto(data.gemini_api_key);
      }
      usuarios.push(data);
    });
    return usuarios;
  } catch (error) {
    console.error("Error obteniendo todos los usuarios:", error);
    return [];
  }
}

// Limpieza SEGURA: tras 7 días de inactividad solo vacía historial antiguo
async function limpiarUsuariosInactivos() {
  try {
    const ahora = Date.now();
    const snapshot = await db.collection('usuarios').get();
    let limpiados = 0;

    for (const doc of snapshot.docs) {
      const data = doc.data();
      const ultimaVez = data.ultima_actividad || data.inicio_semana || 0;
      const tieneHistorial = Array.isArray(data.historial_activo) && data.historial_activo.length > 0;

      if (ultimaVez > 0 && (ahora - ultimaVez >= SIETE_DIAS_MS) && tieneHistorial) {
        await doc.ref.set({
          historial_activo: [],
          eventos_pendientes: null
        }, { merge: true });
        limpiados++;
      }
    }
    if (limpiados > 0) {
      console.log(`🧹 Limpieza segura Firebase: historial vaciado en ${limpiados} cuenta(s) inactiva(s).`);
    }
  } catch (error) {
    console.error("Error limpiando historiales inactivos:", error);
  }
}

// Estructura base de métricas acumuladas (compatibles con cuentas existentes)
function obtenerMetricasBase(actual = {}) {
  return {
    cumplidos: actual.cumplidos || 0,
    parciales: actual.parciales || 0,
    fallidos: actual.fallidos || 0,
    total_checkins: actual.total_checkins || 0,
    semana_cumplidos: actual.semana_cumplidos || 0,
    semana_parciales: actual.semana_parciales || 0,
    semana_fallidos: actual.semana_fallidos || 0,
    bloques_estudio: actual.bloques_estudio || 0,
    minutos_ejercicio: actual.minutos_ejercicio || 0,
    dias_deficit_ok: actual.dias_deficit_ok || 0,
    dias_deficit_fallo: actual.dias_deficit_fallo || 0,
    dias_proteina_ok: actual.dias_proteina_ok || 0,
    dias_proteina_fallo: actual.dias_proteina_fallo || 0,
    dias_agua_ok: actual.dias_agua_ok || 0,
    dias_agua_fallo: actual.dias_agua_fallo || 0,
    dias_ejercicio_ok: actual.dias_ejercicio_ok || 0,
    dias_ejercicio_fallo: actual.dias_ejercicio_fallo || 0,
    dias_bloques_ok: actual.dias_bloques_ok || 0,
    dias_bloques_fallo: actual.dias_bloques_fallo || 0,
    retrocesos: actual.retrocesos || 0,
    peso_actual: actual.peso_actual || null,
    ultima_actualizacion: new Date().toISOString()
  };
}

// Contadores temporales de HOY (generales para cualquier usuario con módulos activos)
function obtenerDiarioBase(actual = {}) {
  const hoy = obtenerFechaHoyPeru();
  if (!actual || actual.fecha !== hoy) {
    return {
      fecha: hoy,
      kcal_hoy: 0,
      proteina_hoy_g: 0,
      agua_hoy_ml: 0,
      ejercicio_hoy_min: 0,
      bloques_hoy: 0,
      evaluado: false
    };
  }
  return {
    fecha: actual.fecha,
    kcal_hoy: actual.kcal_hoy || 0,
    proteina_hoy_g: actual.proteina_hoy_g || 0,
    agua_hoy_ml: actual.agua_hoy_ml || 0,
    ejercicio_hoy_min: actual.ejercicio_hoy_min || 0,
    bloques_hoy: actual.bloques_hoy || 0,
    evaluado: Boolean(actual.evaluado)
  };
}

// Evalúa los contadores diarios de un día pendiente según las metas personalizadas del usuario
function aplicarEvaluacionDiariaSiPendiente(metricas, diarioPrevio, modulos) {
  if (!diarioPrevio || diarioPrevio.evaluado) return;

  const kcal = Number(diarioPrevio.kcal_hoy) || 0;
  const proteina = Number(diarioPrevio.proteina_hoy_g) || 0;
  const agua = Number(diarioPrevio.agua_hoy_ml) || 0;
  const ejercicio = Number(diarioPrevio.ejercicio_hoy_min) || 0;
  const bloques = Number(diarioPrevio.bloques_hoy) || 0;

  if (modulos.calorias.activo && kcal > 0) {
    if (kcal <= modulos.calorias.meta) metricas.dias_deficit_ok += 1;
    else metricas.dias_deficit_fallo += 1;
  }
  if (modulos.proteina.activo && proteina > 0) {
    if (proteina >= modulos.proteina.meta) metricas.dias_proteina_ok += 1;
    else metricas.dias_proteina_fallo += 1;
  }
  if (modulos.agua.activo && agua > 0) {
    if (agua >= modulos.agua.meta) metricas.dias_agua_ok += 1;
    else metricas.dias_agua_fallo += 1;
  }
  if (modulos.ejercicio.activo && ejercicio > 0) {
    if (ejercicio >= modulos.ejercicio.meta) metricas.dias_ejercicio_ok += 1;
    else metricas.dias_ejercicio_fallo += 1;
  }
  if (modulos.bloques.activo && bloques > 0) {
    if (bloques >= modulos.bloques.meta) metricas.dias_bloques_ok += 1;
    else metricas.dias_bloques_fallo += 1;
  }
}

// Cierre nocturno automático (11:55 PM) para TODOS los usuarios con módulos activos
async function evaluarYCerrarDiaUsuarios() {
  try {
    const snapshot = await db.collection('usuarios').where('registrado', '==', true).get();
    const hoy = obtenerFechaHoyPeru();
    let cerrados = 0;

    for (const doc of snapshot.docs) {
      const data = doc.data();
      const modulos = obtenerModulosUsuario(data);
      if (!tieneAlgunModuloActivo(modulos)) continue;

      const diario = data.diario;
      if (!diario || diario.evaluado) continue;

      const metricas = obtenerMetricasBase(data.metricas_rendimiento);
      aplicarEvaluacionDiariaSiPendiente(metricas, diario, modulos);

      await doc.ref.set({
        metricas_rendimiento: metricas,
        diario: {
          fecha: hoy,
          kcal_hoy: 0,
          proteina_hoy_g: 0,
          agua_hoy_ml: 0,
          ejercicio_hoy_min: 0,
          bloques_hoy: 0,
          evaluado: true
        }
      }, { merge: true });
      cerrados++;
    }

    if (cerrados > 0) {
      console.log(`🌙 Cierre automático diario completado en ${cerrados} cuenta(s).`);
    }
  } catch (error) {
    console.error("Error en cierre diario de usuarios:", error);
  }
}

// Actualizar el contador de rendimiento en Firebase (Check-in nocturno — sin rachas frágiles)
async function registrarLogro(userId, estadoCumplimiento) {
  try {
    const userData = await getUser(userId);
    if (!userData) return null;

    const metricas = obtenerMetricasBase(userData.metricas_rendimiento);

    if (estadoCumplimiento === 'CUMPLIDO') {
      metricas.cumplidos += 1;
      metricas.semana_cumplidos += 1;
    } else if (estadoCumplimiento === 'PARCIAL') {
      metricas.parciales += 1;
      metricas.semana_parciales += 1;
    } else if (estadoCumplimiento === 'FALLIDO') {
      metricas.fallidos += 1;
      metricas.semana_fallidos += 1;
      metricas.retrocesos += 1;
    }
    metricas.total_checkins += 1;

    await saveUser(userId, { metricas_rendimiento: metricas });
    return metricas;
  } catch (error) {
    console.error("Error registrando logro:", error);
    return null;
  }
}

// Reinicia los contadores semanales cada domingo
async function reiniciarContadoresSemanales(userId) {
  try {
    const userData = await getUser(userId);
    if (!userData) return;
    const metricas = obtenerMetricasBase(userData.metricas_rendimiento);
    metricas.semana_cumplidos = 0;
    metricas.semana_parciales = 0;
    metricas.semana_fallidos = 0;
    await saveUser(userId, { metricas_rendimiento: metricas });
  } catch (error) {
    console.error("Error reiniciando contadores semanales:", error);
  }
}

// Limpia el historial de áreas dejando únicamente los últimos 7 días
function limpiarRegistroAreas7Dias(registro = {}) {
  const fechaLimite = obtenerFechaHoyPeru(-6); // hoy + 6 días atrás = 7 días
  const limpio = {};
  for (const [fecha, areas] of Object.entries(registro || {})) {
    if (fecha >= fechaLimite && areas && typeof areas === 'object' && Object.keys(areas).length > 0) {
      limpio[fecha] = areas;
    }
  }
  return limpio;
}

// Genera el resumen de balance de los últimos 7 días para Gemini y /progreso
function obtenerResumenBalance7Dias(registroAreas = {}) {
  const limpio = limpiarRegistroAreas7Dias(registroAreas);
  const fechas = Object.keys(limpio).sort();
  if (fechas.length === 0) {
    return "Sin actividad registrada por áreas/proyectos en los últimos 7 días.";
  }

  const acumulado = {};
  let totalUnidades = 0;

  for (const fecha of fechas) {
    for (const [area, unidades] of Object.entries(limpio[fecha])) {
      const val = Number(unidades) || 0;
      if (val <= 0) continue;
      if (!acumulado[area]) {
        acumulado[area] = { unidades: 0, dias: 0, ultimaFecha: fecha };
      }
      acumulado[area].unidades += val;
      acumulado[area].dias += 1;
      if (fecha > acumulado[area].ultimaFecha) {
        acumulado[area].ultimaFecha = fecha;
      }
      totalUnidades += val;
    }
  }

  const lista = Object.entries(acumulado).sort((a, b) => b[1].unidades - a[1].unidades);
  if (lista.length === 0) {
    return "Sin actividad registrada por áreas/proyectos en los últimos 7 días.";
  }

  return lista.map(([area, info]) => {
    const pct = totalUnidades > 0 ? Math.round((info.unidades / totalUnidades) * 100) : 0;
    return `• ${area}: ${info.unidades} avance(s) en ${info.dias} día(s) (${pct}% del esfuerzo registrado | último: ${info.ultimaFecha})`;
  }).join("\n");
}

// Registra avances, correcciones (permite negativos !== 0), contadores diarios y balance de áreas
async function registrarProgresoDetallado(userId, datos = {}) {
  try {
    const userData = await getUser(userId);
    if (!userData) return null;

    const modulos = obtenerModulosUsuario(userData);
    const metricas = obtenerMetricasBase(userData.metricas_rendimiento);
    const hoy = obtenerFechaHoyPeru();

    let diario = userData.diario;
    if (diario && diario.fecha !== hoy && !diario.evaluado && tieneAlgunModuloActivo(modulos)) {
      aplicarEvaluacionDiariaSiPendiente(metricas, diario, modulos);
    }
    diario = obtenerDiarioBase(diario);

    let huboCambioDiario = false;

    const deltaBloques = Number(datos.bloques_estudio);
    if (!isNaN(deltaBloques) && deltaBloques !== 0) {
      metricas.bloques_estudio = Math.max(0, metricas.bloques_estudio + Math.round(deltaBloques));
      diario.bloques_hoy = Math.max(0, diario.bloques_hoy + Math.round(deltaBloques));
      huboCambioDiario = true;
    }

    const deltaEjercicio = Number(datos.minutos_ejercicio);
    if (!isNaN(deltaEjercicio) && deltaEjercicio !== 0) {
      metricas.minutos_ejercicio = Math.max(0, metricas.minutos_ejercicio + Math.round(deltaEjercicio));
      diario.ejercicio_hoy_min = Math.max(0, diario.ejercicio_hoy_min + Math.round(deltaEjercicio));
      huboCambioDiario = true;
    }

    const deltaRetrocesos = Number(datos.retrocesos);
    if (!isNaN(deltaRetrocesos) && deltaRetrocesos !== 0) {
      metricas.retrocesos = Math.max(0, metricas.retrocesos + Math.round(deltaRetrocesos));
    }

    if (datos.peso && Number(datos.peso) > 30) {
      metricas.peso_actual = Number(datos.peso);
    }

    if (modulos.calorias.activo) {
      const deltaKcal = Number(datos.kcal_sumar);
      if (!isNaN(deltaKcal) && deltaKcal !== 0) {
        diario.kcal_hoy = Math.max(0, diario.kcal_hoy + Math.round(deltaKcal));
        huboCambioDiario = true;
      }
    }

    if (modulos.proteina.activo) {
      const deltaProt = Number(datos.proteina_sumar !== undefined ? datos.proteina_sumar : datos.proteina_g_sumar);
      if (!isNaN(deltaProt) && deltaProt !== 0) {
        diario.proteina_hoy_g = Math.max(0, diario.proteina_hoy_g + Math.round(deltaProt));
        huboCambioDiario = true;
      }
    }

    if (modulos.agua.activo) {
      const deltaAgua = Number(datos.agua_ml_sumar);
      if (!isNaN(deltaAgua) && deltaAgua !== 0) {
        diario.agua_hoy_ml = Math.max(0, diario.agua_hoy_ml + Math.round(deltaAgua));
        huboCambioDiario = true;
      }
    }

    if (huboCambioDiario) {
      diario.evaluado = false;
    }

    // Actualizar memoria de balance por áreas/proyectos (últimos 7 días)
    const registroAreas = limpiarRegistroAreas7Dias(userData.registro_areas_7d);
    let areasLista = [];
    if (Array.isArray(datos.areas)) {
      areasLista = datos.areas;
    } else if (typeof datos.area === 'string' && datos.area.trim()) {
      areasLista = [{ nombre: datos.area.trim(), unidades: Number(datos.unidades) || 1 }];
    }

    if (areasLista.length > 0) {
      if (!registroAreas[hoy]) registroAreas[hoy] = {};
      for (const item of areasLista) {
        const nombre = (item && item.nombre) ? String(item.nombre).trim().slice(0, 40) : "";
        const unidades = Number(item && item.unidades !== undefined ? item.unidades : 1);
        if (!nombre || isNaN(unidades) || unidades === 0) continue;

        const nuevoValor = Math.max(0, (Number(registroAreas[hoy][nombre]) || 0) + unidades);
        if (nuevoValor === 0) {
          delete registroAreas[hoy][nombre];
        } else {
          registroAreas[hoy][nombre] = Math.round(nuevoValor * 10) / 10;
        }
      }
    }

    const payloadGuardar = {
      metricas_rendimiento: metricas,
      diario,
      registro_areas_7d: registroAreas
    };

    await saveUser(userId, payloadGuardar);
    return metricas;
  } catch (error) {
    console.error("Error registrando progreso detallado:", error);
    return null;
  }
}

module.exports = {
  db,
  getUser,
  saveUser,
  actualizarMemoria,
  getAllUsers,
  registrarLogro,
  registrarProgresoDetallado,
  reiniciarContadoresSemanales,
  limpiarUsuariosInactivos,
  evaluarYCerrarDiaUsuarios,
  obtenerFechaHoyPeru,
  obtenerModulosUsuario,
  tieneAlgunModuloActivo,
  obtenerDiarioBase,
  obtenerResumenBalance7Dias,
  MODULOS_DEFAULT
};