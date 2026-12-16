import Toybox.Lang;

// Pacing arithmetic on a decoded plan. Positions in metres, times in seconds.
module Pacer {

    // A stop counts as reached this far before its planned position (the rider may stop a bit early).
    const STOP_TOLERANCE = 300;

    // Length of course shown by the profile on the device (m).
    const PROFILE_SPAN = 50000;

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

    // (Callers here use cumulativeAt directly: one call level less on the device's small stack.)
    function movingAt(p as Plan, x as Float) as Float {
        return cumulativeAt(p, p.segTime, x);
    }

    function gainAt(p as Plan, x as Float) as Float {
        return cumulativeAt(p, p.segGain, x);
    }

    // Altitude (m) at position x, linear within a section. Only for plans with a profile.
    function altAt(p as Plan, x as Float) as Float {
        return altInSection(p, segIndex(p, x), x);
    }

    // Altitude at x, knowing x lies in section k (lets the profile walk the sections in order).
    function altInSection(p as Plan, k as Number, x as Float) as Float {
        var d0 = segStart(p, k);
        var a0 = k > 0 ? p.segAlt[k - 1] : p.startAlt;
        var len = p.segEnd[k] - d0;
        var f = len > 0 ? (x - d0) / len : 1.0;
        if (f < 0) {
            f = 0.0;
        }
        if (f > 1) {
            f = 1.0;
        }
        return a0 + f * (p.segAlt[k] - a0);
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
        return cumulativeAt(p, p.segTime, x) + stopsReached(p, x);
    }

    // Seconds ahead of the plan (negative = behind).
    function ahead(p as Plan, x as Float, elapsed as Number) as Float {
        return plannedAt(p, x) - elapsed;
    }

    // Planned elapsed time when arriving at x, before any stop located there.
    function arrivalAt(p as Plan, x as Float) as Float {
        var sum = 0;
        for (var i = 0; i < p.stopPos.size(); i++) {
            if (p.stopPos[i] < x - 1) {
                sum += p.stopDur[i];
            }
        }
        return cumulativeAt(p, p.segTime, x) + sum;
    }

    // Planned elapsed time when leaving stop i (stops at the same place are taken in order).
    function leaveAt(p as Plan, i as Number) as Float {
        var sum = 0;
        for (var j = 0; j <= i; j++) {
            sum += p.stopDur[j];
        }
        return cumulativeAt(p, p.segTime, p.stopPos[i].toFloat()) + sum;
    }

    // Cutoffs are times of day: they follow the planned start (epoch seconds). When the ride starts
    // far from it (a plan made for another day), they follow the actual start instead.
    const CUTOFF_START_WINDOW = 12 * 3600;

    function cutoffBase(p as Plan, start as Number) as Number {
        var planned = p.startMin * 60;
        var d = start - planned;
        return d.abs() <= CUTOFF_START_WINDOW ? planned : start;
    }

    // Index of the next cutoff not reached yet, or -1. A cutoff counts as reached like a stop.
    function nextCutoff(p as Plan, x as Float) as Number {
        for (var i = 0; i < p.cutPos.size(); i++) {
            if (p.cutPos[i] - STOP_TOLERANCE >= x) {
                return i;
            }
        }
        return -1;
    }

    // Epoch seconds are too large for Float (about 2 min of precision): times of day stay Numbers,
    // and only offsets from the start go through Float.

    // Seconds left at cutoff i when arriving as estimated, keeping the current gap a to the plan
    // (negative = after closing).
    function cutoffMargin(p as Plan, i as Number, start as Number, a as Float) as Float {
        var close = cutoffBase(p, start) - start + p.cutClose[i] * 60;
        return close - (arrivalAt(p, p.cutPos[i].toFloat()) - a);
    }

    // Seconds between the estimated arrival at cutoff i and its opening (positive = arriving
    // before it opens), or 0 without an opening time.
    function cutoffEarly(p as Plan, i as Number, start as Number, a as Float) as Float {
        if (p.cutOpen[i] < 0) {
            return 0.0;
        }
        var open = cutoffBase(p, start) - start + p.cutOpen[i] * 60;
        return open - (arrivalAt(p, p.cutPos[i].toFloat()) - a);
    }

    // Opening time of cutoff i (epoch seconds), or -1 without one.
    function cutoffOpens(p as Plan, i as Number, start as Number) as Number {
        return p.cutOpen[i] >= 0 ? cutoffBase(p, start) + p.cutOpen[i] * 60 : -1;
    }

    // Latest time (epoch seconds) to leave stop s and still reach cutoff i before it closes,
    // riding the rest of the way as planned.
    function lastLeave(p as Plan, s as Number, i as Number, start as Number) as Number {
        var ride = arrivalAt(p, p.cutPos[i].toFloat()) - leaveAt(p, s);
        return cutoffBase(p, start) + p.cutClose[i] * 60 - ride.toNumber();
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

    // Upper bounds of the Coggan power zones 1-6, as fractions of FTP.
    function powerBounds() as Array<Float> {
        return [0.55, 0.75, 0.90, 1.05, 1.20, 1.50] as Array<Float>;
    }

    // Upper bound (fraction of FTP) of power zone z, or null for zone 7.
    function powerZoneTop(z as Number) as Float? {
        var bounds = powerBounds();
        return z >= 1 && z <= bounds.size() ? bounds[z - 1] : null;
    }

    // Coggan power zone (1-7) for a fraction of FTP.
    function powerZone(pct as Float) as Number {
        var bounds = powerBounds();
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
