// Unit tests for the dashboard / monthly report maths. Pure functions, no mocks.
const { addMonths, monthsEndingAt, buildMonths, percentChange, buildReport } = require('../src/reports/monthlyReport');

describe('month arithmetic', () => {
  test('adds and subtracts months across year boundaries', () => {
    expect(addMonths('2026-03', -2)).toBe('2026-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2025-12', 1)).toBe('2026-01');
    expect(addMonths('2026-10', -24)).toBe('2024-10');
  });

  test('lists the months ending at a month, oldest first', () => {
    expect(monthsEndingAt('2026-02', 4)).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
  });
});

describe('buildMonths', () => {
  const months = ['2026-08', '2026-09', '2026-10'];

  test('fills months with no rows with zeros', () => {
    const result = buildMonths([{ month: '2026-10', category: 'Food', total: 500, count: 2 }], months);
    expect(result).toEqual([
      { month: '2026-08', total: 0, count: 0, byCategory: {} },
      { month: '2026-09', total: 0, count: 0, byCategory: {} },
      { month: '2026-10', total: 500, count: 2, byCategory: { Food: 500 } },
    ]);
  });

  test('adds categories into the month total without float noise', () => {
    const result = buildMonths([
      { month: '2026-09', category: 'Food', total: 0.1, count: 1 },
      { month: '2026-09', category: 'Rent', total: 0.2, count: 1 },
    ], months);
    expect(result[1].total).toBe(0.3); // not 0.30000000000000004
    expect(result[1].count).toBe(2);
  });

  test('ignores rows outside the range', () => {
    const result = buildMonths([{ month: '2026-11', category: 'Food', total: 99, count: 1 }], months);
    expect(result.every((m) => m.total === 0)).toBe(true);
  });
});

describe('percentChange', () => {
  test('rounds to one decimal place', () => {
    expect(percentChange(300, 400)).toBe(33.3);
    expect(percentChange(400, 300)).toBe(-25);
  });

  test('is null when the starting value is 0', () => {
    expect(percentChange(0, 500)).toBeNull();
  });
});

describe('buildReport', () => {
  const series = buildMonths([
    { month: '2026-08', category: 'Food', total: 2000, count: 4 },
    { month: '2026-09', category: 'Food', total: 3000, count: 5 },
    { month: '2026-09', category: 'Rent', total: 10000, count: 1 },
    { month: '2026-10', category: 'Rent', total: 10000, count: 1 },
    { month: '2026-10', category: 'Food', total: 2500, count: 4 },
    { month: '2026-10', category: 'Shopping', total: 4000, count: 2 },
  ], ['2026-08', '2026-09', '2026-10']);
  const report = buildReport(series);

  test('compares the last month with the one before', () => {
    // Oct 16,500 vs Sep 13,000 -> +3,500 = +26.9%
    expect(report).toMatchObject({
      month: '2026-10', total: 16500, count: 7,
      previousMonth: '2026-09', previousTotal: 13000,
      changeAmount: 3500, changePct: 26.9,
    });
  });

  test('compares with the average of the earlier months', () => {
    // (2,000 + 13,000) / 2 = 7,500; 16,500 is +120%
    expect(report.averageTotal).toBe(7500);
    expect(report.vsAveragePct).toBe(120);
  });

  test('finds the top category and its share', () => {
    // Rent 10,000 of 16,500 = 60.6%
    expect(report.topCategory).toEqual({ category: 'Rent', total: 10000, sharePct: 60.6 });
  });

  test('finds the biggest increase (a new category counts)', () => {
    expect(report.biggestIncrease).toEqual({ category: 'Shopping', change: 4000 });
  });

  test('lists every category from either month, biggest first', () => {
    expect(report.categories).toEqual([
      { category: 'Rent', total: 10000, previousTotal: 10000, change: 0 },
      { category: 'Shopping', total: 4000, previousTotal: 0, change: 4000 },
      { category: 'Food', total: 2500, previousTotal: 3000, change: -500 },
    ]);
  });

  test('a month with no spending has no top category or increase', () => {
    const empty = buildReport(buildMonths([], ['2026-09', '2026-10']));
    expect(empty).toMatchObject({
      total: 0, changeAmount: 0, changePct: null, averageTotal: 0, vsAveragePct: null,
      topCategory: null, biggestIncrease: null, categories: [],
    });
  });
});
