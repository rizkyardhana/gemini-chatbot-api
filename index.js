import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import { GoogleGenAI } from '@google/genai';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

// ==================== SETUP ES MODULES ====================
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ==================== INIT APP ====================
const app = express();
const PORT = process.env.PORT || 3000;

// ==================== UPLOAD FOLDER ====================
const UPLOAD_DIR = path.join(__dirname, 'uploads');
fs.mkdir(UPLOAD_DIR, { recursive: true })
  .then(() => console.log(`✅ Upload directory ready at ${UPLOAD_DIR}`))
  .catch(console.error);

// ==================== MULTER CONFIG ====================
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOAD_DIR);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } });

// ==================== GEMINI AI ====================
console.log('API Key exists:', process.env.GEMINI_API_KEY ? 'YES' : 'NO');
console.log('API Key length:', process.env.GEMINI_API_KEY ? process.env.GEMINI_API_KEY.length : 0);

const AVAILABLE_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.5-pro",
  "gemini-2.0-flash",
  "gemini-2.0-flash-lite",
  "gemini-2.5-flash-lite"
];

// Validasi dan fallback model - pastikan hanya menggunakan model yang valid
const DEFAULT_MODEL = "gemini-2.0-flash";
const envModel = process.env.GEMINI_MODEL;

// Validasi model dari environment
function getValidModel(modelName) {
  if (!modelName) return DEFAULT_MODEL;
  if (AVAILABLE_MODELS.includes(modelName)) return modelName;
  
  console.warn(`⚠️ Model "${modelName}" is not available. Using default: ${DEFAULT_MODEL}`);
  console.warn(`Available models: ${AVAILABLE_MODELS.join(', ')}`);
  return DEFAULT_MODEL;
}

// Gunakan variabel instead of const agar bisa diganti saat runtime
let currentModel = getValidModel(envModel);
console.log('Using model:', currentModel);

// Helper function untuk mendapatkan model saat ini
function getCurrentModel() {
  return currentModel;
}

function setCurrentModel(model) {
  currentModel = model;
}

// Initialize Google Generative AI (using new @google/genai package with v1 API)
const genAI = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, apiVersion: 'v1' });

// Helper function to get model
function getModel(modelName) {
  // The new API uses genAI.models directly
  return {
    generateContent: async (contents) => {
      return await genAI.models.generateContent({
        model: modelName,
        contents: contents
      });
    }
  };
}

// ==================== CONVERSATION HISTORY ====================
const conversationHistory = new Map();
const MAX_HISTORY_PER_SESSION = 20;

function getConversationHistory(sessionId) {
  return conversationHistory.get(sessionId) || [];
}

function addToHistory(sessionId, role, content) {
  if (!conversationHistory.has(sessionId)) conversationHistory.set(sessionId, []);
  const history = conversationHistory.get(sessionId);
  history.push({ role, content });
  while (history.length > MAX_HISTORY_PER_SESSION * 2) history.shift();
}

function clearConversationHistory(sessionId) {
  conversationHistory.delete(sessionId);
}

// ==================== HELPER: GENERATE WITH RETRY ====================
async function generateWithRetry(model, input, maxRetries = 3) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      const result = await model.generateContent(input);
      const response = await result.response;
      return response.text();
    } catch (error) {
      console.log(`Attempt ${i + 1} failed:`, error.message);
      if (error.message.includes('429') || error.message.includes('quota')) {
        const waitTime = Math.pow(2, i) * 1000;
        console.log(`Quota exceeded. Waiting ${waitTime / 1000}s before retry...`);
        await new Promise(r => setTimeout(r, waitTime));
      } else {
        throw error;
      }
    }
  }
  throw new Error('Max retries reached');
}

// ==================== MIDDLEWARE ====================
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

// Serve index.html from root
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// ==================== ENDPOINTS ====================

