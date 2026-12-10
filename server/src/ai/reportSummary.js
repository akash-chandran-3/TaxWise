// Turns the monthly report (already calculated by monthlyReport.js) into a short,
// friendly paragraph using a Groq text model.
//
// The model is only allowed to REWORD facts. It gets the finished numbers, never
// the raw expenses or notes, and parseSummaryReply() rejects any reply containing
// a number that isn't in those facts. So the AI can't invent or miscalculate money.
const { Groq } = require('groq-sdk');

const DEFAULT_MODEL = 'openai/gpt-oss-120b'; // a Groq "production" model
const MAX_SUMMARY_LENGTH = 1000;

const SYSTEM_PROMPT = `You write short, friendly monthly spending summaries for an Indian expense-tracking app.
Rules:
- Use ONLY the facts you are given. Every number you write must be one of the numbers in the facts.
- Write rupee amounts like ₹12,700 (Indian digit grouping) and percentages exactly as given.
- Do not work out any new numbers (no differences, totals or percentages of your own).
- For decreases write "less" or "down", never a minus sign.
- The average covers only the earlier months (earlierMonthsInAverage of them), not every month shown.
- Say what changed, but don't guess why. No investment, tax or financial advice.
- 3 or 4 sentences of plain text: no lists, headings or emoji.
Reply as JSON: {"summary": "..."}`;

function isConfigured() {
  return Boolean(process.env.GROQ_API_KEY);
}

// '2026-12' -> 'December 2026'
function monthName(month) {
  const [year, mon] = month.split('-').map(Number);
  return new Date(Date.UTC(year, mon - 1, 1)).toLocaleDateString('en-IN', {
    month: 'long', year: 'numeric', timeZone: 'UTC',
  });
}

// Only what the model needs, already calculated, with readable month names.
function buildFacts(report, monthsShown) {
  return {
    month: monthName(report.month),
    totalSpent: report.total,
    numberOfExpenses: report.count,
    previousMonth: monthName(report.previousMonth),
    previousMonthTotal: report.previousTotal,
    changeFromPreviousMonth: report.changeAmount,
    changeFromPreviousMonthPct: report.changePct, // null = nothing spent last month
    monthsShown,
    earlierMonthsInAverage: monthsShown - 1,
    averageOfEarlierMonths: report.averageTotal,
    vsAveragePct: report.vsAveragePct,
    topCategory: report.topCategory,
    biggestIncrease: report.biggestIncrease,
    categories: report.categories.map((c) => ({
      category: c.category, thisMonth: c.total, previousMonth: c.previousTotal, change: c.change,
    })),
  };
}

// Every number the summary may mention: each fact (as a positive number, plus its
// rounded forms, so "25.7%" may become "26%") and the years in the month names.
function allowedNumbers(facts) {
  const allowed = new Set();
  const add = (n) => {
    const value = Math.abs(n);
    allowed.add(value);
    allowed.add(Math.round(value));
    allowed.add(Math.round(value * 10) / 10);
  };
  const walk = (value) => {
    if (typeof value === 'number') add(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(facts);
  for (const name of [facts.month, facts.previousMonth]) {
    const year = /\d{4}/.exec(name);
    if (year) add(Number(year[0]));
  }
  return allowed;
}

// Small numbers written as words ("six-month average") are checked too. "one" is
// left out because it's mostly used as an ordinary word ("one category").
const NUMBER_WORDS = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};

// Numbers written in the text: "₹12,700" -> 12700, "1,27,000" -> 127000, "25.7%" -> 25.7, "six" -> 6
function numbersIn(text) {
  const digits = (text.match(/\d+(?:,\d+)*(?:\.\d+)?/g) || []).map((s) => Number(s.replace(/,/g, '')));
  const words = (text.toLowerCase().match(/\b[a-z]+\b/g) || [])
    .filter((word) => word in NUMBER_WORDS)
    .map((word) => NUMBER_WORDS[word]);
  return [...digits, ...words];
}

// Pure function: model text -> { summary } or { error }.
function parseSummaryReply(text, facts) {
  let summary;
  try {
    summary = JSON.parse(text).summary;
  } catch {
    return { error: 'bad_reply' };
  }
  if (typeof summary !== 'string' || summary.trim() === '' || summary.length > MAX_SUMMARY_LENGTH) {
    return { error: 'bad_reply' };
  }
  const allowed = allowedNumbers(facts);
  const unknown = numbersIn(summary).filter((n) => !allowed.has(n));
  if (unknown.length > 0) return { error: 'numbers_mismatch', unknown };
  return { summary: summary.trim() };
}

async function askModel(facts) {
  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY, timeout: 30_000, maxRetries: 1 });
  const completion = await groq.chat.completions.create({
    model: process.env.GROQ_TEXT_MODEL || DEFAULT_MODEL,
    temperature: 0.3, // a little variety in wording; the numbers are checked anyway
    max_completion_tokens: 1024,
    include_reasoning: false, // this model "thinks" first; we only want the answer
    reasoning_effort: 'low',
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'monthly_summary',
        strict: true,
        schema: {
          type: 'object',
          properties: { summary: { type: 'string' } },
          required: ['summary'],
          additionalProperties: false,
        },
      },
    },
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: JSON.stringify(facts) },
    ],
  });
  return completion.choices[0]?.message?.content ?? '';
}

async function summarize(report, monthsShown) {
  const facts = buildFacts(report, monthsShown);
  return parseSummaryReply(await askModel(facts), facts);
}

module.exports = { isConfigured, monthName, buildFacts, allowedNumbers, numbersIn, parseSummaryReply, summarize };
