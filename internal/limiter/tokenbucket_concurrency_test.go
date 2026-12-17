package limiter

import (
	"context"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
)

// Many goroutines hammer one key through two separate Redis clients, like two
// app instances would. Timestamps are taken before the script runs, so they
// can reach Redis out of order; that must not refill the bucket twice.
func TestTokenBucketSustainedConcurrencyStaysWithinLimit(t *testing.T) {
	ctx := context.Background()
	clients := []*redis.Client{testRedisClient(), testRedisClient()}
	for _, c := range clients {
		defer c.Close()
	}

	key := fmt.Sprintf("test:tb:concurrent:%d", time.Now().UnixNano())
	defer clients[0].Del(ctx, key)
	opts := TokenBucketOptions{Capacity: 20, RefillRatePerSec: 5}

	var allowed atomic.Int64
	var wg sync.WaitGroup
	start := time.Now()
	for i := 0; i < 100; i++ {
		wg.Add(1)
		go func(c *redis.Client) {
			defer wg.Done()
			for time.Since(start) < 3*time.Second {
				res, err := CheckTokenBucket(ctx, c, key, opts)
				if err != nil {
					t.Errorf("check failed: %v", err)
					return
				}
				if res.Allowed {
					allowed.Add(1)
				}
			}
		}(clients[i%2])
	}
	wg.Wait()

	limit := opts.Capacity + opts.RefillRatePerSec*time.Since(start).Seconds() + 1
	t.Logf("allowed %d, limit %.0f", allowed.Load(), limit)
	if float64(allowed.Load()) > limit {
		t.Fatalf("allowed %d requests, want at most %.0f", allowed.Load(), limit)
	}
}
