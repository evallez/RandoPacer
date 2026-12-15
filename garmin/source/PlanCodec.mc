import Toybox.Lang;
import Toybox.StringUtil;

// A decoded plan. Distances in metres, times in seconds, powers in model watts
// (divide by 1 + sensorCorr to get the rider's power meter units).
class Plan {
    var totalDist as Number = 0;
    var targetTotal as Number = 0;
    var sensorCorr as Float = 0.0;
    // Per section, cumulative from the start: end distance, moving time, climb.
    var segEnd as Array<Number> = [] as Array<Number>;
    var segTime as Array<Number> = [] as Array<Number>;
    var segGain as Array<Number> = [] as Array<Number>;
    // Per section: model power (W).
    var segPower as Array<Number> = [] as Array<Number>;
    // Altitude (m) at the start and at the end of each section. Empty for v1 codes: no profile.
    var startAlt as Number = 0;
    var segAlt as Array<Number> = [] as Array<Number>;
    // Stops: position (m), duration (s), type (0 food, 1 sleep, 2 other).
    var stopPos as Array<Number> = [] as Array<Number>;
    var stopDur as Array<Number> = [] as Array<Number>;
    var stopType as Array<Number> = [] as Array<Number>;
    // Time cutoffs (format v3): planned start (minutes since 1970 UTC), then per cutoff its position (m)
    // and its closing and opening times in minutes after the planned start (opening -1 = none).
    var startMin as Number = 0;
    var cutPos as Array<Number> = [] as Array<Number>;
    var cutClose as Array<Number> = [] as Array<Number>;
    var cutOpen as Array<Number> = [] as Array<Number>;

    function initialize() {
    }

    function hasCutoffs() as Boolean {
        return cutPos.size() > 0;
    }

    function segCount() as Number {
        return segEnd.size();
    }

    function totalGain() as Number {
        var n = segGain.size();
        return n > 0 ? segGain[n - 1] : 0;
    }

    function hasProfile() as Boolean {
        return segAlt.size() > 0;
    }

    function totalStops() as Number {
        var sum = 0;
        for (var i = 0; i < stopDur.size(); i++) {
            sum += stopDur[i];
        }
        return sum;
    }
}

// Reads unsigned LEB128 varints from the plan bytes. Sets `bad` instead of throwing.
class PlanReader {
    var bad as Boolean = false;
    private var _bytes as ByteArray;
    private var _i as Number;
    private var _end as Number;

    function initialize(bytes as ByteArray, start as Number) {
        _bytes = bytes;
        _i = start;
        _end = bytes.size() - 1; // the last byte is the checksum
    }

    function varint() as Number {
        var value = 0;
        var mul = 1;
        var more = true;
        while (more) {
            if (_i >= _end || mul > 2097152) {
                bad = true;
                return 0;
            }
            var b = _bytes[_i] as Number;
            _i += 1;
            value += (b & 0x7f) * mul;
            mul *= 128;
            more = (b & 0x80) != 0;
        }
        return value;
    }

    function byte() as Number {
        if (_i >= _end) {
            bad = true;
            return 0;
        }
        var b = _bytes[_i] as Number;
        _i += 1;
        return b;
    }

    function atEnd() as Boolean {
        return _i == _end;
    }
}

// Formats v1 to v3 — see docs/js/encode.js in the repository (the planner writes them).
// v2 adds the altitudes used to draw the profile, v3 the time cutoffs.
module PlanCodec {

