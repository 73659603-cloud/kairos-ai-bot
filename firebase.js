const admin = require("firebase-admin");

// Railway nos dará las credenciales en formato JSON por variable de entorno
const serviceAccount = process.env.FIREBASE_CREDENTIALS 
  ? JSON.parse(process.env.FIREBASE_CREDENTIALS) 
  : null; // Si no hay, luego controlamos el error

if (serviceAccount) {
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
  });
}

const db = admin.firestore();

// Funciones base vacías para llenarlas después
async function getUser(userId) {
  // Aquí leeremos la llave, correo y estado del usuario
}

async function saveUser(userId, data) {
  // Aquí guardaremos los datos del onboarding
}

module.exports = { db, getUser, saveUser };