// 1️⃣ Generate Text terbaru
app.post('/generate-text', async (req, res) => {
  try {
    const { prompt } = req.body;
    if (!prompt) return res.status(400).json({ success: false, error: 'Prompt is required' });

    console.log('Processing prompt:', prompt);

    const model = getModel(getCurrentModel());

    // Use new generateContent API
    const result = await model.generateContent(prompt);
    const text = result.text;

    res.json({
      success: true,
      data: {
        prompt,
        response: text,
        model: getCurrentModel()
      }
    });

  } catch (error) {
    console.error('Error in /generate-text:', error.message);

    if (error.message.includes('429') || error.message.includes('quota')) {
      return res.status(429).json({
        success: false,
        error: 'API quota exceeded',
        suggestion: 'Try a different model or wait a few minutes.'
      });
    }

    res.status(500).json({ success: false, error: error.message });
  }
});

// 2️⃣ Generate from Image
app.post('/generate-from-image', upload.single('image'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'Image file is required' });
    const prompt = req.body.prompt || 'Describe this image in detail';

    const buffer = await fs.readFile(req.file.path);
    const base64Image = buffer.toString('base64');
    const imagePart = { inlineData: { data: base64Image, mimeType: req.file.mimetype } };

    const model = getModel(getCurrentModel());
    const result = await model.generateContent([prompt, imagePart]);
    const text = result.text;

    await fs.unlink(req.file.path).catch(() => {});

    res.json({ success: true, data: { filename: req.file.originalname, prompt, response: text, model: getCurrentModel() } });
  } catch (error) {
    console.error('Error in /generate-from-image:', error);
    if (req.file) await fs.unlink(req.file.path).catch(() => {});
    if (error.message.includes('429') || error.message.includes('quota')) return res.status(429).json({ success: false, error: 'API quota exceeded' });
    res.status(500).json({ success: false, error: error.message });
  }
});

// 3️⃣ Generate from Document
app.post('/generate-from-document', upload.single('document'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'Document file is required' });
    const prompt = req.body.prompt || 'Summarize this document and extract key information';

    const buffer = await fs.readFile(req.file.path);
    const base64Doc = buffer.toString('base64');
    const docPart = { inlineData: { data: base64Doc, mimeType: req.file.mimetype || 'application/octet-stream' } };

    const model = getModel(getCurrentModel());
    const result = await model.generateContent([prompt, docPart]);
    const text = result.text;

    await fs.unlink(req.file.path).catch(() => {});

    res.json({ success: true, data: { filename: req.file.originalname, prompt, response: text, model: getCurrentModel() } });
  } catch (error) {
    console.error('Error in /generate-from-document:', error);
    if (req.file) await fs.unlink(req.file.path).catch(() => {});
    if (error.message.includes('429') || error.message.includes('quota')) return res.status(429).json({ success: false, error: 'API quota exceeded' });
    res.status(500).json({ success: false, error: error.message });
  }
});

// 4️⃣ Generate from Audio
app.post('/generate-from-audio', upload.single('audio'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'Audio file is required' });
    const prompt = req.body.prompt || 'Transcribe and analyze this audio';

    const buffer = await fs.readFile(req.file.path);
    const base64Audio = buffer.toString('base64');
    const audioPart = { inlineData: { data: base64Audio, mimeType: req.file.mimetype } };

    const model = getModel(getCurrentModel());
    const result = await model.generateContent([prompt, audioPart]);
    const text = result.text;

    await fs.unlink(req.file.path).catch(() => {});

    res.json({ success: true, data: { filename: req.file.originalname, prompt, response: text, model: getCurrentModel() } });
  } catch (error) {
    console.error('Error in /generate-from-audio:', error);
    if (req.file) await fs.unlink(req.file.path).catch(() => {});
    if (error.message.includes('429') || error.message.includes('quota')) return res.status(429).json({ success: false, error: 'API quota exceeded' });
    res.status(500).json({ success: false, error: error.message });
  }
});

