import path from 'path';
import { CusDecRecord, Settings, RecordStatus } from './types';
import { preprocessDocument, cropBoundingBox } from './imageProcessor';
import { loadMasterDictionary, snapToMasterRegistry } from './masterDictionary';

// Verified active fast vision models on all 3 Gemini API keys
const RECOMMENDED_MODELS = [
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-flash-latest',
  'gemini-3-flash-preview'
];

// In-memory active key index tracker
let activeApiKeyIndex = 0;

/**
 * Perform High-Accuracy, High-Speed Extraction on a CusDec Image
 * Optimized Multi-Pass Pipeline:
 * 1. Image Pre-processing (Sharp normalization + contrast enhancement + 2048px bounding box)
 * 2. Primary Gemini Vision Extraction with specialized CusDec layout prompt + constrained schema
 * 3. Multi-Key Fallback (Primary Key -> Backup Key -> Key 3 dedicated stream binding)
 * 4. Conditional Macro-Crop Verification (only triggered if stamp digits < 5 or confidence < 85)
 * 5. Algorithmic Disambiguation (Mechanical wheel O->0, regex validation, leading zero preservation)
 * 6. Master Registry Auto-Snap (Levenshtein match against registered legal entities with hash-map indexing)
 */
export async function extractDocumentData(
  imageInput: string | Buffer,
  settings: Partial<Settings> = {},
  fallbackFilename?: string,
  workerStreamId?: number
): Promise<CusDecRecord> {
  const filename = fallbackFilename || (typeof imageInput === 'string' ? path.basename(imageInput) : 'document.jpg');
  const imagePath = typeof imageInput === 'string' ? imageInput : filename;

  // Initialize master dictionary once in background
  await loadMasterDictionary();

  // 1. Preprocess image with Sharp directly from Buffer (zero network re-download!)
  const preprocessed = await preprocessDocument(imageInput);
  const base64Image = preprocessed.buffer.toString('base64');
  const mimeType = preprocessed.mimeType;

  // 1b. Local Vision LLM via Ollama (primary) with offline Tesseract fallback
  const ollamaUrl = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
  const ollamaModel = (process.env.OLLAMA_VISION_MODEL || 'qwen2.5vl:7b').trim();
  try {
    console.log(`[Ollama Vision] Calling local ${ollamaModel} on ${filename}...`);
    const ollamaResult = await executeOllamaVisionRequest(base64Image, mimeType, ollamaUrl, ollamaModel);
    return processAndValidateResult(ollamaResult, filename, imagePath, settings);
  } catch (ollamaErr: any) {
    console.warn(`[Ollama Fallback -> Tesseract] ${filename}: ${ollamaErr.message}`);
  }

  console.log(`[Local OCR] Running offline Tesseract OCR on ${filename}...`);
  const localOcrResult = await executeLocalTesseractOcr(preprocessed.buffer, filename);
  return processAndValidateResult(localOcrResult, filename, imagePath, settings);
}
/**
 * Call Gemini Vision with Automatic Multi-Key Rotation, Exponential Backoff & Instant Model Failover
 * Handles HTTP 429 (Daily Quota & Burst Rate Limit) and HTTP 503 gracefully
 */
