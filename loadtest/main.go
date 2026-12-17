// Concurrent load-test client: fires requests at a target URL from N
// goroutines and reports throughput, latency percentiles and the split of
// allowed (2xx) vs throttled (429) responses.
//
//	-keys 1     every request uses one API key: tests limit enforcement
//	-keys 1000  requests are spread over many API keys: tests many clients
package main

import (
	"flag"
	"fmt"
	"io"
	"net/http"
	"sort"
	"sync"
	"time"
)

type workerResult struct {
	latencies                 []time.Duration
	allowed, throttled, other int
	transportErrors           int
}

func main() {
	url := flag.String("url", "http://localhost:3000/api/strict", "target URL")
	connections := flag.Int("connections", 50, "concurrent virtual clients")
	duration := flag.Duration("duration", 15*time.Second, "test duration, e.g. 15s")
	keys := flag.Int("keys", 1, "number of distinct X-API-Key values to spread requests over")
	flag.Parse()
	if *connections < 1 || *keys < 1 {
		fmt.Println("-connections and -keys must be at least 1")
		return
	}

	fmt.Printf("Load testing %s with %d connections, %d key(s) for %s...\n", *url, *connections, *keys, *duration)

	// Keep one reusable connection per worker. The default transport keeps
	// only 2 idle connections per host, so it would mostly measure TCP setup.
	client := &http.Client{
		Timeout: 5 * time.Second,
		Transport: &http.Transport{
			MaxIdleConns:        *connections,
			MaxIdleConnsPerHost: *connections,
		},
	}

	runID := time.Now().UnixNano()
	results := make([]workerResult, *connections)
	start := time.Now()
	deadline := start.Add(*duration)

	var wg sync.WaitGroup
	for i := 0; i < *connections; i++ {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			res := &results[worker] // each worker owns its slot, no locking
			for n := worker; time.Now().Before(deadline); n += *connections {
				req, err := http.NewRequest("GET", *url, nil)
				if err != nil {
					res.transportErrors++
					return
				}
				req.Header.Set("X-API-Key", fmt.Sprintf("load-%d-%d", runID, n%*keys))

				sent := time.Now()
				resp, err := client.Do(req)
				if err != nil {
					res.transportErrors++
					continue
				}
				io.Copy(io.Discard, resp.Body) // drain so the connection is reused
				resp.Body.Close()
				res.latencies = append(res.latencies, time.Since(sent))

				switch {
				case resp.StatusCode >= 200 && resp.StatusCode < 300:
					res.allowed++
				case resp.StatusCode == http.StatusTooManyRequests:
					res.throttled++
				default:
					res.other++
				}
			}
		}(i)
	}
	wg.Wait()
	elapsed := time.Since(start)

	var all workerResult
	for _, r := range results {
		all.latencies = append(all.latencies, r.latencies...)
		all.allowed += r.allowed
		all.throttled += r.throttled
		all.other += r.other
		all.transportErrors += r.transportErrors
	}
	sort.Slice(all.latencies, func(i, j int) bool { return all.latencies[i] < all.latencies[j] })

	fmt.Println("\n--- Results ---")
	fmt.Printf("Total requests: %d in %.2fs\n", len(all.latencies), elapsed.Seconds())
	fmt.Printf("Requests/sec (avg): %.1f\n", float64(len(all.latencies))/elapsed.Seconds())
	fmt.Printf("Latency p50: %v  p95: %v  p99: %v\n",
		percentile(all.latencies, 50), percentile(all.latencies, 95), percentile(all.latencies, 99))
	fmt.Printf("allowed (2xx): %d  |  throttled (429): %d  |  other status: %d  |  errors: %d\n",
		all.allowed, all.throttled, all.other, all.transportErrors)
}

func percentile(sorted []time.Duration, p int) time.Duration {
	if len(sorted) == 0 {
		return 0
	}
	idx := (p * len(sorted)) / 100
	if idx >= len(sorted) {
		idx = len(sorted) - 1
	}
	return sorted[idx]
}
