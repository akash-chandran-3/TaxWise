// Route tests for POST /api/expenses/scan-bill. Groq is never called: readBill
// is mocked, so these tests check status codes, limits and that nothing is saved.
jest.mock('../src/models/expenses', () => ({ createExpense: jest.fn() }));
jest.mock('../src/ai/billReader', () => ({
  ...jest.requireActual('../src/ai/billReader'), // keep the real checkImage
  isConfigured: jest.fn(),
  readBill: jest.fn(),
  todayInIndia: jest.fn(),
}));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const expenses = require('../src/models/expenses');
const billReader = require('../src/ai/billReader');

const tokenFor = (userId) => `Bearer ${jwt.sign({ userId }, 'test-secret')}`;
const auth = tokenFor(9);
const image = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const draft = { amount: 450, category: 'Food', date: '2026-12-05', note: 'Cafe (scanned bill)' };

const scan = (body, authHeader = auth) =>
  request(app).post('/api/expenses/scan-bill').set('Authorization', authHeader).send(body);

beforeEach(() => {
  jest.resetAllMocks();
  billReader.isConfigured.mockReturnValue(true);
  billReader.todayInIndia.mockReturnValue('2026-12-10');
});

test('needs a token (401)', async () => {
  const res = await request(app).post('/api/expenses/scan-bill').send({ image });
  expect(res.status).toBe(401);
});

test('returns a draft and saves nothing (200)', async () => {
  billReader.readBill.mockResolvedValue({ draft, warnings: [] });

  const res = await scan({ image });

  expect(res.status).toBe(200);
  expect(res.body).toEqual({ draft, warnings: [] });
  expect(billReader.readBill).toHaveBeenCalledWith(image, expect.arrayContaining(['Food', 'Other']), '2026-12-10');
  expect(expenses.createExpense).not.toHaveBeenCalled();
});

test('rejects something that is not an image before calling Groq (400)', async () => {
  const res = await scan({ image: 'https://example.com/bill.jpg' });
  expect(res.status).toBe(400);
  expect(billReader.readBill).not.toHaveBeenCalled();
});

test('accepts a photo bigger than the normal 100 KB body limit', async () => {
  billReader.readBill.mockResolvedValue({ draft, warnings: [] });
  const bigImage = `data:image/jpeg;base64,${'A'.repeat(2 * 1024 * 1024)}`; // about 1.5 MB
  const res = await scan({ image: bigImage });
  expect(res.status).toBe(200);
});

test('rejects a body over 6 MB (413)', async () => {
  const res = await scan({ image: `data:image/jpeg;base64,${'A'.repeat(7 * 1024 * 1024)}` });
  expect(res.status).toBe(413);
});

test('says so when the photo is not a bill (422)', async () => {
  billReader.readBill.mockResolvedValue({ error: "That doesn't look like a bill or receipt." });
  const res = await scan({ image });
  expect(res.status).toBe(422);
  expect(res.body.error).toMatch(/bill/);
});

test('a Groq failure becomes a friendly 502', async () => {
  const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
  billReader.readBill.mockRejectedValue(Object.assign(new Error('upstream timeout'), { status: 504 }));

  const res = await scan({ image });

  expect(res.status).toBe(502);
  expect(res.body.error).toMatch(/enter the expense by hand/);
  expect(res.body.error).not.toMatch(/timeout/); // no internal details leak out
  quiet.mockRestore();
});

test('without GROQ_API_KEY the route answers 503', async () => {
  billReader.isConfigured.mockReturnValue(false);
  const res = await scan({ image });
  expect(res.status).toBe(503);
  expect(billReader.readBill).not.toHaveBeenCalled();
});

test('allows 10 scans per user, then 429', async () => {
  billReader.readBill.mockResolvedValue({ draft, warnings: [] });
  const busyUser = tokenFor(77); // a separate user, so other tests don't count

  for (let i = 0; i < 10; i += 1) {
    expect((await scan({ image }, busyUser)).status).toBe(200);
  }
  const res = await scan({ image }, busyUser);
  expect(res.status).toBe(429);
  expect(billReader.readBill).toHaveBeenCalledTimes(10);
});