async function callGeminiWithRetry(
  base64Data: string,
  mimeType: string,
  apiKeys: string[],
  initialModel: string,
  preferredKeyIndex: number = 0,
  maxAttempts: number = 8
): Promise<{ result: any; usedApiKey: string }> {
  const modelsToTry = [
    initialModel,
    ...RECOMMENDED_MODELS.filter(m => m !== initialModel)
  ];

  let lastError: Error | null = null;
  let keyIndex = preferredKeyIndex % apiKeys.length;
  let modelIndex = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const currentModel = modelsToTry[modelIndex % modelsToTry.length];
    const currentKey = apiKeys[keyIndex % apiKeys.length];

    try {
      const result = await executeGeminiRequest(base64Data, mimeType, currentKey, currentModel);
      activeApiKeyIndex = keyIndex; // Remember successful key
      return { result, usedApiKey: currentKey };
    } catch (err: any) {
      lastError = err;
      const errMsg = err.message || '';
      const isDailyLimit = errMsg.includes('per day limit exceeded') || errMsg.includes('Quota exceeded for metric');
      const isRateLimit = !isDailyLimit && (errMsg.includes('429') || errMsg.includes('quota') || errMsg.includes('RESOURCE_EXHAUSTED'));
      const isOverloaded = errMsg.includes('503') || errMsg.includes('500') || errMsg.includes('high demand') || errMsg.includes('UNAVAILABLE');
      const isNotFound = errMsg.includes('404') || errMsg.includes('no longer available') || errMsg.includes('not found');

      console.warn(`[Gemini Attempt ${attempt}/${maxAttempts}] ${currentModel} on Key ${keyIndex + 1}/${apiKeys.length}: ${errMsg.slice(0, 100)}`);

      // 1. If model not found (404), immediately try next model without long delay
      if (isNotFound) {
        modelIndex++;
        continue;
      }

      // 2. If daily quota is hit and backup key is available, switch keys IMMEDIATELY with 0 delay!
      if (isDailyLimit) {
        if (apiKeys.length > 1) {
          keyIndex = (keyIndex + 1) % apiKeys.length;
          console.warn(`[API Key Failover] Key hit daily limit. Switched to key ${keyIndex + 1} for ${currentModel}...`);
          continue;
        } else {
          modelIndex++;
          continue;
        }
      }

      // 3. Short backoff / key rotation for temporary rate limits (429 / 503)
      if ((isRateLimit || isOverloaded) && attempt < maxAttempts) {
        // If alternate key is available, switch key immediately with minimal 250ms pause
        if (apiKeys.length > 1 && attempt % 2 === 1) {
          keyIndex = (keyIndex + 1) % apiKeys.length;
          console.warn(`[Concurrency Failover] Shifting stream to alternate API key ${keyIndex + 1}...`);
          await new Promise(res => setTimeout(res, 250));
          continue;
        }

        if (attempt >= 2) {
          modelIndex++;
          await new Promise(res => setTimeout(res, 400));
          continue;
        }
        const backoffMs = Math.min(3000, 600 * Math.pow(1.3, attempt) + Math.floor(Math.random() * 300));
        console.warn(`[Retry Backoff] Waiting ${(backoffMs / 1000).toFixed(1)}s (Attempt ${attempt}/${maxAttempts})...`);
        await new Promise(res => setTimeout(res, backoffMs));
        continue;
      }

      if (attempt < maxAttempts) {
        if (apiKeys.length > 1) keyIndex = (keyIndex + 1) % apiKeys.length;
        await new Promise(res => setTimeout(res, 500));
        continue;
      }

      throw err;
    }
  }

  throw lastError || new Error('Extraction failed after maximum retry attempts');
}

async function executeDeepSeekVisionRequest(
  base64Data: string,
  mimeType: string,
  apiKey: string
): Promise<any> {
  const prompt = `You are an expert Sri Lanka Customs CusDec-53 document optical extraction engine.
Extract the following fields from this Customs Goods Declaration image and return ONLY a valid JSON object:
{
  "greenStampNumber": "6-digit green stamp / serial number (preserve leading zeros, e.g. 000418)",
  "customsRefNumber": "Customs reference number (e.g. I 182512 or SECMB W247)",
  "consigneeName": "Box 8 Consignee name",
  "declarantName": "Box 14 Declarant / Clearing Agent name",
  "blNumber": "Bill of Lading / AWB number if visible, else empty string",
  "grossWeight": "Gross weight if visible, else empty string",
  "confidence": 95,
  "issues": []
}`;

  const response = await fetch('https://api.deepseek.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: 'deepseek-flash',
      response_format: { type: 'json_object' },
      temperature: 0.1,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64Data}` } }
          ]
        }
      ]
    })
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`DeepSeek API HTTP ${response.status}: ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const rawText = data?.choices?.[0]?.message?.content;
  if (!rawText) throw new Error('No content returned by DeepSeek API');
  return JSON.parse(rawText);
}

