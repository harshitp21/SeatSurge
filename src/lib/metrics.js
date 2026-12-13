/**
 * Lightweight request and domain metrics collector.
 * Tracks request count, latency percentiles (p50/p95/p99), hold conflicts, and confirmed bookings.
 */
export class MetricsCollector {
  constructor(maxSamples = 1000) {
    this.maxSamples = maxSamples;
    this.startedAt = Date.now();
    this.requestsTotal = 0;
    this.requestsByStatus = {};
    this.latencies = [];
    this.holdConflictsTotal = 0;
    this.bookingsConfirmedTotal = 0;
  }

  observeRequest({ statusCode, durationMs }) {
    this.requestsTotal += 1;
    const bucket = String(statusCode);
    this.requestsByStatus[bucket] = (this.requestsByStatus[bucket] || 0) + 1;

    this.latencies.push(durationMs);
    if (this.latencies.length > this.maxSamples) {
      this.latencies.shift();
    }
  }

  incHoldConflict() {
    this.holdConflictsTotal += 1;
  }

  incBookingsConfirmed() {
    this.bookingsConfirmedTotal += 1;
  }

  #percentile(sorted, p) {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return Number(sorted[idx].toFixed(2));
  }

  snapshot() {
    const sorted = [...this.latencies].sort((a, b) => a - b);
    const sum = sorted.reduce((acc, v) => acc + v, 0);

    return {
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      requestsTotal: this.requestsTotal,
      requestsByStatus: { ...this.requestsByStatus },
      latencyMs: {
        samples: sorted.length,
        avg: sorted.length ? Number((sum / sorted.length).toFixed(2)) : 0,
        p50: this.#percentile(sorted, 50),
        p95: this.#percentile(sorted, 95),
        p99: this.#percentile(sorted, 99),
      },
      holdConflictsTotal: this.holdConflictsTotal,
      bookingsConfirmedTotal: this.bookingsConfirmedTotal,
    };
  }

  toPrometheusText() {
    const snap = this.snapshot();
    const lines = [
      '# HELP seatsurge_http_requests_total Total HTTP requests handled',
      '# TYPE seatsurge_http_requests_total counter',
      `seatsurge_http_requests_total ${snap.requestsTotal}`,
      '# HELP seatsurge_http_request_duration_ms HTTP request latency percentiles in ms',
      '# TYPE seatsurge_http_request_duration_ms summary',
      `seatsurge_http_request_duration_ms{quantile="0.5"} ${snap.latencyMs.p50}`,
      `seatsurge_http_request_duration_ms{quantile="0.95"} ${snap.latencyMs.p95}`,
      `seatsurge_http_request_duration_ms{quantile="0.99"} ${snap.latencyMs.p99}`,
      '# HELP seatsurge_hold_conflicts_total Total seat hold conflicts (409)',
      '# TYPE seatsurge_hold_conflicts_total counter',
      `seatsurge_hold_conflicts_total ${snap.holdConflictsTotal}`,
      '# HELP seatsurge_bookings_confirmed_total Total confirmed bookings',
      '# TYPE seatsurge_bookings_confirmed_total counter',
      `seatsurge_bookings_confirmed_total ${snap.bookingsConfirmedTotal}`,
    ];
    return `${lines.join('\n')}\n`;
  }
}