    // Returns a Plan, or the String "empty" / "bad".
    function decode(code as String?) as Plan or String {
        if (code == null || code.length() == 0) {
            return "empty";
        }
        var bytes = toBytes(code);
        if (bytes == null) {
            return "bad";
        }
        var n = bytes.size();
        if (n < 9) {
            return "bad";
        }
        var sum = 0;
        for (var i = 0; i < n - 1; i++) {
            sum = (sum + (bytes[i] as Number)) % 256;
        }
        var version = bytes[2] as Number;
        if (sum != bytes[n - 1] || bytes[0] != 0x52 || bytes[1] != 0x50 || version < 1 || version > 3) {
            return "bad";
        }

        var r = new PlanReader(bytes, 3);
        var p = new Plan();
        p.totalDist = r.varint();
        p.targetTotal = r.varint();
        var nSeg = r.varint();
        var nStop = r.varint();
        p.sensorCorr = (r.varint() - 1000) / 1000.0;
        var withAlt = version >= 2;
        var alt = withAlt ? r.varint() - 1000 : 0;
        p.startAlt = alt;
        if (r.bad || nSeg < 1 || nSeg > 2000 || nStop > 500) {
            return "bad";
        }

        var segEnd = new Array<Number>[nSeg];
        var segTime = new Array<Number>[nSeg];
        var segGain = new Array<Number>[nSeg];
        var segPower = new Array<Number>[nSeg];
        var segAlt = new Array<Number>[withAlt ? nSeg : 0];
        var d = 0;
        var t = 0;
        var g = 0;
        for (var k = 0; k < nSeg; k++) {
            d += r.varint();
            t += r.varint();
            segPower[k] = r.varint();
            g += r.varint();
            segEnd[k] = d;
            segTime[k] = t;
            segGain[k] = g;
            if (withAlt) {
                // Zigzag: 0, 1, 2, 3, 4… → 0, -1, 1, -2, 2…
                var z = r.varint();
                alt += z % 2 == 0 ? z / 2 : -(z + 1) / 2;
                segAlt[k] = alt;
            }
        }

        var stopPos = new Array<Number>[nStop];
        var stopDur = new Array<Number>[nStop];
        var stopType = new Array<Number>[nStop];
        var pos = 0;
        for (var s = 0; s < nStop; s++) {
            pos += r.varint();
            stopPos[s] = pos;
            stopDur[s] = r.varint() * 60;
            stopType[s] = r.byte();
        }

        if (version >= 3) {
            p.startMin = r.varint();
            var nCut = r.varint();
            if (r.bad || nCut > 200) {
                return "bad";
            }
            var cutPos = new Array<Number>[nCut];
            var cutClose = new Array<Number>[nCut];
            var cutOpen = new Array<Number>[nCut];
            pos = 0;
            for (var c = 0; c < nCut; c++) {
                pos += r.varint();
                cutPos[c] = pos;
                cutClose[c] = r.varint();
                cutOpen[c] = r.varint() - 1;
            }
            p.cutPos = cutPos;
            p.cutClose = cutClose;
            p.cutOpen = cutOpen;
        }
        if (r.bad || !r.atEnd() || d <= 0) {
            return "bad";
        }

        p.segEnd = segEnd;
        p.segTime = segTime;
        p.segGain = segGain;
        p.segPower = segPower;
        p.segAlt = segAlt;
        p.stopPos = stopPos;
        p.stopDur = stopDur;
        p.stopType = stopType;
        return p;
    }

    // Base64 → bytes, ignoring spaces and line breaks picked up while pasting.
    function toBytes(code as String) as ByteArray? {
        var chars = code.toCharArray();
        var kept = [] as Array<Char>;
        for (var i = 0; i < chars.size(); i++) {
            var c = chars[i].toNumber();
            if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57)
                    || c == 43 || c == 47 || c == 61) {
                kept.add(chars[i]);
            }
        }
        if (kept.size() < 12) {
            return null;
        }
        try {
            var bytes = StringUtil.convertEncodedString(StringUtil.charArrayToString(kept), {
                :fromRepresentation => StringUtil.REPRESENTATION_STRING_BASE64,
                :toRepresentation => StringUtil.REPRESENTATION_BYTE_ARRAY
            });
            if (bytes instanceof ByteArray) {
                return bytes;
            }
        } catch (e) {
            return null;
        }
        return null;
    }
}
