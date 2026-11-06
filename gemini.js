const { GoogleGenerativeAI } = require("@google/generative-ai");
const { reglasBase } = require("./prompts");

async function procesarConIA(apiKeyUsuario, textosAgrupados, userData) {
  try {
    const genAI = new GoogleGenerativeAI(apiKeyUsuario.trim());
    // Usa el modelo exacto que tienes activo
    const model = genAI.getGenerativeModel({ model: "gemini-3.5-flash" });

    const mensajeActual = textosAgrupados.join("\n");
    const prioridades = userData.prioridades_texto || "No especificadas";
    const resumenMemoria = userData.resumen_memoria || "Sin resumen previo.";
    const historial = userData.historial_activo || [];

    // Obtenemos fecha, día de la semana y hora exacta de Perú en vivo
    const ahoraPeru = new Date().toLocaleString("es-PE", { 
      timeZone: "America/Lima", 
       dateStyle: "full", 
      timeStyle: "short" 
    });

    // Formateamos los últimos mensajes para que la IA nunca olvide el hilo de la conversación
    const textoHistorial = historial.length > 0
      ? historial.map(h => `Estudiante: ${h.usuario}\nKAIROS AI: ${h.kairos}`).join("\n---\n")
      : "Inicio de la conversación.";

    const promptCompleto = `
${reglasBase}

=== FECHA Y HORA EXACTA ACTUAL (PERÚ) ===
Hoy es: ${ahoraPeru} (Usa esta fecha y hora como referencia exacta para calcular "hoy", "mañana", "en 1 hora", etc.)

=== PERFIL Y PRIORIDADES DEL ESTUDIANTE (FIREBASE) ===
${prioridades}

=== RESUMEN DE MEMORIA IMPORTANTE (LARGO PLAZO) ===
${resumenMemoria}

=== HISTORIAL RECIENTE DE LA CONVERSACIÓN (NO OLVIDAR) ===
${textoHistorial}

=== NUEVO MENSAJE DEL ESTUDIANTE ===
${mensajeActual}
`;

    const result = await model.generateContent(promptCompleto);
    const response = await result.response;
    return response.text();
  } catch (error) {
    console.error("Error en Gemini:", error);
    return "⚠️ Hubo un problema temporal de conexión con la IA (puede ser alta demanda del servidor). Por favor, intenta enviarlo de nuevo en unos segundos.";
  }
}

module.exports = { procesarConIA };