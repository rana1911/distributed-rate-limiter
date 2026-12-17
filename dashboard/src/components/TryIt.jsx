import { useState } from "react";
import { API_URL } from "../api.js";

const COUNT = 30;

const LIMITERS = [
  { endpoint: "bursty", name: "token bucket", rule: "20 at once, then 5 more per second" },
  { endpoint: "strict", name: "sliding window", rule: "10 every 10 seconds" },
];

// Sends real requests and shows what happened to each one.
function TryIt() {
  const [results, setResults] = useState(Array(COUNT).fill("waiting"));
  const [running, setRunning] = useState(null);
  const [message, setMessage] = useState("Each dot is one request from your browser.");

  async function send({ endpoint, name }) {
    setRunning(endpoint);
    setResults(Array(COUNT).fill("waiting"));
    setMessage(`Sending ${COUNT} requests to the ${name}.`);

    const outcomes = await Promise.all(
      Array.from({ length: COUNT }, async (_, i) => {
        let outcome = "failed";
        try {
          const response = await fetch(`${API_URL}/api/${endpoint}`, { cache: "no-store" });
          if (response.ok) outcome = "allowed";
          else if (response.status === 429) outcome = "limited";
        } catch {
          // Network error: stays "failed".
        }
        setResults((current) => current.map((old, n) => (n === i ? outcome : old)));
        return outcome;
      }),
    );

    const count = (kind) => outcomes.filter((o) => o === kind).length;
    const failed = count("failed");
    setMessage(
      failed === COUNT
        ? "No request reached the servers. Check that they are running."
        : `${count("allowed")} got through and ${count("limited")} were limited` +
            (failed ? `. ${failed} failed to connect.` : "."),
    );
    setRunning(null);
  }

  return (
    <section className="try">
      <div className="try-controls">
        <h2>Try to get past it</h2>
        {LIMITERS.map((limiter) => (
          <div className="try-option" key={limiter.endpoint}>
            <button type="button" onClick={() => send(limiter)} disabled={running !== null}>
              Send {COUNT} to the {limiter.name}
            </button>
            <span>Allows {limiter.rule}</span>
          </div>
        ))}
      </div>
      <div className="try-result">
        <div className="dots" aria-hidden="true">
          {results.map((result, i) => <i className={result} key={i} />)}
        </div>
        <p role="status">{message}</p>
      </div>
    </section>
  );
}

export default TryIt;
