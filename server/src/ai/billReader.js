// Reads a photo of a bill with a Groq vision model and turns the answer into a
// DRAFT expense. Nothing is saved here: the user checks the draft, fixes it if
// needed, and saves it through the normal POST /api/expenses route.
//
// The model's reply is never trusted as-is. parseBillReply() checks every field
// and falls back to something safe (with a warning) when a field looks wrong.
const { Groq } = require('groq-sdk');
const { isValidDate } = require('../validation');

// Groq's vision models were all "preview" when this was written, so the model
// can be changed with GROQ_VISION_MODEL without touching the code.
const DEFAULT_MODEL = 'qwen/qwen3.8-27b';
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // the browser shrinks photos well below this
const DATA_URL = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

function isConfigured() {
  return Boolean(process.env.GROQ_API_KEY);
}

// Returns an error message, or null if the image is acceptable.
function checkImage(image) {
  const match = typeof image === 'string' ? DATA_URL.exec(image) : null;
  if (!match) return 'image must be a JPEG, PNG or WebP data URL (data:image/jpeg;base64,...)';
  const base64 = match[2];
  const bytes = (base64.length * 3) / 4 - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
  if (bytes > MAX_IMAGE_BYTES) return 'The photo is too large (max 4 MB)';
  return null;
}

// Today's date in India as YYYY-MM-DD. The server may run in UTC (Render does),
// where it can still be "yesterday" for the first 5½ hours of an Indian day.
function todayInIndia() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

function buildPrompt(categories, today) {
  return `You read photos of Indian bills and receipts. Today is ${today}.
Reply with ONLY a JSON object with these keys:
- "isBill": true if the photo is a bill, receipt or invoice, otherwise false
- "amount": the final total paid in rupees (the grand total including taxes), as a number, or null if you can't read it
- "date": the bill date as YYYY-MM-DD, or null if there is none. Indian bills usually write dates day first (05/10/2026 is 5 October 2026).
- "merchant": the shop or company name, or null
- "category": exactly one of ${JSON.stringify(categories)}
Do not guess numbers you cannot read; use null instead.`;
}

// Sends the photo to Groq and returns the model's raw text reply.
async function askModel(image, categories, today) {
  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY, timeout: 30_000, maxRetries: 1 });
  const completion = await groq.chat.completions.create({
    model: process.env.GROQ_VISION_MODEL || DEFAULT_MODEL,
    temperature: 0, // we want the same reading every time, not creativity
    max_completion_tokens: 2048,
    response_format: { type: 'json_object' },
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: buildPrompt(categories, today) },
          { type: 'image_url', image_url: { url: image } },
        ],
      },
    ],
  });
  return completion.choices[0]?.message?.content ?? '';
}

// Pure function: model text -> { draft, warnings } or { error }.
function parseBillReply(text, categories, today) {
  // Some models "think out loud" first; keep only the JSON object.
  const cleaned = String(text).replace(/<think>[\s\S]*?<\/think>/g, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  let data;
  try {
    data = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return { error: "The bill couldn't be read. Try a clearer photo, or enter it by hand." };
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return { error: "The bill couldn't be read. Try a clearer photo, or enter it by hand." };
  }
  if (data.isBill === false) {
    return { error: "That doesn't look like a bill or receipt." };
  }

  const warnings = [];

  // Amount: accept 1234.5 or "₹1,234.50"; anything else becomes blank for the user to fill.
  let amount = data.amount;
  if (typeof amount === 'string') amount = Number(amount.replace(/^\s*(rs\.?|inr|₹)/i, '').replace(/[,\s]/g, ''));
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
    amount = null;
    warnings.push("Couldn't find the total. Please enter the amount.");
  } else {
    amount = Math.round(amount * 100) / 100;
  }

  let date = data.date;
  if (!isValidDate(date)) {
    date = today;
    warnings.push("Couldn't read the date, so today's date is filled in.");
  } else if (date > today) {
    // ISO dates compare correctly as strings.
    date = today;
    warnings.push("The date read from the bill is in the future, so today's date is filled in.");
  }

  let category = data.category;
  if (!categories.includes(category)) {
    category = 'Other';
    warnings.push('Category set to Other. Change it if needed.');
  }

  const merchant = typeof data.merchant === 'string' ? data.merchant.trim().slice(0, 80) : '';
  const note = merchant ? `${merchant} (scanned bill)` : 'Scanned bill';

  return { draft: { amount, category, date, note }, warnings };
}

async function readBill(image, categories, today) {
  return parseBillReply(await askModel(image, categories, today), categories, today);
}

module.exports = { MAX_IMAGE_BYTES, isConfigured, checkImage, todayInIndia, parseBillReply, readBill };