// 5️⃣ Chat with history
app.post('/chat', async (req, res) => {
  try {
    const {
      message, sessionId,
      temperature = 0.7, topP = 0.9, topK = 40,
      systemInstruction = "Kamu adalah asisten AI yang helpful, friendly, dan selalu siap membantu. Gunakan bahasa Indonesia yang alami dan friendly. Kamu bisa membantu berbagai topik seperti: belajar, coding, menulis, terjemahan, analisis, brainstorming, dan lain-lain. Selalu berikan jawaban yang helpful dan detail.",
      clearHistory = false
    } = req.body;

    if (!message) return res.status(400).json({ success: false, error: 'Message is required' });

    const chatSessionId = sessionId || `session-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    if (clearHistory) clearConversationHistory(chatSessionId);

    const history = getConversationHistory(chatSessionId);

    const model = getModel(getCurrentModel());
    
    // Build messages for the chat
    const messages = [];
    if (systemInstruction && history.length === 0) {
      messages.push({ role: 'user', parts: [{ text: systemInstruction }] });
      messages.push({ role: 'model', parts: [{ text: 'Baik! Saya siap membantu Anda. Ada yang bisa saya bantu hari ini?' }] });
    }
    
    // Add history
    for (const msg of history) {
      messages.push({ role: msg.role, parts: [{ text: msg.content }] });
    }
    
    // Add current message
    messages.push({ role: 'user', parts: [{ text: message }] });

    // Use generateContent with history
    const result = await model.generateContent(messages);
    const responseText = result.text;

    addToHistory(chatSessionId, 'user', message);
    addToHistory(chatSessionId, 'model', responseText);

    res.json({
      success: true,
      data: {
        message, response: responseText,
        sessionId: chatSessionId,
        historyLength: getConversationHistory(chatSessionId).length,
        parameters: { temperature, topP, topK },
        model: getCurrentModel()
      }
    });
  } catch (error) {
    console.error('Error in /chat:', error);
    if (error.message.includes('429') || error.message.includes('quota')) return res.status(429).json({ success: false, error: 'API quota exceeded' });
    res.status(500).json({ success: false, error: error.message });
  }
});

// Health check
app.get('/health', (req, res) => res.json({ status: 'OK', message: 'Gemini API Server running', model: getCurrentModel(), timestamp: new Date().toISOString() }));

// Conversation history endpoints
app.get('/history/:sessionId', (req, res) => {
  const history = getConversationHistory(req.params.sessionId);
  res.json({ success: true, sessionId: req.params.sessionId, messageCount: history.length, history });
});

app.get('/sessions', (req, res) => {
  const sessions = Array.from(conversationHistory.keys());
  res.json({ success: true, activeSessionCount: sessions.length, sessions });
});

app.delete('/history/:sessionId', (req, res) => {
  clearConversationHistory(req.params.sessionId);
  res.json({ success: true, sessionId: req.params.sessionId, message: 'Conversation history cleared' });
});

app.delete('/clear-all-histories', (req, res) => {
  conversationHistory.clear();
  res.json({ success: true, message: 'All conversation histories cleared' });
});

// List available models from Google API
app.get('/api-models', async (req, res) => {
  try {
    const response = await genAI.models.list();
    
    // Handle pageresponse - models are in pageInternal array
    let modelList = [];
    if (response && response.pageInternal) {
      modelList = response.pageInternal.map(m => ({
        name: m.name,
        displayName: m.displayName,
        description: m.description,
        supportedMethods: m.supportedActions
      }));
    }
    
    res.json({ success: true, models: modelList });
  } catch (error) {
    console.error('Error fetching models:', error.message);
    res.status(500).json({ success: false, error: error.message });
  }
});

// List & switch models
app.get('/list-models', (req, res) => {
  res.json({ success: true, models: AVAILABLE_MODELS, current_model: getCurrentModel(), api_key_status: process.env.GEMINI_API_KEY ? "✅" : "❌" });
});

app.post('/switch-model', (req, res) => {
  const { model } = req.body;
  if (!model) return res.status(400).json({ success: false, error: 'Model required' });
  if (!AVAILABLE_MODELS.includes(model)) return res.status(400).json({ success: false, error: 'Model not available', available_models: AVAILABLE_MODELS });

  setCurrentModel(model);
  res.json({ success: true, message: `Model switched to ${model}`, current_model: model });
});

// 404 handler
app.use('*', (req, res) => res.status(404).json({ success: false, error: 'Endpoint not found' }));

// Start server
app.listen(PORT, () => console.log(`🚀 Gemini API server running at http://localhost:${PORT} | Model: ${getCurrentModel()}`));

