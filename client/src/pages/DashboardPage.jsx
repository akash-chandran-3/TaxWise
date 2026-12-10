// Monthly dashboard: summary cards, a month-by-month chart and a written report.
// Every number comes from the server (GET /api/expenses/dashboard); this page
// only formats it. The report sentences are plain templates, no AI involved.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { currentMonth, formatINR, formatMonth } from '../format.js';
import { CATEGORY_COLORS } from '../categoryColors.js';
import MonthlyTrendChart from '../components/MonthlyTrendChart.jsx';

const RANGES = [3, 6, 12];

// 500 -> '+₹500', -500 -> '−₹500'
function signed(amount) {
  if (amount === 0) return formatINR(0);
  return `${amount > 0 ? '+' : '−'}${formatINR(Math.abs(amount))}`;
}

// 12.5 -> '+12.5%', -3 -> '−3%'
function signedPct(pct) {
  if (pct === 0) return '0%';
  return `${pct > 0 ? '+' : '−'}${Math.abs(pct)}%`;
}

// The written report: one sentence per fact, skipping facts that don't apply.
function reportSentences(r) {
  const month = formatMonth(r.month);
  const previous = formatMonth(r.previousMonth);
  if (r.total === 0) return [`No expenses were logged in ${month}.`];

  const items = r.count === 1 ? '1 expense' : `${r.count} expenses`;
  const sentences = [`You spent ${formatINR(r.total)} across ${items} in ${month}.`];

  if (r.changePct === null) {
    sentences.push(`Nothing was logged in ${previous}, so there's no change to compare.`);
  } else if (r.changeAmount === 0) {
    sentences.push(`That's exactly the same as ${previous}.`);
  } else {
    const direction = r.changeAmount > 0 ? 'more' : 'less';
    sentences.push(
      `That's ${formatINR(Math.abs(r.changeAmount))} (${Math.abs(r.changePct)}%) ${direction} than ${previous}.`
    );
  }

  if (r.vsAveragePct !== null && r.vsAveragePct !== 0) {
    const direction = r.vsAveragePct > 0 ? 'above' : 'below';
    sentences.push(
      `It's ${Math.abs(r.vsAveragePct)}% ${direction} your average of ${formatINR(r.averageTotal)} over the earlier months shown.`
    );
  }
  if (r.topCategory) {
    const t = r.topCategory;
    sentences.push(`${t.category} was your biggest category: ${formatINR(t.total)}, ${t.sharePct}% of the month.`);
  }
  if (r.biggestIncrease) {
    const b = r.biggestIncrease;
    sentences.push(`${b.category} grew the most, up ${formatINR(b.change)} on ${previous}.`);
  }
  return sentences;
}

function Stat({ label, value, detail }) {
  return (
    <div className="card stat">
      <span className="muted">{label}</span>
      <strong>{value}</strong>
      {detail && <small className="muted">{detail}</small>}
    </div>
  );
}

export default function DashboardPage() {
  const [month, setMonth] = useState(currentMonth());
  const [range, setRange] = useState(6);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [ai, setAi] = useState({ loading: false, summary: '', error: '' }); // AI-written summary

  useEffect(() => {
    let cancelled = false; // ignore late responses if the filters change again
    setError('');
    setAi({ loading: false, summary: '', error: '' }); // a summary belongs to one month and range
    api(`/expenses/dashboard?month=${month}&months=${range}`)
      .then((result) => !cancelled && setData(result))
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [month, range]);

  // Only the month and range are sent: the server works the numbers out again
  // itself, so the browser can't feed the AI made-up figures.
  async function writeSummary() {
    setAi({ loading: true, summary: '', error: '' });
    try {
      const { summary } = await api('/expenses/dashboard/summary', { method: 'POST', body: { month, months: range } });
      setAi({ loading: false, summary, error: '' });
    } catch (err) {
      setAi({ loading: false, summary: '', error: err.message });
    }
  }

  const r = data?.report;

  return (
    <>
      <div className="page-header">
        <h1>Dashboard</h1>
        <div className="filters">
          <label className="inline">
            Month
            <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          </label>
          <label className="inline">
            Show
            <select value={range} onChange={(e) => setRange(Number(e.target.value))}>
              {RANGES.map((n) => (
                <option key={n} value={n}>Last {n} months</option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {error && <p className="error">{error}</p>}

      {r && (
        <>
          <div className="stat-grid">
            <Stat label={`Spent in ${formatMonth(r.month)}`} value={formatINR(r.total)}
              detail={r.count === 1 ? '1 expense' : `${r.count} expenses`} />
            <Stat label={`vs ${formatMonth(r.previousMonth)}`} value={signed(r.changeAmount)}
              detail={r.changePct === null ? 'nothing logged then' : signedPct(r.changePct)} />
            <Stat label={`Average of earlier ${range - 1} months`} value={formatINR(r.averageTotal)}
              detail={r.vsAveragePct === null ? '' : `this month ${signedPct(r.vsAveragePct)}`} />
            <Stat label="Top category" value={r.topCategory ? r.topCategory.category : '—'}
              detail={r.topCategory ? `${formatINR(r.topCategory.total)} · ${r.topCategory.sharePct}%` : ''} />
          </div>

          <section className="card">
            <h2>Spending per month</h2>
            <MonthlyTrendChart months={data.months} selectedMonth={r.month} />
          </section>

          <div className="report-grid">
            <section className="card">
              <h2>Report for {formatMonth(r.month)}</h2>
              <ul className="report-list">
                {reportSentences(r).map((sentence) => (
                  <li key={sentence}>{sentence}</li>
                ))}
              </ul>

              {r.total > 0 && (
                <div className="ai-summary">
                  {ai.summary ? (
                    <>
                      <p>{ai.summary}</p>
                      <small className="muted">
                        Written by AI (Groq) from the numbers above, and checked to use only those numbers.
                      </small>
                    </>
                  ) : (
                    <button type="button" className="secondary" onClick={writeSummary} disabled={ai.loading}>
                      {ai.loading ? 'Writing…' : 'Write it as a short summary (AI)'}
                    </button>
                  )}
                  {ai.error && <p className="error">{ai.error}</p>}
                </div>
              )}

              <Link to="/expenses">Add or edit expenses →</Link>
            </section>

            <section className="card">
              <h2>By category <span className="muted">vs {formatMonth(r.previousMonth)}</span></h2>
              {r.categories.length === 0 ? (
                <p className="muted">Nothing to compare yet.</p>
              ) : (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Category</th>
                        <th>This month</th>
                        <th>Last month</th>
                        <th>Change</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.categories.map((c) => (
                        <tr key={c.category}>
                          <td>
                            <span className="swatch" style={{ background: CATEGORY_COLORS[c.category] }} />
                            {c.category}
                          </td>
                          <td>{formatINR(c.total)}</td>
                          <td>{formatINR(c.previousTotal)}</td>
                          <td className={c.change > 0 ? 'up' : c.change < 0 ? 'down' : ''}>{signed(c.change)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </>
  );
}
