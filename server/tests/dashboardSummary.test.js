// Route tests for POST /api/expenses/dashboard/summary. Groq is never called:
// summarize() is mocked. The report itself comes from the (mocked) database.
jest.mock('../src/models/expenses', () => ({ monthlyTotals: jest.fn() }));
jest.mock('../src/ai/reportSummary', () => ({ isConfigured: jest.fn(), summarize: jest.fn() }));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const expenses = require('../src/models/expenses');
const reportSummary = require('../src/ai/reportSummary');

const tokenFor = (userId) => `Bearer ${jwt.sign({ userId }, 'test-secret')}`;
const auth = tokenFor(9);
const rows = [
  { month: '2026-11', category: 'Food', total: 3000, count: 2 },
  { month: '2026-12', category: 'Food', total: 4500, count: 3 },
];
const ask = (body, authHeader = auth) =>
  request(app).post('/api/expenses/dashboard/summary').set('Authorization', authHeader).send(body);

beforeEach(() => {
  jest.resetAllMocks();
  reportSummary.isConfigured.mockReturnValue(true);
  expenses.monthlyTotals.mockResolvedValue(rows);
});

test('needs a token (401)', async () => {
  expect((await request(app).post('/api/expenses/dashboard/summary').send({ month: '2026-12' })).status).toBe(401);
});

test('summarises the report worked out on the server (200)', async () => {
  reportSummary.summarize.mockResolvedValue({ summary: 'You spent ₹4,500 in December 2026.' });

  const res = await ask({ month: '2026-12', months: 3 });

  expect(res.status).toBe(200);
  expect(res.body).toEqual({ summary: 'You spent ₹4,500 in December 2026.' });
  expect(expenses.monthlyTotals).toHaveBeenCalledWith(9, '2026-10-01', '2027-01-01');
  const [report, monthsShown] = reportSummary.summarize.mock.calls[0];
  expect(report).toMatchObject({ month: '2026-12', total: 4500, previousTotal: 3000 });
  expect(monthsShown).toBe(3);
});

test('ignores any numbers the browser sends', async () => {
  reportSummary.summarize.mockResolvedValue({ summary: 'ok' });
  await ask({ month: '2026-12', months: 3, report: { total: 999999 } });
  expect(reportSummary.summarize.mock.calls[0][0].total).toBe(4500);
});

test.each([
  ['no month', {}],
  ['a bad month', { month: '2026-13' }],
  ['too many months', { month: '2026-12', months: 30 }],
])('rejects %s (400)', async (_label, body) => {
  expect((await ask(body)).status).toBe(400);
  expect(reportSummary.summarize).not.toHaveBeenCalled();
});

test('a month with no spending is not sent to the AI (422)', async () => {
  expenses.monthlyTotals.mockResolvedValue([]);
  const res = await ask({ month: '2026-12' });
  expect(res.status).toBe(422);
  expect(reportSummary.summarize).not.toHaveBeenCalled();
});

test('a summary with made-up numbers is not shown (502)', async () => {
  const quiet = jest.spyOn(console, 'warn').mockImplementation(() => {});
  reportSummary.summarize.mockResolvedValue({ error: 'numbers_mismatch', unknown: [4400] });

  const res = await ask({ month: '2026-12' });

  expect(res.status).toBe(502);
  expect(res.body.error).toMatch(/didn't match your numbers/);
  expect(res.body.summary).toBeUndefined();
  quiet.mockRestore();
});

test('a Groq failure becomes a friendly 502', async () => {
  const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
  reportSummary.summarize.mockRejectedValue(new Error('connect ECONNRESET'));
  const res = await ask({ month: '2026-12' });
  expect(res.status).toBe(502);
  expect(res.body.error).not.toMatch(/ECONNRESET/);
  quiet.mockRestore();
});

test('without GROQ_API_KEY the route answers 503', async () => {
  reportSummary.isConfigured.mockReturnValue(false);
  expect((await ask({ month: '2026-12' })).status).toBe(503);
});

test('allows 10 summaries per user, then 429', async () => {
  reportSummary.summarize.mockResolvedValue({ summary: 'ok' });
  const busyUser = tokenFor(78);
  for (let i = 0; i < 10; i += 1) expect((await ask({ month: '2026-12' }, busyUser)).status).toBe(200);
  expect((await ask({ month: '2026-12' }, busyUser)).status).toBe(429);
});
