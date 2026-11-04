const { GoogleGenerativeAI } = require("@google/generative-ai");
const { reglasBase } = require("./prompts");

async function procesarConIA(apiKeyUsuario, textosAgrupados) {
  try {
    const genAI = new GoogleGenerativeAI(apiKeyUsuario);
    // Usamos la versión indicada
    const model = genAI.getGenerativeModel({ model: "gemini-3.6-flash" });

    // Aquí luego añadiremos la lógica para que lea imágenes/audios
    const result = await model.generateContent([reglasBase, ...textosAgrupados]);
    const response = await result.response;
    
    return response.text();
  } catch (error) {
    console.error("Error en Gemini:", error);
    return "Hubo un error al procesar tu solicitud con la IA.";
  }
}

module.exports = { procesarConIA };
