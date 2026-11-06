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

// Guardar o actualizar datos de un usuario
async function saveUser(userId, data) {
  try {
    const userRef = db.collection('usuarios').doc(userId.toString());
    await userRef.set(data, { merge: true });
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

// Guardar mensajes en la memoria de Firebase y limpiar cada 7 días
async function actualizarMemoria(userId, mensajeUsuario, respuestaBot, nuevoResumenImportante = null) {
  try {
    const userData = await getUser(userId);
    if (!userData) return;

    const ahora = Date.now();
    const SIETE_DIAS_MS = 7 * 24 * 60 * 60 * 1000;
    const inicioSemana = userData.inicio_semana || ahora;

    let historial = userData.historial_activo || [];
    let resumen = userData.resumen_memoria || "Sin resumen previo.";

    // Si la IA extrajo algún dato clave nuevo para recordar siempre, actualizamos el resumen
    if (nuevoResumenImportante) {
      resumen = nuevoResumenImportante;
    }

    // Si ya pasaron 7 días, borramos el historial largo y dejamos solo el resumen importante
    if (ahora - inicioSemana >= SIETE_DIAS_MS) {
      historial = [];
      await saveUser(userId, {
        historial_activo: [],
        resumen_memoria: resumen,
        inicio_semana: ahora
      });
    }

    // Agregamos el turno actual a la conversación
    historial.push({
      usuario: mensajeUsuario,
      kairos: respuestaBot,
      fecha: new Date().toISOString()
    });

    // Mantenemos máximo los últimos 10 intercambios activos para no gastar tokens de más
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

// Obtener todos los usuarios registrados para los recordatorios de mañana y noche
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

// Actualizar el contador de rendimiento en Firebase (Check-in nocturno de la Ficha de Prototipo)
async function registrarLogro(userId, estadoCumplimiento) {
  try {
    const userData = await getUser(userId);
    const metricas = userData.metricas_rendimiento || { cumplidos: 0, parciales: 0, fallidos: 0, total_checkins: 0 };

    if (estadoCumplimiento === 'CUMPLIDO') metricas.cumplidos += 1;
    if (estadoCumplimiento === 'PARCIAL') metricas.parciales += 1;
    if (estadoCumplimiento === 'FALLIDO') metricas.fallidos += 1;
    metricas.total_checkins += 1;
    metricas.ultima_actualizacion = new Date().toISOString();

    await saveUser(userId, { metricas_rendimiento: metricas });
    return metricas;
  } catch (error) {
    console.error("Error registrando logro:", error);
    return null;
  }
}

module.exports = { db, getUser, saveUser, actualizarMemoria, getAllUsers, registrarLogro };