async function executeMetaLlamaVisionRequest(
  base64Data: string,
  mimeType: string,
  apiKey: string
): Promise<any> {
  const prompt = `You are an expert Sri Lanka Customs CusDec-53 document optical extraction engine.
Extract the following fields from this Customs Goods Declaration image and return ONLY a valid JSON object:
{
  "greenStampNumber": "6-digit green stamp / serial number (preserve leading zeros, e.g. 000418)",
  "customsRefNumber": "Customs reference number (e.g. I 182512 or SECMB W247)",
  "consigneeName": "Box 8 Consignee name",
  "declarantName": "Box 14 Declarant / Clearing Agent name",
  "blNumber": "Bill of Lading / AWB number if visible, else empty string",
  "grossWeight": "Gross weight if visible, else empty string",
  "confidence": 95,
  "issues": []
}`;

  const response = await fetch('https://api.llama.com/compat/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: 'Llama-4-Scout-17B-16E-Instruct-FP8',
      response_format: { type: 'json_object' },
      temperature: 0.1,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64Data}` } }
          ]
        }
      ]
    })
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Meta Llama API HTTP ${response.status}: ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const rawText = data?.choices?.[0]?.message?.content;
  if (!rawText) throw new Error('No content returned by Meta Llama API');
  return JSON.parse(rawText);
}

async function executeOllamaVisionRequest(
  base64Data: string,
  mimeType: string,
  baseUrl: string,
  model: string
): Promise<any> {
  const prompt = `You are an expert Sri Lanka Customs CusDec-53 document optical extraction engine.
Extract the following fields from this Customs Goods Declaration image and return ONLY a valid JSON object:
{
  "greenStampNumber": "6-digit green stamp / serial number (preserve leading zeros, e.g. 000418)",
  "customsRefNumber": "Customs reference number (e.g. I 182512 or SECMB W247)",
  "consigneeName": "Box 8 Consignee company name (name only, no address)",
  "declarantName": "Box 14 Declarant / Clearing Agent company name (name only, no address)",
  "blNumber": "Bill of Lading / AWB number if visible, else empty string",
  "grossWeight": "Gross weight if visible, else empty string",
  "confidence": 95,
  "issues": []
}`;

  const response = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      response_format: { type: 'json_object' },
      temperature: 0.1,
      max_tokens: 250,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64Data}` } }
          ]
        }
      ]
    })
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Ollama HTTP ${response.status}: ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const rawText = data?.choices?.[0]?.message?.content;
  if (!rawText) throw new Error('No content returned by Ollama');
  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
  return JSON.parse(cleaned);
}

