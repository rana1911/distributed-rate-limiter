package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestHistogramPutsDurationsInTheRightBucket(t *testing.T) {
	h := newHistogram()
	h.observe(25 * time.Microsecond) // equal to a bound belongs to that bucket
	h.observe(26 * time.Microsecond)
	h.observe(time.Hour)

	counts := h.snapshot().Counts
	if counts[0] != 1 || counts[1] != 1 || counts[len(counts)-1] != 1 {
		t.Fatalf("unexpected bucket counts: %v", counts)
	}
}

func TestMetricsRecordLimiterChecksAndFailOpen(t *testing.T) {
	registry := newMetricsRegistry("test-instance")
	onCheck := registry.observeCheck("/api/bursty", "token-bucket")
	handler := registry.track("/api/bursty", "token-bucket", http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		onCheck(time.Millisecond, nil)
		onCheck(time.Millisecond, errors.New("redis down"))
		onCheck(time.Millisecond, context.Canceled) // client left, not an outage
	}))
	handler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/api/bursty", nil))

	route := registry.snapshot().Routes[0]
	if route.FailOpenRequests != 1 {
		t.Fatalf("fail-open requests = %d, want 1", route.FailOpenRequests)
	}
	if got := sum(route.LimiterHistogram.Counts); got != 1 {
		t.Fatalf("limiter checks recorded = %d, want 1 (successful checks only)", got)
	}
	if got := sum(route.LatencyHistogram.Counts); got != 1 {
		t.Fatalf("request latencies recorded = %d, want 1", got)
	}
}

func sum(counts []uint64) (total uint64) {
	for _, c := range counts {
		total += c
	}
	return total
}
