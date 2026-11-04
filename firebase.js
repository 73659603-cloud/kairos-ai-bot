const admin = require("firebase-admin");

// Leemos las credenciales que pusiste en Railway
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
    await userRef.set(data, { merge: true }); // merge: true actualiza sin borrar lo anterior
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

module.exports = { db, getUser, saveUser };