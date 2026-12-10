// CRUD for /api/expenses, plus /categories, /summary?month=YYYY-MM, /dashboard
// (+ its AI summary) and /scan-bill
const express = require('express');
const requireAuth = require('../middleware/requireAuth');
const { isValidDate, isValidMonth, monthRange } = require('../validation');
const expenses = require('../models/expenses');
const { monthsEndingAt, buildMonths, buildReport } = require('../reports/monthlyReport');
const billReader = require('../ai/billReader');
const reportSummary = require('../ai/reportSummary');
const { createLimiter } = require('../rateLimit');

const router = express.Router();
router.use(requireAuth);

// Each AI call uses the free Groq quota, so one account gets 10 of each per 10 minutes.
const scanLimiter = createLimiter({ limit: 10, windowMs: 10 * 60 * 1000 });
const summaryLimiter = createLimiter({ limit: 10, windowMs: 10 * 60 * 1000 });

// A fixed list keeps the pie chart readable and the data clean.
const CATEGORIES = ['Food', 'Rent', 'Transport', 'Utilities', 'Shopping', 'Health', 'Entertainment', 'Other'];
const MAX_EXPENSE = 9_999_999_999.99; // largest value DECIMAL(12,2) can hold

// Turns the request body into a clean expense, or returns an error message.
function parseExpense(body) {
  const { amount, category, date } = body;
  const note = body.note ?? '';

  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > MAX_EXPENSE) {
    return { error: 'Amount must be a number greater than 0' };
  }
  if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) {
    return { error: 'Amount can have at most 2 decimal places' };
  }
  if (!CATEGORIES.includes(category)) {
    return { error: `Category must be one of: ${CATEGORIES.join(', ')}` };
  }
  if (!isValidDate(date)) {
    return { error: 'Date must be a real date in YYYY-MM-DD format' };
  }
  if (typeof note !== 'string' || note.trim().length > 255) {
    return { error: 'Note must be text of at most 255 characters' };
  }

  return { expense: { amount, category, date, note: note.trim() || null } };
}

