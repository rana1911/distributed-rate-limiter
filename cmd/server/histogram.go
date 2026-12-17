package main

import (
	"sync/atomic"
	"time"
)

// bucketBoundsUs are the upper bounds, in microseconds, of the latency
// buckets. One extra bucket catches everything slower than the last bound.
//
// Storing every latency would grow forever, so we only count how many requests
// fell in each range. Counts from several instances can be added together,
// which is not true of percentiles: the average of two p99s is not the p99.
var bucketBoundsUs = []int64{
	25, 50, 75, 100, 150, 200, 300, 500, 750,
	1_000, 1_500, 2_000, 3_000, 5_000, 7_500,
	10_000, 15_000, 20_000, 30_000, 50_000, 75_000,
	100_000, 150_000, 250_000, 500_000, 1_000_000,
}

type histogram struct {
	counts []atomic.Uint64
}

type histogramSnapshot struct {
	BoundsUs []int64  `json:"bounds_us"`
	Counts   []uint64 `json:"counts"`
}

func newHistogram() *histogram {
	return &histogram{counts: make([]atomic.Uint64, len(bucketBoundsUs)+1)}
}

func (h *histogram) observe(d time.Duration) {
	i := 0
	for i < len(bucketBoundsUs) && d > time.Duration(bucketBoundsUs[i])*time.Microsecond {
		i++
	}
	h.counts[i].Add(1)
}

func (h *histogram) snapshot() histogramSnapshot {
	counts := make([]uint64, len(h.counts))
	for i := range h.counts {
		counts[i] = h.counts[i].Load()
	}
	return histogramSnapshot{BoundsUs: bucketBoundsUs, Counts: counts}
}
