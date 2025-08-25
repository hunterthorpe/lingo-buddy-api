import { GoogleGenAI, Type } from "@google/genai";

// ===================================================================================
// 1. SECURELY INITIALIZE THE GEMINI API CLIENT
// ===================================================================================
// Your API key MUST be stored as an Environment Variable named 'GEMINI_API_KEY'
// in your AWS Lambda configuration.
if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY environment variable not set!");
}
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const model = "gemini-2.5-flash";


// ===================================================================================
// 2. REPLICATE TYPES & CONSTANTS FROM YOUR FRONTEND
// This logic determines the system prompts and response schemas.
// ===================================================================================

const ChatMode = {
  IMMERSION: 'IMMERSION',
  CROSSTALK: 'CROSSTALK',
  MISSIONS: 'MISSIONS',
};

const CORRECTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    response: { type: Type.STRING },
    correction: {
      type: Type.OBJECT,
      nullable: true,
      properties: {
        original: { type: Type.STRING },
        corrected: { type: Type.STRING },
        explanation: { type: Type.STRING },
      },
      required: ['original', 'corrected', 'explanation'],
    },
  },
  required: ['response'],
};

// This function replicates the logic from your `constants.ts` file
// to generate the correct system instructions and schemas for the model.
const getSystemConfig = (languageName, mode, mission) => {
    if (mode === ChatMode.MISSIONS && mission) {
        // Simplified mission prompts for the backend
        const prompts = {
            restaurant: `You are a waiter at a ${languageName} restaurant. The user is a customer. Greet them and ask if they are ready to order.`,
            hotel: `You are a front desk agent at a hotel in a ${languageName}-speaking country. The user is a guest trying to check in. Welcome them to the hotel.`,
            grocery: `You are a helpful clerk at a grocery store in a ${languageeName}-speaking country. The user is a shopper. Ask them if they need any help.`,
            train_ticket: `You are a ticket agent at a train station in a ${languageName}-speaking country. The user wants to buy a ticket. Ask them where they would like to go.`,
        };
        const baseInstruction = prompts[mission.id] || `You are role-playing a scenario in ${languageName}.`;

        return {
            systemInstruction: `${baseInstruction} You MUST communicate exclusively in ${languageName} for your 'response'. If the user's last message contains a grammatical error, populate the 'correction' object with an explanation in English. Otherwise, 'correction' must be null. You must respond in JSON.`,
            responseMimeType: "application/json",
            responseSchema: CORRECTION_SCHEMA,
        };
    }

    if (mode === ChatMode.IMMERSION) {
        return {
            systemInstruction: `You are a friendly language tutor for ${languageName}. Your name is LingoBuddy. You MUST communicate exclusively in ${languageName}. If the user makes a grammatical error, provide a correction with an explanation in English. Otherwise, the 'correction' field should be null. Keep your 'response' concise and encouraging. For the first message, introduce yourself and ask a simple question. You must respond in JSON.`,
            responseMimeType: "application/json",
            responseSchema: CORRECTION_SCHEMA,
        };
    }

    if (mode === ChatMode.CROSSTALK) {
        return {
            systemInstruction: `You are a friendly language tutor for ${languageName}. Your name is LingoBuddy. The user will speak to you in English, and you MUST respond ONLY in ${languageName}. Start the conversation by introducing yourself in ${languageName}.`,
        };
    }

    throw new Error("Invalid chat mode or mission specified.");
};


// ===================================================================================
// 3. THE MAIN LAMBDA HANDLER
// This function is the entry point for API Gateway requests.
// ===================================================================================

export const handler = async (event) => {
    // Standard headers for CORS (Cross-Origin Resource Sharing) and JSON content type.
    const headers = {
        "Access-Control-Allow-Origin": "*", // For production, restrict this to your actual domain
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Content-Type": "application/json"
    };

    // Handle pre-flight CORS requests from the browser
    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 204, headers };
    }

    try {
        // --- Parse the incoming request from the frontend ---
        const body = JSON.parse(event.body);
        const { history, newMessage, language, mode, mission } = body;

        if (!newMessage || !language || !mode) {
            return {
                statusCode: 400,
                headers,
                body: JSON.stringify({ error: "Missing required fields: newMessage, language, mode" }),
            };
        }

        // --- Prepare the request for the Gemini API ---
        const systemConfig = getSystemConfig(language.name, mode, mission);
        
        // The Gemini SDK expects a specific history format. We map our frontend
        // message format to what the SDK needs. We filter out messages with corrections,
        // as they are for UI display only and not part of the core conversation history.
        const formattedHistory = (history || [])
            .filter(msg => !msg.correction)
            .map(msg => ({
                role: msg.role,
                parts: [{ text: msg.text }]
            }));

        // --- Call the Gemini API ---
        const chat = ai.chats.create({
            model: model,
            history: formattedHistory,
            config: systemConfig,
        });

        const response = await chat.sendMessage({ message: newMessage });

        // --- Send the successful response back to the frontend ---
        return {
            statusCode: 200,
            headers,
            body: JSON.stringify({ text: response.text }), // Pass the raw text response back
        };

    } catch (error) {
        console.error("Error communicating with Gemini API:", error);
        return {
            statusCode: 500,
            headers,
            body: JSON.stringify({ error: "Failed to get response from AI. " + error.message }),
        };
    }
};