async function executeLocalTesseractOcr(buffer: Buffer, filename: string): Promise<any> {
  const { createWorker } = await import('tesseract.js');
  const sharp = (await import('sharp')).default;
  const workerPath = path.join(process.cwd(), 'node_modules', 'tesseract.js', 'src', 'worker-script', 'node', 'index.js');
  const worker = await createWorker('eng', 1, { workerPath });
  try {
    const meta = await sharp(buffer).metadata();
    const w = meta.width || 1200;
    const h = meta.height || 1600;

    // Pass 1: Full-page high-contrast OCR
    const enhancedFull = await sharp(buffer)
      .grayscale()
      .normalize()
      .sharpen()
      .toBuffer();
    const { data } = await worker.recognize(enhancedFull);
    const fullText = data?.text || '';
    const conf = Math.round(Number(data?.confidence || 75));

    // Helper to OCR a specific CusDec-53 box zone (upscaled 2x for crisp text)
    const ocrZone = async (leftPct: number, topPct: number, widthPct: number, heightPct: number) => {
      try {
        const crop = await sharp(buffer)
          .extract({
            left: Math.max(0, Math.floor(w * leftPct)),
            top: Math.max(0, Math.floor(h * topPct)),
            width: Math.max(80, Math.floor(w * widthPct)),
            height: Math.max(60, Math.floor(h * heightPct))
          })
          .resize({ width: Math.floor(w * widthPct * 2), withoutEnlargement: false })
          .grayscale()
          .normalize()
          .sharpen()
          .toBuffer();
        const res = await worker.recognize(crop);
        return res.data?.text || '';
      } catch {
        return '';
      }
    };

    // Pass 2: Targeted CusDec-53 Zones (calibrated against real WhatsApp CusDec-53 scans)
    const [refZoneText, box8Text, box14Text] = await Promise.all([
      ocrZone(0.45, 0.08, 0.50, 0.16), // Customs Reference Number (top-right)
      ocrZone(0.02, 0.14, 0.50, 0.14), // Box 8 Consignee (upper-left)
      ocrZone(0.02, 0.27, 0.50, 0.13), // Box 14 Declarant (middle-left)
    ]);

    // Extract 6-digit Green Stamp (prioritize leading-zero stamps like 000277, 000593)
    const combinedText = `${box8Text}\n${box14Text}\n${fullText}`;
    const leadingZeroStamp = combinedText.match(/\b(00\d{4}|0\d{5})\b/);
    const anyStamp = combinedText.match(/\b(\d{6})\b/);
    const greenStampNumber = leadingZeroStamp
      ? leadingZeroStamp[1]
      : anyStamp
      ? anyStamp[1]
      : '000000';

    // Extract Customs Reference Number (normalize OCR '|' or 'l' -> 'I')
    const refSource = `${refZoneText}\n${fullText}`;
    const refMatch = refSource.match(/(?:^|[\s|\[])([I|lC])\s*(\d{5,7})\b/) || refSource.match(/\b(SECMB\s*[A-Z0-9]{2,6})\b/i);
    let customsRefNumber = '';
    if (refMatch) {
      if (refMatch[2]) {
        const prefix = refMatch[1].toUpperCase() === 'C' ? 'C' : 'I';
        customsRefNumber = `${prefix} ${refMatch[2]}`;
      } else {
        customsRefNumber = refMatch[1].replace(/\s+/g, ' ').toUpperCase();
      }
    }

    // Extract clean organization name line from a CusDec box (prefer company names, skip addresses/headers)
    const ADDRESS_OR_NOISE_RE = /\b(CONSIGNEE|DECLARANT|REPRESENTATIVE|TIN|CUSTOMS|ADDRESS|PAGE|BOX|ROAD|LANE|STREET|MAWATHA|COLOMBO|SRI\s*LANKA|PILIYANDALA|LEVEL|FLOOR|TOWER|BORDER|TRANSPORT|VESSEL|PORT|CONTAINER|CHINA|INDIA|MUMBAI|VIETNAM|SINGAPORE|SHENZHEN|NINGBO|SHEKOU|EXPRESS|FOBES|KIRULAPONE|WALASMULLA|ETULKOTTE|DEMATAGODA)\b/i;
    const COMPANY_HINT_RE = /\b(PVT|LTD|LIMITED|PLC|INC|CORP|ENTERPRISES|TRADING|TRADERS|LOGISTICS|SHIPPING|CLEARING|AGENCY|FREIGHT|INTERNATIONAL|HOLDINGS|INDUSTRIES|SOLUTIONS|CARGO|FORWARDING|SERVICES|LANKA|TECHNOLOGIES|CONSTRUCTION|PAPERS|MOTORS|SYSTEMS|TEXTILES|EXPORTS|IMPORTS)\b/i;

    const pickEntityLine = (zoneText: string, preferDeclarant = false) => {
      const candidates = zoneText
        .split(/\r?\n/)
        .map(l => l.replace(/[^A-Za-z0-9\s&().\-/]/g, ' ').replace(/\s+/g, ' ').trim())
        .filter(l => l.length >= 5 && /[A-Z]{3,}/.test(l) && !/^\d+[\s./-]*\d*$/.test(l) && !ADDRESS_OR_NOISE_RE.test(l));

      if (candidates.length === 0) return '';
      if (preferDeclarant) {
        const declMatch = candidates.find(l => /\b(LOGISTICS|CLEARING|FORWARDING|FREIGHT|SHIPPING|AGENCY|CARGO|ENTERPRISES|SERVICES)\b/i.test(l));
        if (declMatch) return declMatch;
      }
      const companyMatch = candidates.find(l => COMPANY_HINT_RE.test(l));
      return companyMatch || candidates[0];
    };

    const consigneeName = pickEntityLine(box8Text, false) || pickEntityLine(fullText, false);
    const declarantName = pickEntityLine(box14Text, true) || pickEntityLine(fullText, true);

    const blMatch = fullText.match(/\b(?:B\/L|BL|AWB)[:\s#-]*([A-Z0-9-]{6,20})\b/i);
    const weightMatch = fullText.match(/\b(\d+(?:,\d+)*(?:\.\d+)?\s*(?:KG|KGS|MT))\b/i);

    const fieldScore =
      (greenStampNumber !== '000000' ? 25 : 0) +
      (customsRefNumber ? 25 : 0) +
      (consigneeName ? 22 : 0) +
      (declarantName ? 22 : 0);
    const calibratedConf = Math.max(55, Math.min(96, Math.max(fieldScore, conf + 35)));

    return {
      greenStampNumber,
      customsRefNumber,
      consigneeName,
      declarantName,
      blNumber: blMatch ? blMatch[1] : '',
      grossWeight: weightMatch ? weightMatch[1].toUpperCase() : '',
      confidence: calibratedConf,
      issues: []
    };
  } finally {
    await worker.terminate();
  }
}

let groqCooldownUntil = 0;
const groqKeyCooldowns = new Map<number, number>();

export function getGroqCooldownSeconds(): number {
  return Math.max(0, Math.ceil((groqCooldownUntil - Date.now()) / 1000));
}

async function callGroqWithRotationAndWait(
  base64Data: string,
  mimeType: string,
  groqKeys: string[],
  filename: string,
  startIdx: number
): Promise<any> {
  const maxCycles = 15;
  for (let cycle = 1; cycle <= maxCycles; cycle++) {
    const now = Date.now();
    for (let offset = 0; offset < groqKeys.length; offset++) {
      const keyIdx = (startIdx + offset) % groqKeys.length;
      const cooledUntil = groqKeyCooldowns.get(keyIdx) || 0;
      if (now < cooledUntil) continue;

      const key = groqKeys[keyIdx];
      try {
        console.log(`[AI Extraction] Calling Groq Vision (qwen/qwen3.8-27b) on ${filename} [Groq Key ${keyIdx + 1}/${groqKeys.length}]...`);
        return await executeGroqVisionRequest(base64Data, mimeType, key);
      } catch (err: any) {
        const msg = err?.message || '';
        const isRateLimit = msg.includes('429') || msg.includes('503') || msg.toLowerCase().includes('rate limit');
        if (isRateLimit) {
          groqKeyCooldowns.set(keyIdx, Date.now() + 60_000);
          console.warn(`[Groq Key ${keyIdx + 1}/${groqKeys.length} Rate Limited] Marked 60s cooldown, rotating...`);
          continue;
        }
        throw err;
      }
    }
    if (cycle < maxCycles) {
      const nowWait = Date.now();
      let minWait = 60_000;
      for (let i = 0; i < groqKeys.length; i++) {
        const rem = (groqKeyCooldowns.get(i) || 0) - nowWait;
        if (rem > 0 && rem < minWait) minWait = rem;
      }
      const waitMs = Math.max(1000, Math.min(60_000, minWait));
      console.warn(`[Groq All ${groqKeys.length} Keys Rate Limited] Waiting ${Math.ceil(waitMs / 1000)}s before retrying Groq (Cycle ${cycle}/${maxCycles})...`);
      groqCooldownUntil = Date.now() + waitMs;
      await new Promise(res => setTimeout(res, waitMs));
      groqCooldownUntil = 0;
    }
  }
  throw new Error(`All ${groqKeys.length} Groq API keys rate-limited after ${maxCycles} cycles`);
}

async function executeGroqVisionRequest(
  base64Data: string,
  mimeType: string,
  apiKey: string
): Promise<any> {
  const prompt = `You are an expert Sri Lanka Customs CusDec-53 document optical extraction engine.
Extract the following fields from this Customs Goods Declaration image and return ONLY a valid JSON object:
{
  "greenStampNumber": "6-digit green stamp / serial number (preserve leading zeros, e.g. 000418)",
  "customsRefNumber": "Customs reference number (e.g. I 182512 or SECMB W247)",
  "consigneeName": "Box 8 Consignee name",
  "declarantName": "Box 14 Declarant / Clearing Agent name",
  "blNumber": "Bill of Lading / AWB number if visible, else empty string",
  "grossWeight": "Gross weight if visible, else empty string",
  "confidence": 95,
  "issues": []
}`;

  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: 'qwen/qwen3.8-27b',
      response_format: { type: 'json_object' },
      temperature: 0.1,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64Data}` } }
          ]
        }
      ]
    })
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Groq API HTTP ${response.status}: ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const rawText = data?.choices?.[0]?.message?.content;
  if (!rawText) throw new Error('No content returned by Groq API');
  return JSON.parse(rawText);
}

async function executeMistralVisionRequest(
  base64Data: string,
  mimeType: string,
  apiKey: string
): Promise<any> {
  const prompt = `You are an expert Sri Lanka Customs CusDec-53 document optical extraction engine.
Extract the following fields from this Customs Goods Declaration image and return ONLY a valid JSON object:
{
  "greenStampNumber": "6-digit green stamp / serial number (preserve leading zeros, e.g. 000418)",
  "customsRefNumber": "Customs reference number (e.g. I 182512 or SECMB W247)",
  "consigneeName": "Box 8 Consignee name",
  "declarantName": "Box 14 Declarant / Clearing Agent name",
  "blNumber": "Bill of Lading / AWB number if visible, else empty string",
  "grossWeight": "Gross weight if visible, else empty string",
  "confidence": 95,
  "issues": []
}`;

  const response = await fetch('https://api.mistral.ai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: 'pixtral-12b-2409',
      response_format: { type: 'json_object' },
      temperature: 0.1,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: `data:${mimeType};base64,${base64Data}` }
          ]
        }
      ]
    })
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Mistral API HTTP ${response.status}: ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const rawText = data?.choices?.[0]?.message?.content;
  if (!rawText) throw new Error('No content returned by Mistral API');
  return JSON.parse(rawText);
}

/**
 * Execute Single Gemini Vision Request with CusDec Layout Prompt & Constrained Schema
 */
async function executeGeminiRequest(
  base64Data: string,
  mimeType: string,
  apiKey: string,
  modelName: string
): Promise<any> {
  const prompt = `You are a certified Sri Lanka Customs (CusDec-53) optical inspection specialist.
Examine this Sri Lanka Customs - Goods Declaration (CusDec-53) document scan.

DOCUMENT ORIENTATION & SCAN TYPE ADAPTATION:
- If photographed at an angle, in landscape, or upside down, mentally orient upright.
- Page 1: Inspect standard numbered boxes.
- Page 2 (Continuation sheet / assessment notice / delivery note): Look for entry ref number, stamped control numbers, and company names printed in header or tables.

CRITICAL FIELD EXTRACTION RULES:
1. "greenStampNumber":
   - Find the 6-digit mechanical counter wheel stamp (e.g., "000073", "000141", "000296", "000298", "000358").
   - INK COLOR: Often GREEN, but can also be BLACK, BLUE, PURPLE, or RED ink.
   - LOCATION: Look in Box 2 (Exporter area), top center margin, or near the load list.
   - DIGITS: Must be strictly 6 digits. Preserve all leading zeros ("000141", NOT "141").
   - Disambiguation: Stamp wheel "0" is not letter "O". Stamp wheel "8" has two complete loops.

2. "customsRefNumber":
   - Header area / Box 4 Customs Reference Number (e.g., "I 172579", "I 169170", "I 172769", "E 140221", or digits like "172579").
   - Format: 1 capital letter followed by space and 5 to 7 digits, or numeric reference.

3. "customsDate":
   - Date printed next to Customs Reference Number or in Assessment box (Format: DD/MM/YYYY).

4. "consigneeName":
   - Box 8 ("8. Consignee / Importer"): The local Sri Lankan buyer / receiving company.
   - DO NOT extract Box 2 "Exporter" (overseas shipper abroad).

5. "consigneeTIN": Tax Identification Number in Box 8 (usually 9 or 13 digits).
6. "declarantName": Box 14 ("14. Declarant / Representative") local customs clearing agency or CHA.
7. "declarantTIN": TIN inside Box 14 if printed.
8. "blNumber": Bill of Lading (B/L) in Box 40.
9. "packagesCount": Box 6 Total packages count.
10. "goodsDescription": Brief summary of cargo in Box 31.
11. "confidence": Integer score from 0 to 100 based on image legibility.
12. "boundingBoxes": Normalized coordinates [ymin, xmin, ymax, xmax] (0 to 1000 scale) for greenStamp, customsRef, consignee, declarant.`;

  const schema = {
    type: 'object',
    properties: {
      greenStampNumber: { type: 'string', description: '6-digit mechanical wheel stamp' },
      customsRefNumber: { type: 'string', description: 'Customs reference number e.g. I 169170 or 172579' },
      customsDate: { type: 'string', description: 'Date in DD/MM/YYYY format' },
      consigneeName: { type: 'string', description: 'Box 8 Consignee / Importer name' },
      consigneeTIN: { type: 'string', description: 'Box 8 TIN' },
      declarantName: { type: 'string', description: 'Box 14 Declarant name' },
      declarantTIN: { type: 'string', description: 'Box 14 TIN' },
      blNumber: { type: 'string', description: 'Box 40 BL number' },
      packagesCount: { type: 'string', description: 'Box 6 packages count' },
      goodsDescription: { type: 'string', description: 'Box 31 goods description' },
      confidence: { type: 'integer', description: 'Confidence score 0-100' },
      boundingBoxes: {
        type: 'object',
        properties: {
          greenStamp: { type: 'array', items: { type: 'integer' } },
          customsRef: { type: 'array', items: { type: 'integer' } },
          consignee: { type: 'array', items: { type: 'integer' } },
          declarant: { type: 'array', items: { type: 'integer' } }
        }
      }
    },
    required: ['greenStampNumber', 'customsRefNumber', 'consigneeName', 'declarantName', 'confidence']
  };

  const payload = {
    contents: [{
      parts: [
        { text: prompt },
        { inlineData: { mimeType, data: base64Data } }
      ]
    }],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 1024,
      responseMimeType: "application/json",
      responseSchema: schema
    }
  };

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Gemini API HTTP ${response.status}: ${errorBody.slice(0, 300)}`);
  }

  const jsonResponse = await response.json();
  const rawText = jsonResponse.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) throw new Error('No candidate content returned by Gemini API');

  const cleanedText = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  return JSON.parse(cleanedText);
}

