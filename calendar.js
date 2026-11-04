const { google } = require('googleapis');

// Aquí luego pondremos las credenciales de servicio para actuar en el calendario del usuario
async function agendarEvento(correoUsuario, detallesEvento) {
  // Lógica para crear el evento en el calendario que el usuario nos compartió
}

async function leerCalendarioDia(correoUsuario) {
  // Lógica para leer qué toca hoy y enviar el resumen matutino
}

module.exports = { agendarEvento, leerCalendarioDia };