// Route ids come in as strings; only accept positive whole numbers.
function parseId(raw) {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

router.get('/categories', (req, res) => {
  res.json({ categories: CATEGORIES });
});

router.get('/summary', async (req, res) => {
  const { month } = req.query;
  if (!isValidMonth(month)) {
    return res.status(400).json({ error: 'Query parameter month is required, e.g. ?month=2026-10' });
  }
  const byCategory = await expenses.monthlySummary(req.userId, month);
  const total = byCategory.reduce((sum, row) => sum + row.total, 0);
  res.json({ month, total: Math.round(total * 100) / 100, byCategory });
});

// POST /api/expenses/scan-bill  { image: 'data:image/jpeg;base64,...' }
// Returns a DRAFT expense read from the photo. It does not save anything: the
// client fills the form with it, and the user checks it before saving.
router.post('/scan-bill', async (req, res) => {
  if (!billReader.isConfigured()) {
    return res.status(503).json({ error: 'Bill scanning is not set up on this server. Enter the expense by hand.' });
  }
  const imageError = billReader.checkImage(req.body?.image);
  if (imageError) return res.status(400).json({ error: imageError });
  if (!scanLimiter.allow(req.userId)) {
    return res.status(429).json({ error: 'Too many scans. Please wait a few minutes and try again.' });
  }

  let result;
  try {
    result = await billReader.readBill(req.body.image, CATEGORIES, billReader.todayInIndia());
  } catch (err) {
    // Groq down, timed out, rate-limited or the key is wrong. Log it; the user can still type it in.
    console.error('Bill scan failed:', err.status ?? '', err.message);
    return res.status(502).json({ error: 'The bill reader is unavailable right now. Please enter the expense by hand.' });
  }
  if (result.error) return res.status(422).json({ error: result.error });
  res.json(result);
});

// GET /api/expenses/dashboard?month=2026-10&months=6
// Totals for the `months` months ending at `month`, plus a report on `month`.
// Must be registered before '/:id', or 'dashboard' would be treated as an id.
router.get('/dashboard', async (req, res) => {
  const { count, error } = checkDashboardInput(req.query.month, req.query.months);
  if (error) return res.status(400).json({ error });
  res.json(await loadDashboard(req.userId, req.query.month, count));
});

// POST /api/expenses/dashboard/summary  { month: '2026-12', months: 6 }
// A short AI-written paragraph about that month's report. The server works the
// report out again from the database (it never trusts numbers sent by the
// browser), and reportSummary rejects any reply containing a number not in it.
router.post('/dashboard/summary', async (req, res) => {
  if (!reportSummary.isConfigured()) {
    return res.status(503).json({ error: 'AI summaries are not set up on this server.' });
  }
  const { month, months } = req.body || {};
  const { count, error } = checkDashboardInput(month, months);
  if (error) return res.status(400).json({ error });

  const { report } = await loadDashboard(req.userId, month, count);
  if (report.total === 0) {
    return res.status(422).json({ error: 'Nothing was logged that month, so there is nothing to summarise.' });
  }
  if (!summaryLimiter.allow(req.userId)) {
    return res.status(429).json({ error: 'Too many summaries. Please wait a few minutes and try again.' });
  }

  let result;
  try {
    result = await reportSummary.summarize(report, count);
  } catch (err) {
    console.error('Report summary failed:', err.status ?? '', err.message);
    return res.status(502).json({ error: 'The AI summary is unavailable right now. The report above is complete without it.' });
  }
  if (result.error) {
    // Most likely the model wrote a number that isn't in the report. Never show that.
    console.warn('Report summary rejected:', result.error, result.unknown ?? '');
    return res.status(502).json({ error: "The AI summary didn't match your numbers, so it wasn't shown. Try again." });
  }
  res.json({ summary: result.summary });
});

// Shared by both dashboard routes. `months` may arrive as a query string ("6")
// or a JSON number (6); it defaults to 6.
function checkDashboardInput(month, months) {
  const count = months === undefined ? 6 : Number(months);
  if (!isValidMonth(month)) return { error: 'month is required, e.g. 2026-10' };
  if (!Number.isInteger(count) || count < 2 || count > 24) {
    return { error: 'months must be a whole number from 2 to 24' };
  }
  return { count };
}

async function loadDashboard(userId, month, count) {
  const months = monthsEndingAt(month, count);
  const { start } = monthRange(months[0]);
  const { end } = monthRange(month);
  const series = buildMonths(await expenses.monthlyTotals(userId, start, end), months);
  return { months: series, report: buildReport(series) };
}

router.get('/', async (req, res) => {
  const { month } = req.query;
  if (month !== undefined && !isValidMonth(month)) {
    return res.status(400).json({ error: 'month must look like 2026-10' });
  }
  res.json({ expenses: await expenses.listExpenses(req.userId, month) });
});

router.get('/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Expense id must be a positive whole number' });

  const expense = await expenses.getExpense(req.userId, id);
  // 404 (not 403) for other users' expenses, so we don't reveal that the id exists.
  if (!expense) return res.status(404).json({ error: 'Expense not found' });
  res.json({ expense });
});

router.post('/', async (req, res) => {
  const { expense, error } = parseExpense(req.body || {});
  if (error) return res.status(400).json({ error });
  res.status(201).json({ expense: await expenses.createExpense(req.userId, expense) });
});

router.put('/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Expense id must be a positive whole number' });

  const { expense, error } = parseExpense(req.body || {});
  if (error) return res.status(400).json({ error });

  const updated = await expenses.updateExpense(req.userId, id, expense);
  if (!updated) return res.status(404).json({ error: 'Expense not found' });
  res.json({ expense: updated });
});

router.delete('/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Expense id must be a positive whole number' });

  const deleted = await expenses.deleteExpense(req.userId, id);
  if (!deleted) return res.status(404).json({ error: 'Expense not found' });
  res.status(204).end();
});

module.exports = router;