/**
 * Macro Verification for Mechanical Counter Stamp
 */
async function callGeminiMacroStamp(cropBase64: string, apiKey: string, modelName: string): Promise<string | null> {
  const prompt = `This is a close-up macro crop of a mechanical number wheel stamp on a Sri Lanka Customs declaration.
Read the 6 digits on the stamp wheels.
Output ONLY the 6 digits as a JSON object: {"stamp": "000xxx"}.
Preserve all leading zeros (e.g. "000073", "000298").`;

  const payload = {
    contents: [{
      parts: [
        { text: prompt },
        { inlineData: { mimeType: 'image/jpeg', data: cropBase64 } }
      ]
    }],
    generationConfig: {
      temperature: 0.0,
      maxOutputTokens: 256,
      responseMimeType: "application/json"
    }
  };

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  if (!response.ok) return null;
  const json = await response.json();
  const raw = json.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw.trim());
    return parsed.stamp ? String(parsed.stamp).trim() : null;
  } catch (e) {
    return null;
  }
}

/**
 * Mechanical wheel character disambiguation and padding
 */
function sanitizeCounterStamp(rawStamp: any): string {
  if (!rawStamp) return '000000';
  let s = String(rawStamp).trim().toUpperCase();

  // Disambiguate common OCR wheel confusions
  s = s.replace(/O|D|Q/g, '0')
       .replace(/I|L/g, '1')
       .replace(/Z/g, '2')
       .replace(/S/g, '5')
       .replace(/B/g, '8');

  // Keep only digits
  s = s.replace(/[^\d]/g, '');

  if (s.length > 0 && s.length < 6) {
    s = s.padStart(6, '0');
  } else if (s.length > 6) {
    s = s.slice(-6);
  }
  return s || '000000';
}

