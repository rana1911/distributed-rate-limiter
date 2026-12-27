// Package middleware wires the limiter algorithms into standard-library
// net/http handlers. Direct equivalent of src/middleware/rateLimit.js --
// same "fail open on Redis errors" philosophy, same X-RateLimit-Remaining
// header convention, same per-strategy key namespacing.
package middleware

import (
	"context"
	"log"
	"net/http"
	"strconv"
	"time"

	"github.com/redis/go-redis/v9"

	"ratelimiter/internal/limiter"
)

// Strategy identifies which algorithm a route should be guarded by.
type Strategy string

const (
	TokenBucket   Strategy = "token-bucket"
	SlidingWindow Strategy = "sliding-window"
)

// KeyFunc decides how to identify the calling client -- equivalent to the
// `keyFn` option in the Node version. Defaults to remote IP if not set.
type KeyFunc func(r *http.Request) string

// Config mirrors the options object passed into rateLimit(...) in Node.
type Config struct {
	Strategy Strategy
	KeyFn    KeyFunc

	// Token bucket settings
	Capacity         float64
	RefillRatePerSec float64

	// Sliding window settings
	WindowMs int64
	Limit    float64

	// OnCheck, if set, is told how long each Redis check took and whether it
	// failed. Used for metrics.
	OnCheck func(took time.Duration, err error)
}

// checkTimeout bounds how long a request waits for the Redis check.
const checkTimeout = 50 * time.Millisecond

// maxPendingChecks caps checks still running after their request gave up, so
// a long Redis outage can't pile up goroutines without limit.
const maxPendingChecks = 1000

var pendingChecks = make(chan struct{}, maxPendingChecks)

// withDeadline waits at most checkTimeout for check, then gives up and returns
// context.DeadlineExceeded so the caller fails open. The check itself is not
// cancelled: cancelling a Redis command mid-reply makes go-redis close the
// connection, and under load the reconnects cause more timeouts, until the
// limiter fails open even though Redis is healthy.
func withDeadline[T any](check func(context.Context) (T, error)) (T, error) {
	var zero T
	select {
	case pendingChecks <- struct{}{}:
	default:
		return zero, context.DeadlineExceeded // too many checks stuck already
	}

	type result struct {
		v   T
		err error
	}
	done := make(chan result, 1)
	go func() {
		defer func() { <-pendingChecks }()
		v, err := check(context.Background())
		done <- result{v, err}
	}()

	timer := time.NewTimer(checkTimeout)
	defer timer.Stop()
	select {
	case r := <-done:
		return r.v, r.err
	case <-timer.C:
		return zero, context.DeadlineExceeded
	}
}

// RateLimit returns a net/http middleware -- a function that wraps a
// handler and runs the rate-limit check first, exactly the same shape as
// Express's "middleware(req, res, next)" pattern: in Go, "next" is simply
// the http.Handler passed to the returned function, and calling
// next.ServeHTTP(w, r) is the equivalent of calling next() in Express.
func RateLimit(rdb *redis.Client, cfg Config) func(http.Handler) http.Handler {
	keyFn := cfg.KeyFn
	if keyFn == nil {
		keyFn = func(r *http.Request) string { return r.RemoteAddr }
	}

	onCheck := cfg.OnCheck
	if onCheck == nil {
		onCheck = func(time.Duration, error) {}
	}

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			clientKey := "rl:" + string(cfg.Strategy) + ":" + keyFn(r)

			var allowed bool
			var remainingHeader string

			checkStarted := time.Now()
			switch cfg.Strategy {
			case TokenBucket:
				res, err := withDeadline(func(ctx context.Context) (limiter.Result, error) {
					return limiter.CheckTokenBucket(ctx, rdb, clientKey, limiter.TokenBucketOptions{
						Capacity:         cfg.Capacity,
						RefillRatePerSec: cfg.RefillRatePerSec,
					})
				})
				onCheck(time.Since(checkStarted), err)
				if err != nil {
					// Fail open: a Redis hiccup shouldn't take the whole
					// API down. Same tradeoff discussion as the Node
					// version -- log loudly, let the request through.
					log.Printf("[rateLimit] backend error, failing open: %v", err)
					next.ServeHTTP(w, r)
					return
				}
				allowed = res.Allowed
				remainingHeader = strconv.FormatInt(int64(res.Remaining), 10)

			case SlidingWindow:
				res, err := withDeadline(func(ctx context.Context) (limiter.SlidingResult, error) {
					return limiter.CheckSlidingWindow(ctx, rdb, clientKey, limiter.SlidingWindowOptions{
						WindowMs: cfg.WindowMs,
						Limit:    cfg.Limit,
					})
				})
				onCheck(time.Since(checkStarted), err)
				if err != nil {
					log.Printf("[rateLimit] backend error, failing open: %v", err)
					next.ServeHTTP(w, r)
					return
				}
				allowed = res.Allowed
				remaining := cfg.Limit - res.Estimated
				if remaining < 0 {
					remaining = 0
				}
				remainingHeader = strconv.FormatInt(int64(remaining), 10)
			}

			w.Header().Set("X-RateLimit-Remaining", remainingHeader)

			if !allowed {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusTooManyRequests)
				w.Write([]byte(`{"error":"Too Many Requests","strategy":"` + string(cfg.Strategy) + `"}`))
				return
			}

			next.ServeHTTP(w, r)
		})
	}
}
