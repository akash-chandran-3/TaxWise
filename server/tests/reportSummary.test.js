// Unit tests for the AI report summary checks. No network: these test what we
// send to the model and how its reply is checked, not the model itself.
const { monthName, buildFacts, numbersIn, parseSummaryReply } = require('../src/ai/reportSummary');
const { buildMonths, buildReport } = require('../src/reports/monthlyReport');

// December 2026: ₹12,700 (Rent 10,000 · Health 1,500 · Food 1,200) vs November ₹17,100.
const report = buildReport(buildMonths([
  { month: '2026-11', category: 'Rent', total: 10000, count: 1 },
  { month: '2026-11', category: 'Food', total: 2500, count: 1 },
  { month: '2026-11', category: 'Shopping', total: 4000, count: 1 },
  { month: '2026-11', category: 'Transport', total: 600, count: 1 },
  { month: '2026-12', category: 'Rent', total: 10000, count: 1 },
  { month: '2026-12', category: 'Health', total: 1500, count: 1 },
  { month: '2026-12', category: 'Food', total: 1200, count: 2 },
], ['2026-10', '2026-11', '2026-12']));
const facts = buildFacts(report, 3);
const reply = (summary) => JSON.stringify({ summary });

test('month names are written out', () => {
  expect(monthName('2026-12')).toBe('December 2026');
  expect(monthName('2027-01')).toBe('January 2027');
});

test('the model gets finished numbers only, with readable months', () => {
  expect(facts).toMatchObject({
    month: 'December 2026', totalSpent: 12700, numberOfExpenses: 4,
    previousMonth: 'November 2026', previousMonthTotal: 17100,
    changeFromPreviousMonth: -4400, changeFromPreviousMonthPct: -25.7, monthsShown: 3, earlierMonthsInAverage: 2,
  });
  expect(facts.categories[0]).toEqual({ category: 'Rent', thisMonth: 10000, previousMonth: 10000, change: 0 });
});

test('reads numbers the way they are written in India, and small number words', () => {
  expect(numbersIn('₹12,700 and ₹1,27,000 (25.7%) in 2026')).toEqual([12700, 127000, 25.7, 2026]);
  expect(numbersIn('the six-month average, Two categories, one note')).toEqual([6, 2]);
});

test('rejects a wrong number written as a word', () => {
  // No fact is 7, so "seven" must have been made up.
  expect(parseSummaryReply(reply('That is above your seven-month average.'), facts))
    .toEqual({ error: 'numbers_mismatch', unknown: [7] });
});

test('accepts a summary that only uses numbers from the facts', () => {
  const text = 'In December 2026 you spent ₹12,700 across 4 expenses, which is ₹4,400 (25.7%) less than November 2026. '
    + 'Rent was the biggest share at ₹10,000. Health was new this month at ₹1,500.';
  expect(parseSummaryReply(reply(text), facts)).toEqual({ summary: text });
});

test('allows a percentage rounded to a whole number', () => {
  expect(parseSummaryReply(reply('Spending fell by about 26% to ₹12,700.'), facts).summary).toBeDefined();
});

test('allows mentioning the number of earlier months', () => {
  expect(parseSummaryReply(reply('That is above your average for the 2 earlier months.'), facts).summary).toBeDefined();
});

test('rejects a summary with a number that is not in the facts', () => {
  // ₹4,500 is made up (the real change is ₹4,400).
  expect(parseSummaryReply(reply('You spent ₹4,500 less than last month.'), facts))
    .toEqual({ error: 'numbers_mismatch', unknown: [4500] });
});

test('rejects a number the model worked out itself', () => {
  // 10,000 + 1,500 = 11,500 is true, but it isn't one of our facts.
  expect(parseSummaryReply(reply('Rent and health came to ₹11,500.'), facts).error).toBe('numbers_mismatch');
});

test.each([
  ['not JSON', 'Here is your summary!'],
  ['no summary field', JSON.stringify({ text: 'hi' })],
  ['an empty summary', reply('   ')],
  ['a very long summary', reply('a'.repeat(1001))],
])('rejects %s', (_label, text) => {
  expect(parseSummaryReply(text, facts)).toEqual({ error: 'bad_reply' });
});