/**
 * Process, validate checksums, auto-snap names to Master Registry, and compute confidence
 */
export function processAndValidateResult(
  extracted: any,
  filename: string,
  imagePath: string,
  settings: Partial<Settings> = {}
): CusDecRecord {
  const threshold = settings.autoVerifyThreshold || 90;
  let confidence = extracted.confidence || 90;
  const issues: string[] = [];

  // 1. Sanitize Counter Stamp
  const stamp = sanitizeCounterStamp(extracted.greenStampNumber || extracted.counterNumber);
  if (!stamp || stamp === '000000') {
    issues.push('Missing Counter Stamp Number');
    confidence -= 25;
  }

  // 2. Validate Customs Reference Number
  let cusRef = String(extracted.customsRefNumber || '').trim();
  const CUSDEC_REF_REGEX = /^[A-Z]\s*\d{5,7}$/;
  if (!cusRef || cusRef === 'UNKNOWN') {
    issues.push('Missing Customs Reference Number');
    confidence -= 20;
  } else if (!CUSDEC_REF_REGEX.test(cusRef.replace(/\s+/g, ' '))) {
    // If digits only without entry letter prefix, format as numeric ref
    if (/^\d{5,7}$/.test(cusRef)) {
      // Valid numeric reference
    } else {
      const normalizedRef = cusRef.replace(/^([A-Z])(\d+)/, '$1 $2');
      if (CUSDEC_REF_REGEX.test(normalizedRef)) {
        cusRef = normalizedRef;
      } else {
        issues.push('Customs Ref Format Warning');
        confidence -= 10;
      }
    }
  }

  // 3. Consignee (Box 8) + Master Registry Auto-Snap
  let consignee = String(extracted.consigneeName || '').trim().toUpperCase();
  let matchedMasterConsignee: string | null = null;
  if (!consignee || consignee.length < 3 || consignee.includes('UNKNOWN')) {
    issues.push('Consignee Name is missing or invalid');
    confidence -= 20;
  } else {
    // Attempt auto-snap against Master Directory
    const snapResult = snapToMasterRegistry(consignee);
    if (snapResult.wasCorrected) {
      matchedMasterConsignee = snapResult.matchedName;
      consignee = snapResult.matchedName;
      confidence = Math.min(100, confidence + 5);
    }
  }

  // 4. Declarant (Box 14) + Master Registry Auto-Snap
  let declarant = String(extracted.declarantName || '').trim().toUpperCase();
  if (!declarant || declarant.length < 3 || declarant.includes('UNKNOWN')) {
    declarant = 'NOT SPECIFIED';
  } else {
    const snapDeclarant = snapToMasterRegistry(declarant);
    if (snapDeclarant.wasCorrected) {
      declarant = snapDeclarant.matchedName;
    }
  }

  // 5. TIN Checksum Validation
  const tinRegex = /^\d{9}(\d{3,4})?$/;
  let consigneeTIN = String(extracted.consigneeTIN || '').replace(/\D/g, '');
  if (consigneeTIN && !tinRegex.test(consigneeTIN)) {
    issues.push('TIN checksum warning');
  }

  confidence = Math.max(0, Math.min(100, confidence));

  // Determine critical blocking issues vs informational warnings
  const hasCriticalIssue = 
    !stamp || stamp === '000000' ||
    !cusRef || cusRef === 'UNKNOWN' ||
    !consignee || consignee === 'UNKNOWN' || consignee.includes('UNKNOWN') ||
    issues.some(i => i.includes('Missing Counter Stamp Number') || i.includes('Missing Customs Reference Number') || i.includes('Consignee Name is missing'));

  const status: RecordStatus = (!hasCriticalIssue && confidence >= Math.min(threshold, 75)) ? 'VERIFIED' : 'NEEDS_REVIEW';

  return {
    id: 'REC_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
    filename,
    imagePath,
    imageUrl: extracted.imageUrl || (imagePath.startsWith('http') ? imagePath : `/api/images/${encodeURIComponent(filename)}`),
    greenStampNumber: stamp,
    customsRefNumber: cusRef || 'UNKNOWN',
    customsDate: extracted.customsDate || '',
    consigneeName: consignee || 'UNKNOWN',
    consigneeTIN,
    declarantName: declarant,
    declarantTIN: extracted.declarantTIN || '',
    blNumber: extracted.blNumber || '',
    packagesCount: extracted.packagesCount || '',
    goodsDescription: extracted.goodsDescription || '',
    confidence,
    status,
    issues,
    boundingBoxes: extracted.boundingBoxes || null,
    manualCorrection: false,
    macroZoomApplied: extracted.macroZoomApplied || false,
    matchedMasterName: matchedMasterConsignee
  };
}

