import Toybox.Lang;

// Pacing arithmetic on a decoded plan. Positions in metres, times in seconds.
module Pacer {

    // A stop counts as reached this far before its planned position (the rider may stop a bit early).
    const STOP_TOLERANCE = 300;

    // Index of the section containing position x.
    function segIndex(p as Plan, x as Float) as Number {
        var lo = 0;
        var hi = p.segEnd.size() - 1;
        while (lo < hi) {
            var mid = (lo + hi) / 2;
            if (p.segEnd[mid] < x) {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        return lo;
    }

    function segStart(p as Plan, k as Number) as Number {
        return k > 0 ? p.segEnd[k - 1] : 0;
    }

    // Interpolates a cumulative per-section series (moving time or climb) at position x.
    function cumulativeAt(p as Plan, series as Array<Number>, x as Float) as Float {
        var last = series.size() - 1;
        if (x <= 0) {
            return 0.0;
        }
        if (x >= p.segEnd[last]) {
            return series[last].toFloat();
        }
        var k = segIndex(p, x);
        var d0 = segStart(p, k);
        var v0 = k > 0 ? series[k - 1] : 0;
        var len = p.segEnd[k] - d0;
        var f = len > 0 ? (x - d0) / len : 1.0;
        return v0 + f * (series[k] - v0);
    }

    function movingAt(p as Plan, x as Float) as Float {
        return cumulativeAt(p, p.segTime, x);
    }

    function gainAt(p as Plan, x as Float) as Float {
        return cumulativeAt(p, p.segGain, x);
    }

    // Duration of the stops already reached at position x.
    function stopsReached(p as Plan, x as Float) as Number {
        var sum = 0;
        for (var i = 0; i < p.stopPos.size(); i++) {
            if (p.stopPos[i] - STOP_TOLERANCE < x) {
                sum += p.stopDur[i];
            }
        }
        return sum;
    }

    // Planned elapsed time (stops included) at position x.
    function plannedAt(p as Plan, x as Float) as Float {
        return movingAt(p, x) + stopsReached(p, x);
    }

    // Seconds ahead of the plan (negative = behind).
    function ahead(p as Plan, x as Float, elapsed as Number) as Float {
        return plannedAt(p, x) - elapsed;
    }

    // Average speed (m/s) needed on the rest of the course to finish on target, or null if no time is left.
    function requiredSpeed(p as Plan, x as Float, elapsed as Number) as Float? {
        var stopsLeft = p.totalStops() - stopsReached(p, x);
        var timeLeft = p.targetTotal - elapsed - stopsLeft;
        var distLeft = p.totalDist - x;
        if (timeLeft <= 0) {
            return null;
        }
        return distLeft / timeLeft.toFloat();
    }

    // Index of the next stop not reached yet, or -1.
    function nextStop(p as Plan, x as Float) as Number {
        for (var i = 0; i < p.stopPos.size(); i++) {
            if (p.stopPos[i] - STOP_TOLERANCE >= x) {
                return i;
            }
        }
        return -1;
    }

    // Index of the stop the rider is at (within the tolerance), or -1.
    function stopHere(p as Plan, x as Float) as Number {
        for (var i = 0; i < p.stopPos.size(); i++) {
            var d = x - p.stopPos[i];
            if (d > -STOP_TOLERANCE && d < STOP_TOLERANCE) {
                return i;
            }
        }
        return -1;
    }

    // Planned speed (m/s) of the section at x.
    function targetSpeed(p as Plan, x as Float) as Float {
        var k = segIndex(p, x);
        var dt = p.segTime[k] - (k > 0 ? p.segTime[k - 1] : 0);
        var len = p.segEnd[k] - segStart(p, k);
        return dt > 0 ? len / dt.toFloat() : 0.0;
    }

    // Planned power at x, in the rider's power meter units.
    function targetPower(p as Plan, x as Float) as Float {
        return p.segPower[segIndex(p, x)] / (1.0 + p.sensorCorr);
    }

    // Coggan power zone (1-7) for a fraction of FTP.
    function powerZone(pct as Float) as Number {
        var bounds = [0.55, 0.75, 0.90, 1.05, 1.20, 1.50];
        for (var i = 0; i < bounds.size(); i++) {
            if (pct < bounds[i]) {
                return i + 1;
            }
        }
        return 7;
    }

    // Heart rate zone (1-5) matching a fraction of FTP (approximate, standard correspondence).
    function hrZone(pct as Float) as Number {
        var bounds = [0.55, 0.75, 0.90, 1.05];
        for (var i = 0; i < bounds.size(); i++) {
            if (pct < bounds[i]) {
                return i + 1;
            }
        }
        return 5;
    }
}
