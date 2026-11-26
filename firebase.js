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

// Metas diarias de Heldyn
const META_KCAL_HELDYN = 1800;
const META_PROTEINA_G_HELDYN = 130;
const META_AGUA_ML_HELDYN = 3000;

// Cifrado AES-256 opcional para proteger las API Keys de los usuarios
// Si defines ENCRYPTION_KEY en Oracle, cifra automáticamente; si no, funciona en modo compatible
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

function obtenerFechaHoyPeru() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

// Guardar o actualizar datos de un usuario (actualiza siempre su última actividad)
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
    if (!doc.exists) {
      return null;
    }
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

// Buscar si ya existe un usuario con Modo Heldyn activo (para proteger el comando /heldyn)
async function obtenerUsuarioHeldyn() {
  try {
    const snapshot = await db.collection('usuarios').where('es_heldyn', '==', true).limit(1).get();
    if (snapshot.empty) return null;
    return snapshot.docs[0].data();
  } catch (error) {
    console.error("Error buscando usuario Heldyn:", error);
    return null;
  }
}

// Guardar mensajes en la memoria de Firebase (máximo 6 turnos para ahorrar tokens)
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

// Limpieza SEGURA: tras 7 días de inactividad solo vacía el historial antiguo, NUNCA borra la cuenta ni métricas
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
      console.log(`🧹 Limpieza segura Firebase: historial vaciado en ${limpiados} cuenta(s) inactiva(s) por 7 días.`);
    }
  } catch (error) {
    console.error("Error limpiando historiales inactivos:", error);
  }
}

// Estructura base de métricas honestas (avances, retrocesos, rachas y semana actual)
function obtenerMetricasBase(actual = {}) {
  return {
    cumplidos: actual.cumplidos || 0,
    parciales: actual.parciales || 0,
    fallidos: actual.fallidos || 0,
    total_checkins: actual.total_checkins || 0,
    racha_actual: actual.racha_actual || 0,
    mejor_racha: actual.mejor_racha || 0,
    semana_cumplidos: actual.semana_cumplidos || 0,
    semana_parciales: actual.semana_parciales || 0,
    semana_fallidos: actual.semana_fallidos || 0,
    bloques_estudio: actual.bloques_estudio || 0,
    minutos_ejercicio: actual.minutos_ejercicio || 0,
    dias_habitos_ok: actual.dias_habitos_ok || 0,
    dias_deficit_ok: actual.dias_deficit_ok || 0,
    dias_deficit_fallo: actual.dias_deficit_fallo || 0,
    dias_proteina_ok: actual.dias_proteina_ok || 0,
    dias_proteina_fallo: actual.dias_proteina_fallo || 0,
    dias_agua_ok: actual.dias_agua_ok || 0,
    dias_agua_fallo: actual.dias_agua_fallo || 0,
    retrocesos: actual.retrocesos || 0,
    peso_actual: actual.peso_actual || null,
    ultima_actualizacion: new Date().toISOString()
  };
}

// Estructura del contador temporal de HOY (solo para Heldyn)
function obtenerDiarioBase(actual = {}) {
  const hoy = obtenerFechaHoyPeru();
  if (!actual || actual.fecha !== hoy) {
    return {
      fecha: hoy,
      kcal_hoy: 0,
      proteina_hoy_g: 0,
      agua_hoy_ml: 0,
      evaluado: false
    };
  }
  return {
    fecha: actual.fecha,
    kcal_hoy: actual.kcal_hoy || 0,
    proteina_hoy_g: actual.proteina_hoy_g || 0,
    agua_hoy_ml: actual.agua_hoy_ml || 0,
    evaluado: Boolean(actual.evaluado)
  };
}

// Aplica el cierre matemático del día anterior si cambió la fecha y aún no se evaluó
function aplicarEvaluacionDiariaSiPendiente(metricas, diarioPrevio) {
  if (!diarioPrevio || diarioPrevio.evaluado) return;
  const kcal = Number(diarioPrevio.kcal_hoy) || 0;
  const proteina = Number(diarioPrevio.proteina_hoy_g) || 0;
  const agua = Number(diarioPrevio.agua_hoy_ml) || 0;

  if (kcal > 0) {
    if (kcal <= META_KCAL_HELDYN) metricas.dias_deficit_ok += 1;
    else metricas.dias_deficit_fallo += 1;
  }
  if (proteina > 0) {
    if (proteina >= META_PROTEINA_G_HELDYN) metricas.dias_proteina_ok += 1;
    else metricas.dias_proteina_fallo += 1;
  }
  if (agua > 0) {
    if (agua >= META_AGUA_ML_HELDYN) metricas.dias_agua_ok += 1;
    else metricas.dias_agua_fallo += 1;
  }
}

