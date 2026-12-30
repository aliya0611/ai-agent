const http = require('http');
const fs = require('fs');
const path = require('path');
const { parseLaptopsCsv, recommendLaptops, RULES, PRIORITY_LABELS, formatInr } = require('./rules');

// Load .env if present (without external dependencies)
function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex === -1) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const val = trimmed.slice(eqIndex + 1).trim().replace(/^["']|["']$/g, '');
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnvFile(path.join(__dirname, '.env'));

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const CSV_PATH = path.join(__dirname, 'laptops.csv');
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

function readLaptops() {
  const csvText = fs.readFileSync(CSV_PATH, 'utf8');
  return parseLaptopsCsv(csvText);
}

function isGeminiConfigured() {
  const key = process.env.GEMINI_API_KEY || '';
  return Boolean(key && key !== 'your_gemini_api_key_here');
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1e6) {
        reject(new Error('Request body too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * Calls Gemini API to parse natural/Hinglish user messages, handle follow-ups,
 * or politely decline unrelated topics. Never invents laptops or specs.
 */
async function callGeminiChat({ message, currentAnswers, history, top3 }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!isGeminiConfigured()) {
    return { available: false, reason: 'missing_key' };
  }

  const top3Context = (top3 || []).map((l, idx) => ({
    rank: idx + 1,
    name: l.name,
    price: formatInr(l.price),
    processor: l.processor,
    ram: l.ram,
    ramUpgradable: l.ramUpgradable ? 'yes' : 'no',
    storage: l.storage,
    graphics: l.graphics,
    weightKg: l.weightKg,
    batteryHoursClaimed: l.batteryHours,
    score: l.score,
    whyItSuits: l.whyItSuits,
    drawback: l.drawback,
  }));

  const systemPrompt = `You are "Laptop Advisor", a friendly, plain-English assistant helping non-technical users in India pick a laptop.
You understand English and Hinglish (e.g. "mera budget 60k hai", "daily college le jana hai", "gaming ke liye chahiye", "nahi ab programming karni hai").

CRITICAL RULES:
1. NEVER invent laptops, prices, or specs. Only refer to laptops provided in TOP_3_CONTEXT if discussing recommendations. If data is missing, say so.
2. You do NOT make recommendations yourself — the rule engine makes all recommendations from the 4 structured fields:
   - budget: integer in INR (e.g. 50000 for 50k, 100000 for 1 lakh) or null if not mentioned
   - use: one of "study", "programming", "gaming", "video_editing", or null
   - carryDaily: boolean (true if carried daily / lightweight / college / travel, false if desk-only) or null
   - priority: one of "price", "battery", "performance", "weight", or null
3. Support mid-conversation changes of mind: if the user changes an earlier answer (e.g., "actually make it 80k" or "ab gaming nahi, study chahiye"), include the new value in updates so it overwrites the old one.
4. Classify the user's message intent as one of:
   - "preference_update": user gave or changed budget/use/carryDaily/priority, OR gave a vague laptop request like "good laptop" (in which case updates is {} and reply warmly asks what they'll use it for or their budget).
   - "followup_question": user asks to compare recommended laptops ("compare these two") or asks a tech question ("what is RAM?", "SSD kya hota hai?"). Answer in simple, friendly language using ONLY TOP_3_CONTEXT for laptop comparisons.
   - "unrelated": user asks about something unrelated to laptops (weather, cricket, jokes, coding help, etc.). Politely decline and invite them back to choosing a laptop.
   - "unclear": gibberish or unintelligible text. Politely ask them to rephrase or use the tap buttons.

Return ONLY valid JSON matching this exact schema:
{
  "intent": "preference_update" | "followup_question" | "unrelated" | "unclear",
  "updates": {
    "budget"?: number,
    "use"?: "study" | "programming" | "gaming" | "video_editing",
    "carryDaily"?: boolean,
    "priority"?: "price" | "battery" | "performance" | "weight"
  },
  "reply": "Short, friendly 1-3 sentence response in plain English (or matching user's simple Hinglish tone if they used Hinglish)."
}

CURRENT_ANSWERS: ${JSON.stringify(currentAnswers || {})}
TOP_3_CONTEXT: ${JSON.stringify(top3Context)}
RECENT_HISTORY: ${JSON.stringify((history || []).slice(-6))}`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: String(message || '') }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    const err = new Error(`Gemini API error (${response.status}): ${errText.slice(0, 200)}`);
    err.status = response.status;
    throw err;
  }

  const data = await response.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  const parsed = JSON.parse(rawText);
  return { available: true, parsed };
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (req.method === 'GET' && urlPath === '/api/meta') {
    try {
      const laptops = readLaptops();
      const prices = laptops.map((l) => l.price);
      const minPrice = Math.min(...prices);
      const maxPrice = Math.max(...prices);
      return sendJson(res, 200, {
        totalLaptops: laptops.length,
        hasSampleData: laptops.some((l) => l.isSampleData),
        minBudget: 15000,
        maxBudget: Math.max(maxPrice + 10000, 175000),
        minCatalogPrice: minPrice,
        maxCatalogPrice: maxPrice,
        geminiEnabled: isGeminiConfigured(),
      });
    } catch (err) {
      return sendJson(res, 500, { error: 'Could not read laptops.csv' });
    }
  }

  if (req.method === 'POST' && urlPath === '/api/recommend') {
    try {
      const body = await readJsonBody(req);
      const laptops = readLaptops();
      const result = recommendLaptops(laptops, body.preferences || {});
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { error: err.message || 'Bad request' });
    }
  }

  if (req.method === 'POST' && urlPath === '/api/chat') {
    try {
      const body = await readJsonBody(req);
      const message = String(body.message || '').trim();
      if (!message) {
        return sendJson(res, 400, { error: 'Empty message' });
      }

      const currentAnswers = body.currentAnswers || {};
      const laptops = readLaptops();

      // Compute current top3 context if enough answers exist
      let top3 = [];
      if (
        currentAnswers.budget ||
        currentAnswers.use ||
        typeof currentAnswers.carryDaily === 'boolean' ||
        currentAnswers.priority
      ) {
        top3 = recommendLaptops(laptops, currentAnswers).top3;
      }

      try {
        const aiResult = await callGeminiChat({
          message,
          currentAnswers,
          history: body.history || [],
          top3,
        });

        if (!aiResult.available) {
          return sendJson(res, 200, {
            fallback: true,
            reason: aiResult.reason,
            reply:
              'AI typing is not active right now (no Gemini API key set), but all the tap buttons work!',
          });
        }

        const { intent, updates, reply } = aiResult.parsed;
        return sendJson(res, 200, {
          fallback: false,
          intent: intent || 'unclear',
          updates: updates && typeof updates === 'object' ? updates : {},
          reply: reply || 'Got it!',
        });
      } catch (aiErr) {
        return sendJson(res, 200, {
          fallback: true,
          reason: 'gemini_error',
          reply:
            'AI chat is temporarily unavailable or offline right now, but all tap buttons and rules still work!',
        });
      }
    } catch (err) {
      return sendJson(res, 400, { error: err.message || 'Bad request' });
    }
  }

  // Serve static files from public/
  let filePath = path.join(PUBLIC_DIR, urlPath === '/' ? 'index.html' : urlPath);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  });
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Laptop Advisor running at http://localhost:${PORT}`);
  });
}

module.exports = { server, callGeminiChat };
