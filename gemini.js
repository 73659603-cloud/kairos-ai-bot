const { GoogleGenerativeAI } = require("@google/generative-ai");
const { reglasBase } = require("./prompts");

async function procesarConIA(apiKeyUsuario, itemsAgrupados, userData) {
  try {
    const genAI = new GoogleGenerativeAI(apiKeyUsuario.trim());
    // Modelo gratuito activo
    const model = genAI.getGenerativeModel({ model: "gemini-3.6-flash" });

    const textos = [];
    const archivosMultimedia = [];

    // Separamos textos e inyectamos audios/fotos si el usuario los envió
    for (const item of itemsAgrupados) {
      if (typeof item === "string") {
        textos.push(item);
      } else if (item && item.tipo === "texto") {
        textos.push(item.contenido);
      } else if (item && item.inlineData) {
        archivosMultimedia.push({ inlineData: item.inlineData });
        if (item.caption) textos.push(item.caption);
      }
    }

    const mensajeActual = textos.length > 0 
      ? textos.join("\n") 
      : "Analiza el archivo multimedia (audio o imagen) adjunto y procede según tus reglas.";

    const prioridades = userData.prioridades_texto || "No especificadas";
    const resumenMemoria = userData.resumen_memoria || "Sin resumen previo.";
    const historial = userData.historial_activo || [];
    const metricas = userData.metricas_rendimiento || { cumplidos: 0, parciales: 0, fallidos: 0, total_checkins: 0 };

    // Fecha, día de la semana y hora exacta de Perú en vivo
    const ahoraPeru = new Date().toLocaleString("es-PE", { 
      timeZone: "America/Lima", 
      dateStyle: "full", 
      timeStyle: "short" 
    });

    const textoHistorial = historial.length > 0
      ? historial.map(h => `Estudiante: ${h.usuario}\nKAIROS AI: ${h.kairos}`).join("\n---\n")
      : "Inicio de la conversación.";

    const promptCompleto = `
${reglasBase}

=== FECHA Y HORA EXACTA ACTUAL (PERÚ) ===
Hoy es: ${ahoraPeru} (Usa esta fecha y hora como referencia exacta para calcular "hoy", "mañana", "en 1 hora", etc.)

=== PERFIL Y PRIORIDADES DEL ESTUDIANTE (FIREBASE) ===
${prioridades}

=== REGISTRO DE PROGRESO Y VICTORIAS EN FIREBASE (EVIDENCIA REAL) ===
Días cumplidos al 100%: ${metricas.cumplidos} | Días parciales: ${metricas.parciales} | Check-ins totales: ${metricas.total_checkins}

=== RESUMEN DE MEMORIA IMPORTANTE (LARGO PLAZO) ===
${resumenMemoria}

=== HISTORIAL RECIENTE DE LA CONVERSACIÓN (NO OLVIDAR) ===
${textoHistorial}

=== NUEVO MENSAJE / AUDIO DEL ESTUDIANTE ===
${mensajeActual}
`;

    // Enviamos el prompt + cualquier audio o imagen en 1 sola llamada para cuidar la capa gratuita
    const contenidoEnviar = [promptCompleto, ...archivosMultimedia];

    const result = await model.generateContent(contenidoEnviar);
    const response = await result.response;
    return response.text();
  } catch (error) {
    console.error("Error en Gemini:", error);
    return "⚠️ Hubo un problema temporal de conexión con la IA (puede ser límite de velocidad de la capa gratuita). Dale 15 segundos de respiro e intenta de nuevo.";
  }
}

module.exports = { procesarConIA };