// Cierre nocturno automático (11:55 PM) para Heldyn: evalúa déficit, proteína y agua de hoy y deja todo en 0 para mañana
async function evaluarYCerrarDiaHeldyn() {
  try {
    const snapshot = await db.collection('usuarios').where('es_heldyn', '==', true).get();
    const hoy = obtenerFechaHoyPeru();

    for (const doc of snapshot.docs) {
      const data = doc.data();
      const diario = data.diario;
      if (!diario || diario.evaluado) continue;

      const metricas = obtenerMetricasBase(data.metricas_rendimiento);
      aplicarEvaluacionDiariaSiPendiente(metricas, diario);

      await doc.ref.set({
        metricas_rendimiento: metricas,
        diario: {
          fecha: hoy,
          kcal_hoy: 0,
          proteina_hoy_g: 0,
          agua_hoy_ml: 0,
          evaluado: true
        }
      }, { merge: true });

      console.log(`🌙 Cierre automático Heldyn (${doc.id}): déficit, proteína y agua evaluados y reiniciados.`);
    }
  } catch (error) {
    console.error("Error en cierre diario Heldyn:", error);
  }
}

// Actualizar el contador de rendimiento en Firebase (Check-in nocturno)
async function registrarLogro(userId, estadoCumplimiento) {
  try {
    const userData = await getUser(userId);
    if (!userData) return null;

    const metricas = obtenerMetricasBase(userData.metricas_rendimiento);

    if (estadoCumplimiento === 'CUMPLIDO') {
      metricas.cumplidos += 1;
      metricas.semana_cumplidos += 1;
      metricas.racha_actual += 1;
      if (metricas.racha_actual > metricas.mejor_racha) {
        metricas.mejor_racha = metricas.racha_actual;
      }
    }
    if (estadoCumplimiento === 'PARCIAL') {
      metricas.parciales += 1;
      metricas.semana_parciales += 1;
      metricas.racha_actual += 1;
      if (metricas.racha_actual > metricas.mejor_racha) {
        metricas.mejor_racha = metricas.racha_actual;
      }
    }
    if (estadoCumplimiento === 'FALLIDO') {
      metricas.fallidos += 1;
      metricas.semana_fallidos += 1;
      metricas.retrocesos += 1;
      metricas.racha_actual = 0;
    }
    metricas.total_checkins += 1;

    await saveUser(userId, { metricas_rendimiento: metricas });
    return metricas;
  } catch (error) {
    console.error("Error registrando logro:", error);
    return null;
  }
}

// Reinicia los contadores semanales cada domingo después de enviar el resumen semanal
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

// Registrar avances específicos, retrocesos y (para Heldyn) suma matemática exacta de calorías, proteína y agua
async function registrarProgresoDetallado(userId, datos = {}) {
  try {
    const userData = await getUser(userId);
    if (!userData) return null;

    const metricas = obtenerMetricasBase(userData.metricas_rendimiento);
    const hoy = obtenerFechaHoyPeru();

    let diario = userData.diario;
    if (userData.es_heldyn) {
      if (diario && diario.fecha !== hoy && !diario.evaluado) {
        aplicarEvaluacionDiariaSiPendiente(metricas, diario);
      }
      diario = obtenerDiarioBase(diario);
    }

    if (Number(datos.bloques_estudio) > 0) {
      metricas.bloques_estudio += Number(datos.bloques_estudio);
    }
    if (Number(datos.minutos_ejercicio) > 0) {
      metricas.minutos_ejercicio += Number(datos.minutos_ejercicio);
    }
    if (Number(datos.habitos_ok) > 0 || datos.habitos_ok === true) {
      metricas.dias_habitos_ok += 1;
    }
    if (Number(datos.retrocesos) > 0) {
      metricas.retrocesos += Number(datos.retrocesos);
    }
    if (datos.peso && Number(datos.peso) > 30) {
      metricas.peso_actual = Number(datos.peso);
    }

    const payloadGuardar = { metricas_rendimiento: metricas };

    if (userData.es_heldyn) {
      if (Number(datos.kcal_sumar) > 0) {
        diario.kcal_hoy += Math.round(Number(datos.kcal_sumar));
        diario.evaluado = false;
      }
      const proteinaAgregar = Number(datos.proteina_sumar || datos.proteina_g_sumar);
      if (proteinaAgregar > 0) {
        diario.proteina_hoy_g += Math.round(proteinaAgregar);
        diario.evaluado = false;
      }
      if (Number(datos.agua_ml_sumar) > 0) {
        diario.agua_hoy_ml += Math.round(Number(datos.agua_ml_sumar));
        diario.evaluado = false;
      }
      payloadGuardar.diario = diario;
    }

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
  evaluarYCerrarDiaHeldyn,
  obtenerUsuarioHeldyn,
  obtenerFechaHoyPeru
};