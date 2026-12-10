// Unit tests for the bill reader's checks. No network: the Groq call itself is
// mocked in the route tests, and these test what we do with the model's reply.
const { checkImage, parseBillReply, MAX_IMAGE_BYTES } = require('../src/ai/billReader');
const { createLimiter } = require('../src/rateLimit');

const CATEGORIES = ['Food', 'Rent', 'Transport', 'Utilities', 'Shopping', 'Health', 'Entertainment', 'Other'];
const TODAY = '2026-12-10';
const parse = (reply) => parseBillReply(typeof reply === 'string' ? reply : JSON.stringify(reply), CATEGORIES, TODAY);

describe('checkImage', () => {
  test('accepts a JPEG, PNG or WebP data URL', () => {
    expect(checkImage('data:image/jpeg;base64,/9j/4AAQ')).toBeNull();
    expect(checkImage('data:image/png;base64,iVBORw0KGgo=')).toBeNull();
    expect(checkImage('data:image/webp;base64,UklGRg==')).toBeNull();
  });

  test.each([
    ['nothing', undefined],
    ['a web address', 'https://example.com/bill.jpg'],
    ['a GIF', 'data:image/gif;base64,R0lGOD'],
    ['a PDF', 'data:application/pdf;base64,JVBERi0='],
    ['broken base64', 'data:image/jpeg;base64,not base64!'],
  ])('rejects %s', (_label, image) => {
    expect(checkImage(image)).toMatch(/data URL/);
  });

  test('rejects a photo over 4 MB', () => {
    const big = `data:image/jpeg;base64,${'A'.repeat(Math.ceil((MAX_IMAGE_BYTES + 3) / 3) * 4)}`;
    expect(checkImage(big)).toMatch(/too large/);
  });
});

describe('parseBillReply', () => {
  test('turns a clean reply into a draft with no warnings', () => {
    expect(parse({ isBill: true, amount: 1234.5, date: '2026-12-05', merchant: 'Hotel Saravana', category: 'Food' }))
      .toEqual({
        draft: { amount: 1234.5, category: 'Food', date: '2026-12-05', note: 'Hotel Saravana (scanned bill)' },
        warnings: [],
      });
  });

  test('reads an amount written as text with ₹ and commas', () => {
    expect(parse({ amount: '₹1,234.50', date: '2026-12-05', category: 'Food' }).draft.amount).toBe(1234.5);
    expect(parse({ amount: 'Rs. 2,000', date: '2026-12-05', category: 'Food' }).draft.amount).toBe(2000);
  });

  test('rounds the amount to paise', () => {
    expect(parse({ amount: 99.999, date: '2026-12-05', category: 'Food' }).draft.amount).toBe(100);
  });

  test('leaves a missing or nonsense amount blank, with a warning', () => {
    for (const amount of [null, 0, -50, 'unclear']) {
      const result = parse({ amount, date: '2026-12-05', category: 'Food' });
      expect(result.draft.amount).toBeNull();
      expect(result.warnings).toContain("Couldn't find the total. Please enter the amount.");
    }
  });

  test("uses today's date when the date is missing, impossible or in the future", () => {
    for (const date of [null, '05/12/2026', '2026-02-30', '2027-01-01']) {
      const result = parse({ amount: 100, date, category: 'Food' });
      expect(result.draft.date).toBe(TODAY);
      expect(result.warnings).toHaveLength(1);
    }
  });

  test('an unknown category becomes Other, with a warning', () => {
    const result = parse({ amount: 100, date: '2026-12-05', category: 'Groceries' });
    expect(result.draft.category).toBe('Other');
    expect(result.warnings).toEqual(['Category set to Other. Change it if needed.']);
  });

  test('ignores "thinking" text and words around the JSON', () => {
    const reply = '<think>The total is at the bottom.</think> Here you go: {"amount": 300, "date": "2026-12-01", "category": "Transport"}';
    expect(parse(reply).draft).toMatchObject({ amount: 300, category: 'Transport' });
  });

  test('a missing merchant gives a plain note', () => {
    expect(parse({ amount: 100, date: '2026-12-05', category: 'Food' }).draft.note).toBe('Scanned bill');
  });

  test('says so when the photo is not a bill', () => {
    expect(parse({ isBill: false })).toEqual({ error: "That doesn't look like a bill or receipt." });
  });

  test.each([['plain text', 'Sorry, I cannot read this.'], ['broken JSON', '{"amount": '], ['a JSON list', '[1, 2]']])(
    'returns an error for %s',
    (_label, reply) => {
      expect(parse(reply).error).toMatch(/couldn't be read/);
    }
  );
});

describe('createLimiter', () => {
  test('allows `limit` calls per window, per key', () => {
    let time = 0;
    const limiter = createLimiter({ limit: 2, windowMs: 1000, now: () => time });
    expect(limiter.allow('a')).toBe(true);
    expect(limiter.allow('a')).toBe(true);
    expect(limiter.allow('a')).toBe(false); // third call inside the window
    expect(limiter.allow('b')).toBe(true); // other users are unaffected
    time = 1000; // the first two calls have left the window
    expect(limiter.allow('a')).toBe(true);
  });
});
