const admin = require("firebase-admin");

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

// Guardar o actualizar datos de un usuario (actualiza siempre su última actividad)
async function saveUser(userId, data) {
  try {
    const userRef = db.collection('usuarios').doc(userId.toString());
    await userRef.set({
      ...data,
      ultima_actividad: Date.now()
    }, { merge: true });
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
    return doc.data();
  } catch (error) {
    console.error("Error leyendo de Firebase:", error);
    return null;
  }
}

// Guardar mensajes en la memoria de Firebase y comprimir cada 7 días
async function actualizarMemoria(userId, mensajeUsuario, respuestaBot, nuevoResumenImportante = null) {
  try {
    const userData = await getUser(userId);
    if (!userData) return;

    const ahora = Date.now();
    let inicioSemana = userData.inicio_semana || ahora;
    let historial = userData.historial_activo || [];
    let resumen = userData.resumen_memoria || "Sin resumen previo.";

    if (nuevoResumenImportante) {
      resumen = nuevoResumenImportante;
    }

    // Si ya pasaron 7 días, limpiamos el historial largo y reiniciamos el contador semanal correctamente
    if (ahora - inicioSemana >= SIETE_DIAS_MS) {
      historial = [];
      inicioSemana = ahora;
    }

    historial.push({
      usuario: mensajeUsuario,
      kairos: respuestaBot,
      fecha: new Date().toISOString()
    });

    if (historial.length > 10) {
      historial = historial.slice(-10);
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
    snapshot.forEach(doc => usuarios.push(doc.data()));
    return usuarios;
  } catch (error) {
    console.error("Error obteniendo todos los usuarios:", error);
    return [];
  }
}

// Eliminar automáticamente de Firebase a los usuarios que lleven 7 días inactivos
async function limpiarUsuariosInactivos() {
  try {
    const ahora = Date.now();
    const snapshot = await db.collection('usuarios').get();
    let eliminados = 0;

    for (const doc of snapshot.docs) {
      const data = doc.data();
      const ultimaVez = data.ultima_actividad || data.inicio_semana || 0;
      if (ultimaVez > 0 && (ahora - ultimaVez >= SIETE_DIAS_MS)) {
        await doc.ref.delete();
        eliminados++;
      }
    }
    if (eliminados > 0) {
      console.log(`🧹 Limpieza Firebase: ${eliminados} usuario(s) inactivo(s) por 7 días eliminado(s).`);
    }
  } catch (error) {
    console.error("Error limpiando usuarios inactivos:", error);
  }
}

// Estructura base de métricas honestas (avances y retrocesos)
function obtenerMetricasBase(actual = {}) {
  return {
    cumplidos: actual.cumplidos || 0,
    parciales: actual.parciales || 0,
    fallidos: actual.fallidos || 0,
    total_checkins: actual.total_checkins || 0,
    bloques_estudio: actual.bloques_estudio || 0,
    minutos_ejercicio: actual.minutos_ejercicio || 0,
    dias_habitos_ok: actual.dias_habitos_ok || 0,
    retrocesos: actual.retrocesos || 0,
    peso_actual: actual.peso_actual || null,
    ultima_actualizacion: new Date().toISOString()
  };
}

// Actualizar el contador de rendimiento en Firebase (Check-in nocturno)
async function registrarLogro(userId, estadoCumplimiento) {
  try {
    const userData = await getUser(userId);
    if (!userData) return null;

    const metricas = obtenerMetricasBase(userData.metricas_rendimiento);

    if (estadoCumplimiento === 'CUMPLIDO') metricas.cumplidos += 1;
    if (estadoCumplimiento === 'PARCIAL') metricas.parciales += 1;
    if (estadoCumplimiento === 'FALLIDO') {
      metricas.fallidos += 1;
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

// Registrar avances específicos (estudio, minutos de ejercicio, hábitos, peso) o retrocesos reportados a la IA
async function registrarProgresoDetallado(userId, datos = {}) {
  try {
    const userData = await getUser(userId);
    if (!userData) return null;

    const metricas = obtenerMetricasBase(userData.metricas_rendimiento);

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

    await saveUser(userId, { metricas_rendimiento: metricas });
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
  limpiarUsuariosInactivos 
};