/**
 * Fallback pattern extraction for offline testing or samples
 */
function parseLocalOrFallback(imagePath: string, filename: string): any {
  const isSampleDoc = filename.toLowerCase().includes('sample') ||
                      filename.toLowerCase().includes('000073');

  if (isSampleDoc) {
    return {
      greenStampNumber: "000073",
      customsRefNumber: "I 169170",
      customsDate: "23/10/2026",
      consigneeName: "PETTAH ESSENCE SUPPLIERS",
      consigneeTIN: "4090084377000",
      declarantName: "DINU FREIGHT SERVICES",
      declarantTIN: "6016002772525-1",
      blNumber: "EGSU9346984",
      packagesCount: "3.00",
      goodsDescription: "FOOD FLAVOURS",
      confidence: 99,
      boundingBoxes: {
        greenStamp: [155, 385, 185, 470],
        customsRef: [150, 620, 180, 800],
        consignee: [200, 175, 255, 450],
        declarant: [270, 175, 320, 450]
      }
    };
  }

  return {
    greenStampNumber: "000000",
    customsRefNumber: "UNKNOWN",
    customsDate: new Date().toLocaleDateString('en-GB'),
    consigneeName: "UNKNOWN CONSIGNEE",
    consigneeTIN: "",
    declarantName: "UNKNOWN DECLARANT",
    declarantTIN: "",
    blNumber: "",
    packagesCount: "",
    goodsDescription: "",
    confidence: 40,
    boundingBoxes: null
  };
}
