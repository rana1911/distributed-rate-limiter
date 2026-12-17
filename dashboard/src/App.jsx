import { useEffect, useState } from "react";
import LatencyChart from "./components/LatencyChart.jsx";
import RequestChart from "./components/RequestChart.jsx";
import TrafficFlow from "./components/TrafficFlow.jsx";
import TryIt from "./components/TryIt.jsx";
import { difference, fetchMetrics, METRICS_URLS, percentileMs, summarize } from "./api.js";
import { formatCount, formatMs } from "./format.js";

const POLL_INTERVAL_MS = 3000;
const HISTORY_LENGTH = 40; // two minutes
const KEEP_SHOWING_MS = 15_000; // how long the last traffic stays on screen
const SHOW_RATE_FROM = 100; // below this many per second, plain counts read better

const RULES = {
  "token-bucket": "Token bucket",
  "sliding-window": "Sliding window",
};

// Turns the counts in a summary into counts per second.
function toRates(summary, seconds) {
  const rate = { ...summary };
  for (const field of ["total", "allowed", "limited", "unchecked"]) {
    rate[field] = summary[field] / seconds;
  }
  rate.servers = summary.servers.map((s) => ({ ...s, total: s.total / seconds }));
  return rate;
}

function App() {
  const [totals, setTotals] = useState(null); // since the servers started
  const [recent, setRecent] = useState(null); // last poll that had traffic
  const [history, setHistory] = useState([]);
  const [errors, setErrors] = useState([]);
  const [now, setNow] = useState(0);

  useEffect(() => {
    let active = true;
    let timer;
    let previous = null;
    const controller = new AbortController();

    async function refresh() {
      const results = await Promise.allSettled(
        METRICS_URLS.map((url) => fetchMetrics(url, controller.signal)),
      );
      if (!active) return;

      const time = performance.now();
      const byURL = new Map();
      const failures = [];
      results.forEach((result, i) => {
        if (result.status === "fulfilled") byURL.set(METRICS_URLS[i], result.value);
        else failures.push({ url: METRICS_URLS[i], reason: result.reason?.message });
      });

      setNow(time);
      setErrors(failures);
      setTotals(byURL.size > 0 ? summarize([...byURL.values()]) : null);

      if (previous) {
        const changes = [...byURL]
          .map(([url, metrics]) => difference(metrics, previous.byURL.get(url)))
          .filter(Boolean);
        const counts = summarize(changes);
        const rates = toRates(counts, (time - previous.time) / 1000);
        const perSecond = rates.total >= SHOW_RATE_FROM;
        if (counts.total > 0) setRecent({ ...(perSecond ? rates : counts), perSecond, time });
        setHistory((old) => [
          ...old.slice(1 - HISTORY_LENGTH),
          {
            time: new Date().toLocaleTimeString(),
            allowed: rates.allowed,
            limited: rates.limited,
            unchecked: rates.unchecked,
          },
        ]);
      }
      previous = { time, byURL };
      timer = window.setTimeout(refresh, POLL_INTERVAL_MS);
    }

    refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, []);

  const showRecent = recent !== null && now - recent.time < KEEP_SHOWING_MS;
  const moving = showRecent && recent.time === now;
  const shown = showRecent ? recent : totals;
  const redisDown = showRecent && recent.unchecked > 0;
  const peak = Math.max(0, ...history.map((h) => h.allowed + h.limited + h.unchecked));

  let headline = "Connecting to the servers";
  let detail = "";
  if (shown && redisDown) {
    headline = "Redis is down, so requests go through unchecked";
    detail = "The limiter chooses staying available over enforcing limits until Redis is back.";
  } else if (shown && showRecent) {
    headline = shown.perSecond
      ? `${formatCount(shown.allowed)} of ${formatCount(shown.total)} requests per second get through`
      : `${shown.allowed} of ${shown.total} requests got through`;
    detail = moving ? "Live, updated every 3 seconds." : "From the last few seconds of traffic.";
  } else if (shown && shown.total === 0) {
    headline = "Ready for traffic";
    detail = "Send some requests below and watch where they go.";
  } else if (shown) {
    headline = "No traffic right now";
    detail = `Showing all ${shown.total.toLocaleString()} requests since the servers started.`;
  } else if (errors.length > 0) {
    headline = "Can't reach the servers";
    detail = "Check that they are running and that DASHBOARD_ORIGIN matches this page's address.";
  }

  return (
    <>
      <header className={`hero ${redisDown ? "redis-down" : ""}`}>
        <div className="wrap">
          <div className="topbar">
            <span className="brand">RateForge</span>
            <span>Distributed rate limiter</span>
          </div>
          <h1>{headline}</h1>
          <p className="detail">{detail}</p>
          {errors.map((error) => (
            <p className="server-error" key={error.url}>
              No metrics from {error.url} ({error.reason ?? "unreachable"})
            </p>
          ))}
          {shown && <TrafficFlow summary={shown} perSecond={Boolean(shown.perSecond)} moving={moving} />}
        </div>
      </header>

      <main className="wrap">
        <TryIt />

        {shown && (
          <>
            <div className="charts">
              <section>
                <h2>
                  {shown.p50 === null
                    ? "Response time"
                    : `Half finish in ${formatMs(shown.p50)}, 99% in ${formatMs(shown.p99)}`}
                </h2>
                <p className="note">
                  Time inside the server, {showRecent ? "latest traffic" : "since the servers started"}.
                </p>
                <LatencyChart histogram={shown.latency} p50={shown.p50} p99={shown.p99} />
              </section>

              <section>
                <h2>
                  {peak > 0
                    ? `Peaked at ${formatCount(peak)} requests per second`
                    : "Requests per second"}
                </h2>
                <p className="note">Last two minutes.</p>
                {peak > 0 ? (
                  <RequestChart data={history} />
                ) : (
                  <p className="chart-empty">Traffic will appear here as it arrives.</p>
                )}
              </section>
            </div>

            <section className="endpoints">
              <h2>Since the servers started</h2>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Endpoint</th>
                      <th>Limiter</th>
                      <th className="number">Requests</th>
                      <th className="number">Allowed</th>
                      <th className="number">Limited</th>
                      <th className="number">Unchecked</th>
                      <th className="number">p99</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(totals ?? shown).routes.map((route) => (
                      <tr key={route.route}>
                        <td className="route">{route.route}</td>
                        <td>{RULES[route.algorithm] ?? route.algorithm}</td>
                        <td className="number">{route.total.toLocaleString()}</td>
                        <td className="number">{route.allowed.toLocaleString()}</td>
                        <td className="number">{route.limited.toLocaleString()}</td>
                        <td className="number">{route.unchecked.toLocaleString()}</td>
                        <td className="number">{formatMs(percentileMs(route.latency, 99))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </main>
    </>
  );
}

export default App;
