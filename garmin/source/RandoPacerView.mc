import Toybox.Activity;
import Toybox.Application;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Time;
import Toybox.UserProfile;
import Toybox.WatchUi;

// One line of the screen: a label above a value. The value is made of pieces: big ones for the
// numbers, small ones for units and words, each in its own colour (the live part green or red).
class Row {
    var label as String = "";
    var texts as Array<String> = [] as Array<String>;
    var bigs as Array<Boolean> = [] as Array<Boolean>;
    var colors as Array<Number> = [] as Array<Number>;
    // Plain rows show their value in the label's font, all pieces the same size.
    var plain as Boolean = false;

    function initialize(l as String) {
        label = l;
        texts = [] as Array<String>;
        bigs = [] as Array<Boolean>;
        colors = [] as Array<Number>;
    }

    function add(text as String, big as Boolean, color as Number) as Row {
        texts.add(text);
        bigs.add(big);
        colors.add(color);
        return self;
    }

    function asPlain() as Row {
        plain = true;
        return self;
    }
}

// Full-page data field: ahead/behind the plan, target and live speed and effort, finish time,
// next stop, what is left and the profile of the coming kilometres, all on one screen.
class RandoPacerView extends WatchUi.DataField {

    private var _plan as Plan?;
    private var _planError as String = "empty";
    private var _guidance as Number = 0; // 0 power, 1 heart rate
    private var _ftp as Number = 0;
    private var _hrZones as Array<Number>?;

    private var _startTime as Time.Moment?;
    private var _pos as Float = 0.0;
    private var _elapsed as Number = 0;

    // Worked out in compute(), once per second; the drawing only formats them (see updatePlanState).
    private var _ahead as Float = 0.0;        // seconds ahead of the plan (negative = behind)
    private var _targetSpeed as Float = 0.0;  // m/s
    private var _targetPower as Float = 0.0;  // W, in the rider's power meter units
    private var _gainLeft as Float = 0.0;     // m of climbing left
    private var _altHere as Float = 0.0;      // m, plans with a profile only
    private var _here as Number = -1;         // stop the rider is at, or -1
    private var _next as Number = -1;         // next stop, or -1
    private var _cut as Number = -1;          // next cutoff, or -1
    private var _cutMargin as Float = 0.0;    // seconds left at it when arriving as estimated
    private var _cutEarly as Float = 0.0;     // seconds before it opens (> 0: arriving too early)
    private var _cutOpens as Number = -1;     // its opening time (epoch s), or -1
    private var _lastLeave as Number = 0;     // latest time to leave the current stop for it (epoch s)
    private var _speed as Float?;
    private var _hr as Number?;
    // Last 3 power readings: the live power is shown as a 3 s average, like Garmin's "3s Power".
    private var _pw as Array<Number?> = [null, null, null] as Array<Number?>;
    private var _pwI as Number = 0;

    private var _s as Dictionary<Symbol, String> = {} as Dictionary<Symbol, String>;

    function initialize() {
        DataField.initialize();
        var ids = {
            :NoPlan => Rez.Strings.NoPlan,
            :BadPlan => Rez.Strings.BadPlan,
            :Ready => Rez.Strings.Ready,
            :Ahead => Rez.Strings.Ahead,
            :Behind => Rez.Strings.Behind,
            :OnTime => Rez.Strings.OnTime,
            :Target => Rez.Strings.Target,
            :Effort => Rez.Strings.Effort,
            :EffortNow => Rez.Strings.EffortNow,
            :Finish => Rez.Strings.Finish,
            :NextStop => Rez.Strings.NextStop,
            :Remaining => Rez.Strings.Remaining,
            :Food => Rez.Strings.Food,
            :Sleep => Rez.Strings.Sleep,
            :Other => Rez.Strings.Other,
            :StopNow => Rez.Strings.StopNow,
            :LeaveNow => Rez.Strings.LeaveNow,
            :In => Rez.Strings.In,
            :Finished => Rez.Strings.Finished,
            :NoFtp => Rez.Strings.NoFtp,
            :NoStop => Rez.Strings.NoStop,
            :NoMoreStop => Rez.Strings.NoMoreStop,
            :CutIn => Rez.Strings.CutIn,
            :Opens => Rez.Strings.Opens,
            :LeavePlanLimit => Rez.Strings.LeavePlanLimit,
            :Stops => Rez.Strings.Stops,
            :GuidancePower => Rez.Strings.GuidancePower,
            :GuidanceHr => Rez.Strings.GuidanceHr
        };
        var keys = ids.keys();
        for (var i = 0; i < keys.size(); i++) {
            _s[keys[i]] = WatchUi.loadResource(ids[keys[i]] as ResourceId) as String;
        }
        reloadSettings();
    }

    private function t(key as Symbol) as String {
        var v = _s[key];
        return v != null ? v : "";
    }

    // Called at start and whenever the settings change (Garmin Connect app).
    function reloadSettings() as Void {
        var code = Application.Properties.getValue("planCode");
        var res = PlanCodec.decode(code instanceof String ? code : null);
        if (res instanceof Plan) {
            _plan = res;
            _planError = "";
        } else {
            _plan = null;
            _planError = res as String;
        }
        var g = Application.Properties.getValue("guidance");
        _guidance = g instanceof Number ? g : 0;
        var f = Application.Properties.getValue("ftp");
        _ftp = f instanceof Number ? f : 0;
        _hrZones = null;
        try {
            _hrZones = UserProfile.getHeartRateZones(UserProfile.HR_ZONE_SPORT_BIKING);
        } catch (e) {
            _hrZones = null;
        }
        // The stop and cutoff indexes must match the new plan before the next drawing.
        _here = -1;
        _next = -1;
        _cut = -1;
        var p = _plan;
        if (p != null) {
            updatePlanState(p);
        }
    }

    // Once per second.
    function compute(info as Activity.Info) as Void {
        _startTime = info.startTime;
        _speed = info.currentSpeed;
        _hr = info.currentHeartRate;
        _pw[_pwI] = info.currentPower;
        _pwI = (_pwI + 1) % _pw.size();

        var pos = 0.0;
        var dist = info.elapsedDistance;
        if (dist != null) {
            pos = dist.toFloat();
        }
        var p = _plan;
        if (p != null) {
            // Following the course on the Edge: position = course length − distance to destination,
            // which stays right after a detour.
            var dtd = info.distanceToDestination;
            if (dtd != null && dtd > 0 && dtd <= p.totalDist + 2000) {
                pos = p.totalDist - dtd.toFloat();
            }
            if (pos < 0) {
                pos = 0.0;
            }
            if (pos > p.totalDist) {
                pos = p.totalDist.toFloat();
            }
        }
        _pos = pos;

        var start = _startTime;
        if (start != null) {
            _elapsed = Time.now().subtract(start).value();
        } else {
            _elapsed = 0;
        }
        if (p != null) {
            updatePlanState(p);
        }
    }

    // Everything the screen shows from the plan, worked out here rather than while drawing: the plan
    // arithmetic nests several calls deep, and on top of the drawing code it overflowed the small stack
    // a data field has on the device (Stack Overflow Error on an Edge Explore 2, at a cutoff margin).
    // Keep the drawing code free of Pacer calls that walk the sections.
    private function updatePlanState(p as Plan) as Void {
        _ahead = Pacer.ahead(p, _pos, _elapsed);
        _targetSpeed = Pacer.targetSpeed(p, _pos);
        _targetPower = Pacer.targetPower(p, _pos);
        _gainLeft = p.totalGain() - Pacer.gainAt(p, _pos);
        _altHere = p.hasProfile() ? Pacer.altAt(p, _pos) : 0.0;
        _here = Pacer.stopHere(p, _pos);
        _next = Pacer.nextStop(p, _pos);
        _cut = Pacer.nextCutoff(p, _pos);
        _cutMargin = 0.0;
        _cutEarly = 0.0;
        _cutOpens = -1;
        _lastLeave = 0;
        var start = _startTime;
        if (start != null) {
            if (_cut >= 0) {
                var s = start.value();
                _cutMargin = Pacer.cutoffMargin(p, _cut, s, _ahead);
                _cutEarly = Pacer.cutoffEarly(p, _cut, s, _ahead);
                _cutOpens = Pacer.cutoffOpens(p, _cut, s);
                if (_here >= 0) {
                    _lastLeave = Pacer.lastLeave(p, _here, _cut, s);
                }
            }
        }
    }

    function onUpdate(dc as Graphics.Dc) as Void {
        var bg = getBackgroundColor();
        var fg = bg == Graphics.COLOR_BLACK ? Graphics.COLOR_WHITE : Graphics.COLOR_BLACK;
        dc.setColor(fg, bg);
        dc.clear();
        var w = dc.getWidth();
        var h = dc.getHeight();

        var p = _plan;
        if (p == null) {
            drawMessage(dc, fg, w, h, _planError.equals("empty") ? t(:NoPlan) : t(:BadPlan));
            return;
        }
        if (_startTime == null) {
            drawSummary(dc, fg, w, h, p);
            return;
        }
        if (h < 150) {
            drawCompact(dc, fg, bg, w, h, p);
            return;
        }
        drawFull(dc, fg, bg, w, h, p);
    }

    // ---------------------------------------------------------------- views

    private function drawMessage(dc as Graphics.Dc, fg as Number, w as Number, h as Number, msg as String) as Void {
        dc.setColor(fg, Graphics.COLOR_TRANSPARENT);
        var text = Graphics.fitTextToArea(msg, Graphics.FONT_SMALL, w - 16, h - 16, true);
        dc.drawText(w / 2, h / 2, Graphics.FONT_SMALL, text, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    private function drawSummary(dc as Graphics.Dc, fg as Number, w as Number, h as Number, p as Plan) as Void {
        var lines = [
            "RandoPacer",
            t(:Ready),
            Fmt.dist(p.totalDist.toFloat()) + ", D+ " + Fmt.elev(p.totalGain().toFloat()),
            Fmt.duration(p.targetTotal) + ", " + p.stopPos.size() + " " + t(:Stops),
            // Lets the rider check the settings before the start.
            (_guidance == 1 ? t(:GuidanceHr) : t(:GuidancePower)) + ", FTP " + (_ftp > 0 ? _ftp.toString() : "?")
        ];
        var font = h < 150 ? Graphics.FONT_XTINY : Graphics.FONT_MEDIUM;
        for (var i = 0; i < lines.size(); i++) {
            if (font == Graphics.FONT_MEDIUM && dc.getTextWidthInPixels(lines[i], font) > w - 8) {
                font = Graphics.FONT_SMALL;
            }
        }
        var lh = dc.getFontHeight(font);
        var y = (h - lh * lines.size()) / 2;
        dc.setColor(fg, Graphics.COLOR_TRANSPARENT);
        for (var i = 0; i < lines.size(); i++) {
            dc.drawText(w / 2, y + i * lh, font, lines[i], Graphics.TEXT_JUSTIFY_CENTER);
        }
    }

    private function drawCompact(dc as Graphics.Dc, fg as Number, bg as Number, w as Number, h as Number, p as Plan) as Void {
        var a = _ahead;
        var font = h < 70 ? Graphics.FONT_MEDIUM : Graphics.FONT_LARGE;
        var fh = dc.getFontHeight(font);
        var small = Graphics.FONT_XTINY;
        var sh = dc.getFontHeight(small);
        var showSpeed = h >= fh + sh + 4;
        var y = showSpeed ? (h - fh - sh) / 2 : (h - fh) / 2;
        dc.setColor(deltaColor(a, fg, bg), Graphics.COLOR_TRANSPARENT);
        dc.drawText(w / 2, y, font, Fmt.delta(a), Graphics.TEXT_JUSTIFY_CENTER);
        if (showSpeed) {
            dc.setColor(fg, Graphics.COLOR_TRANSPARENT);
            dc.drawText(w / 2, y + fh, small, Fmt.speedPair(_targetSpeed, _speed), Graphics.TEXT_JUSTIFY_CENTER);
        }
    }

    private function drawFull(dc as Graphics.Dc, fg as Number, bg as Number, w as Number, h as Number, p as Plan) as Void {
        var pad = 6;
        var maxW = w - 2 * pad;
        var bigFont = Graphics.FONT_LARGE;
        var headH = dc.getFontHeight(bigFont) + 2;

        // Header on one line: status word on the left, gap to the plan on the right.
        var a = _ahead;
        var finished = _pos >= p.totalDist - 100;
        var status = finished ? t(:Finished) : (a >= 60 ? t(:Ahead) : (a <= -60 ? t(:Behind) : t(:OnTime)));
        var delta = Fmt.delta(a);
        var room = maxW - dc.getTextWidthInPixels(delta, bigFont) - 8;
        var statusFont = Graphics.FONT_MEDIUM;
        if (dc.getTextWidthInPixels(status, statusFont) > room) {
            statusFont = Graphics.FONT_SMALL;
        }
        if (dc.getTextWidthInPixels(status, statusFont) > room) {
            statusFont = Graphics.FONT_XTINY;
        }
        dc.setColor(fg, Graphics.COLOR_TRANSPARENT);
        dc.drawText(pad, headH / 2, statusFont, status, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(deltaColor(a, fg, bg), Graphics.COLOR_TRANSPARENT);
        dc.drawText(w - pad, headH / 2, bigFont, delta, Graphics.TEXT_JUSTIFY_RIGHT | Graphics.TEXT_JUSTIFY_VCENTER);

        // Profile of the coming kilometres at the bottom (plans made since the planner added altitudes).
        var profH = p.hasProfile() ? h * 24 / 100 : 0;
        if (profH > 0) {
            drawProfile(dc, fg, bg, pad, h - profH, maxW, profH, p);
        }

        // Rows: label above value. The largest label font that leaves room for big numbers.
        // The big font has empty space above its digits: the value may start a little into the label's box.
        var rows = buildRows(p, a, finished, fg, bg);
        var rowH = (h - headH - profH) / rows.size();
        var largeH = dc.getFontHeight(Graphics.FONT_LARGE);
        var overlap = largeH / 8;
        var labelFont = Graphics.FONT_XTINY;
        if (dc.getFontHeight(Graphics.FONT_SMALL) + largeH - overlap <= rowH) {
            labelFont = Graphics.FONT_SMALL;
        } else if (dc.getFontHeight(Graphics.FONT_TINY) + largeH - overlap <= rowH) {
            labelFont = Graphics.FONT_TINY;
        }
        var labelH = dc.getFontHeight(labelFont);
        for (var i = 0; i < rows.size(); i++) {
            var y = headH + i * rowH;
            var row = rows[i];
            dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
            dc.drawLine(pad, y, w - pad, y);
            dc.setColor(fg, Graphics.COLOR_TRANSPARENT);
            var lf = labelFont;
            if (tooWide(dc, row, lf, maxW)) {
                lf = Graphics.FONT_TINY;
            }
            if (tooWide(dc, row, lf, maxW)) {
                lf = Graphics.FONT_XTINY;
            }
            dc.drawText(pad, y + 1, lf, row.label, Graphics.TEXT_JUSTIFY_LEFT);
            if (row.plain) {
                drawValue(dc, row, pad, y + labelH, maxW, rowH - labelH, lf);
            } else {
                drawValue(dc, row, pad, y + labelH - overlap, maxW, rowH - labelH + overlap, lf);
            }
        }
    }

    // The label does not fit in this font; for a plain row, the label or the value (both use the same font).
    private function tooWide(dc as Graphics.Dc, row as Row, font as Graphics.FontType, maxW as Number) as Boolean {
        if (dc.getTextWidthInPixels(row.label, font) > maxW) {
            return true;
        }
        return row.plain && valueWidth(dc, row, font, font) > maxW;
    }

    // Draws a row's value in the largest font that fits, numbers big and units small on the same baseline.
    // A plain row is drawn in the label's font (or smaller if it does not fit), every piece the same size.
    private function drawValue(dc as Graphics.Dc, row as Row, x as Number, y as Number, maxW as Number, maxH as Number,
            labelFont as Graphics.FontType) as Void {
        var bigFonts = [Graphics.FONT_LARGE, Graphics.FONT_MEDIUM, Graphics.FONT_SMALL, Graphics.FONT_TINY] as Array<Graphics.FontType>;
        if (row.plain) {
            bigFonts = [labelFont, Graphics.FONT_TINY, Graphics.FONT_XTINY] as Array<Graphics.FontType>;
        }
        var big = Graphics.FONT_XTINY;
        var small = Graphics.FONT_XTINY;
        for (var f = 0; f < bigFonts.size(); f++) {
            var sm = row.plain ? bigFonts[f] : (f < 2 ? Graphics.FONT_TINY : Graphics.FONT_XTINY);
            if (dc.getFontHeight(bigFonts[f]) <= maxH && valueWidth(dc, row, bigFonts[f], sm) <= maxW) {
                big = bigFonts[f];
                small = sm;
                break;
            }
        }
        // Centred in the space under the label; small pieces sit on the big pieces' baseline.
        var top = y + (maxH - dc.getFontHeight(big)) / 2;
        var baseline = top + Graphics.getFontAscent(big);
        for (var i = 0; i < row.texts.size(); i++) {
            var font = row.bigs[i] ? big : small;
            dc.setColor(row.colors[i], Graphics.COLOR_TRANSPARENT);
            dc.drawText(x, baseline - Graphics.getFontAscent(font), font, row.texts[i], Graphics.TEXT_JUSTIFY_LEFT);
            x += dc.getTextWidthInPixels(row.texts[i], font);
        }
    }

    private function valueWidth(dc as Graphics.Dc, row as Row, big as Graphics.FontType, small as Graphics.FontType) as Number {
        var total = 0;
        for (var i = 0; i < row.texts.size(); i++) {
            total += dc.getTextWidthInPixels(row.texts[i], row.bigs[i] ? big : small);
        }
        return total;
    }

    // Profile of the next kilometres: ridden part in blue, the rest in grey, stops as dashed lines
    // with their initial, the rider as a red dot, and the km at both ends.
    private function drawProfile(dc as Graphics.Dc, fg as Number, bg as Number, x0 as Number, y0 as Number,
            w as Number, h as Number, p as Plan) as Void {
        var n = w;
        var total = p.totalDist.toFloat();
        var span = Pacer.PROFILE_SPAN.toFloat();
        if (span > total) {
            span = total;
        }
        if (n < 2 || span <= 0) {
            return;
        }
        // Window: starts a little behind the rider and stays inside the course.
        var ws = _pos - span * 0.1;
        if (ws + span > total) {
            ws = total - span;
        }
        if (ws < 0) {
            ws = 0.0;
        }

        // Altitude under each pixel column, walking the sections in order.
        var alts = new Array<Float>[n];
        var k = Pacer.segIndex(p, ws);
        var last = p.segCount() - 1;
        var lo = 0.0;
        var hi = 0.0;
        for (var i = 0; i < n; i++) {
            var d = ws + span * i / (n - 1);
            while (k < last && p.segEnd[k] < d) {
                k += 1;
            }
            var alt = Pacer.altInSection(p, k, d);
            alts[i] = alt;
            if (i == 0 || alt < lo) {
                lo = alt;
            }
            if (i == 0 || alt > hi) {
                hi = alt;
            }
        }
        // At least 200 m of height, so that a flat road looks flat.
        if (hi - lo < 200) {
            hi = lo + 200;
        }

        var dark = bg == Graphics.COLOR_BLACK;
        var tiny = Graphics.FONT_TINY;
        var th = dc.getFontHeight(tiny);
        var top = y0 + th + 2;      // room for the stop initials
        var bottom = y0 + h - th;   // room for the km labels
        var low = bottom - 5;       // lowest altitude: a little above the labels, so the dot never covers them
        var scale = (low - top) / (hi - lo);
        var xr = x0 + ((_pos - ws) / span * (n - 1)).toNumber();

        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawLine(x0, y0, x0 + w, y0);

        // Filled area.
        var done = dark ? Graphics.COLOR_DK_BLUE : Graphics.COLOR_BLUE;
        var ahead = dark ? Graphics.COLOR_DK_GRAY : Graphics.COLOR_LT_GRAY;
        for (var i = 0; i < n; i++) {
            var x = x0 + i;
            dc.setColor(x <= xr ? done : ahead, Graphics.COLOR_TRANSPARENT);
            dc.drawLine(x, low - ((alts[i] - lo) * scale).toNumber(), x, bottom);
        }

        // Outline.
        dc.setColor(dark ? Graphics.COLOR_LT_GRAY : Graphics.COLOR_DK_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(2);
        var py = low - ((alts[0] - lo) * scale).toNumber();
        for (var i = 1; i < n; i++) {
            var y = low - ((alts[i] - lo) * scale).toNumber();
            dc.drawLine(x0 + i - 1, py, x0 + i, y);
            py = y;
        }
        dc.setPenWidth(1);

        // Stops in the window.
        dc.setColor(fg, Graphics.COLOR_TRANSPARENT);
        for (var s = 0; s < p.stopPos.size(); s++) {
            var sp = p.stopPos[s];
            if (sp >= ws && sp <= ws + span) {
                var x = x0 + ((sp - ws) / span * (n - 1)).toNumber();
                for (var y = top; y < bottom; y += 6) {
                    dc.drawLine(x, y, x, y + 3);
                }
                var letter = stopName(p.stopType[s]).substring(0, 1);
                if (letter != null) {
                    dc.drawText(x, y0 + 1, tiny, letter, Graphics.TEXT_JUSTIFY_CENTER);
                }
            }
        }

        // Cutoffs in the window: solid orange lines.
        dc.setColor(Graphics.COLOR_ORANGE, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(2);
        for (var c = 0; c < p.cutPos.size(); c++) {
            var cp = p.cutPos[c];
            if (cp >= ws && cp <= ws + span) {
                var x = x0 + ((cp - ws) / span * (n - 1)).toNumber();
                dc.drawLine(x, top, x, bottom);
            }
        }
        dc.setPenWidth(1);

        // The rider.
        var yr = low - ((_altHere - lo) * scale).toNumber();
        dc.setColor(bg, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(xr, yr, 6);
        dc.setColor(Graphics.COLOR_RED, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(xr, yr, 4);

        // The rider's altitude, beside the dot (above it, or below it near the top).
        var altText = Fmt.elev(_altHere);
        var tw = dc.getTextWidthInPixels(altText, tiny);
        var tx = xr + 8;
        if (tx + tw > x0 + w) {
            tx = xr - 8 - tw;
        }
        var ty = yr - th - 3;
        if (ty < top) {
            ty = yr + 7;
        }
        dc.setColor(bg, Graphics.COLOR_TRANSPARENT);
        dc.fillRectangle(tx - 1, ty, tw + 2, th);
        dc.setColor(fg, Graphics.COLOR_TRANSPARENT);
        dc.drawText(tx, ty, tiny, altText, Graphics.TEXT_JUSTIFY_LEFT);

        // Km at both ends of the window.
        dc.setColor(fg, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x0, bottom, tiny, Fmt.dist(ws), Graphics.TEXT_JUSTIFY_LEFT);
        dc.drawText(x0 + w, bottom, tiny, Fmt.dist(ws + span), Graphics.TEXT_JUSTIFY_RIGHT);
    }

    // ---------------------------------------------------------------- content

    // Plan first, then what is happening: "target / now", "goal / estimate".
    private function buildRows(p as Plan, a as Float, finished as Boolean, fg as Number, bg as Number) as Array<Row> {
        var start = _startTime as Time.Moment;
        var multiDay = p.targetTotal > 20 * 3600;
        var good = bg == Graphics.COLOR_BLACK ? Graphics.COLOR_GREEN : Graphics.COLOR_DK_GREEN;
        var bad = Graphics.COLOR_RED;
        var rows = [] as Array<Row>;

        if (!finished) {
            rows.add(speedRow(p, fg, good, bad));
            rows.add(effortRow(p, fg, good, bad));
        }
        // Estimated finish: green when ahead of the plan, red when behind (same rule as the header).
        // On multi-day rides the goal's weekday goes in the label.
        var finishGoal = start.add(new Time.Duration(p.targetTotal));
        var finishEst = start.add(new Time.Duration((p.targetTotal - a).toNumber()));
        var finishLabel = multiDay ? t(:Finish) + " (" + Fmt.weekday(finishGoal) + ")" : t(:Finish);
        rows.add(new Row(finishLabel)
            .add(Fmt.clock(finishGoal, false) + " / ", true, fg)
            .add(Fmt.clock(finishEst, false), true, deltaColor(a, fg, bg)));

        if (!finished) {
            rows.add(stopRow(p, a, multiDay, fg, good, bad));
            rows.add(new Row(t(:Remaining))
                .add(Fmt.distNum(p.totalDist - _pos), true, fg)
                .add(Fmt.distUnit() + " / ", false, fg)
                .add(Fmt.elevNum(_gainLeft), true, fg)
                .add(Fmt.elevUnit(), false, fg));
        }
        return rows;
    }

    // The stop zone. Without cutoffs: "Prochaine pause" above "Ravito 15 min dans 40 km".
    // With cutoffs: "Ravito 15 min dans 40 km" above "Barrière dans 52 km : +1h25" (margin coloured),
    // all in the same font. At a stop: when to leave, as planned and at the latest for the next cutoff.
    private function stopRow(p as Plan, a as Float, multiDay as Boolean, fg as Number, good as Number, bad as Number) as Row {
        var next = _next;
        var cut = _cut;
        var stopped = _speed == null || (_speed as Float) < 1.0;
        if (_here >= 0 && stopped) {
            var leave = a > 0 ? Fmt.clock(Time.now().add(new Time.Duration(a.toNumber())), multiDay) : t(:LeaveNow);
            if (cut < 0) {
                return new Row(t(:StopNow)).add(leave, true, fg);
            }
            // "Repartir : plan / limite" above "02:50 / 03:40": the limit turns orange, then red, as it nears.
            var left = (_lastLeave - Time.now().value()).toFloat();
            return new Row(t(:LeavePlanLimit))
                .add(leave + " / ", true, fg)
                .add(Fmt.clock(new Time.Moment(_lastLeave), multiDay), true, marginColor(left, good, bad));
        }
        var stopLine = next >= 0
            ? stopName(p.stopType[next]) + " " + Fmt.duration(p.stopDur[next]) + " " + t(:In) + " " + Fmt.dist(p.stopPos[next] - _pos)
            : "";
        if (cut < 0) {
            return new Row(t(:NextStop)).add(next >= 0 ? stopLine : t(:NoStop), false, fg).asPlain();
        }
        var row = new Row(next >= 0 ? stopLine : t(:NoMoreStop));
        var head = Lang.format(t(:CutIn), [Fmt.dist(p.cutPos[cut] - _pos)]) + " ";
        if (_cutEarly > 0) {
            // Arriving before it opens.
            row.add(head + t(:Opens) + " " + Fmt.clock(new Time.Moment(_cutOpens), multiDay), false, Graphics.COLOR_ORANGE);
        } else {
            row.add(head, false, fg).add(Fmt.margin(_cutMargin), false, marginColor(_cutMargin, good, bad));
        }
        return row.asPlain();
    }

    // Margin to a cutoff: green from 30 min, orange below, red once negative.
    private function marginColor(sec as Float, good as Number, bad as Number) as Number {
        if (sec >= 1800) {
            return good;
        }
        return sec >= 0 ? Graphics.COLOR_ORANGE : bad;
    }

    // "18.2 / 17.6 km/h": the live speed is green above the target, red below,
    // and stays in the normal colour within 2 % of it so that it does not flicker.
    private function speedRow(p as Plan, fg as Number, good as Number, bad as Number) as Row {
        var target = _targetSpeed;
        var live = "--";
        var color = fg;
        var sp = _speed;
        if (sp != null) {
            live = Fmt.speedNum(sp);
            if (target > 0.5 && sp > target * 1.02) {
                color = good;
            } else if (target > 0.5 && sp < target * 0.98) {
                color = bad;
            }
        }
        return new Row(t(:Target))
            .add(Fmt.speedNum(target) + " / ", true, fg)
            .add(live, true, color)
            .add(Fmt.speedUnit(), false, fg);
    }

    // Target effort for the current section, then the live value; the target zone goes in the label:
    // "Effort cible Z2 / actuel" above "121-141 / 135 bpm" (heart rate) or "150 / 142 W" (power, 3 s average).
    // The live value is green in the target zone or below it, red above it.
    private function effortRow(p as Plan, fg as Number, good as Number, bad as Number) as Row {
        var watts = _targetPower;
        var hasFtp = _ftp > 0;
        var pct = hasFtp ? watts / _ftp : 0.0;
        if (_guidance == 1) {
            var zones = _hrZones;
            if (!hasFtp || zones == null || zones.size() < 6) {
                return new Row(t(:Effort) + " " + t(:EffortNow)).add(t(:NoFtp), true, fg);
            }
            var z = Pacer.hrZone(pct);
            var lo = z == 1 ? zones[0] : zones[z - 1] + 1;
            var hi = zones[z];
            var hrRow = new Row(t(:Effort) + " Z" + z + " " + t(:EffortNow))
                .add(lo.toString() + "-" + hi + " / ", true, fg);
            var hr = _hr;
            if (hr != null) {
                hrRow.add(hr.toString(), true, hr <= hi ? good : bad);
            } else {
                hrRow.add("--", true, fg);
            }
            return hrRow.add(" bpm", false, fg);
        }
        if (watts < 10) {
            return new Row(t(:Effort) + " " + t(:EffortNow)).add("--", true, fg);
        }
        var zone = hasFtp ? Pacer.powerZone(pct) : 0;
        var row = new Row(t(:Effort) + (hasFtp ? " Z" + zone : "") + " " + t(:EffortNow))
            .add(watts.format("%.0f") + " / ", true, fg);
        // Top of the target zone in watts; without an FTP, 10 % above the target.
        var top = watts * 1.10;
        if (hasFtp) {
            var frac = Pacer.powerZoneTop(zone);
            if (frac != null) {
                top = frac * _ftp;
            } else {
                top = 100000.0;
            }
        }
        var live = power3s();
        if (live != null) {
            row.add(live.toString(), true, live <= top ? good : bad);
        } else {
            row.add("--", true, fg);
        }
        return row.add(" W", false, fg);
    }

    // Average of the last 3 power readings, or null without a power meter.
    private function power3s() as Number? {
        var sum = 0;
        var count = 0;
        for (var i = 0; i < _pw.size(); i++) {
            var v = _pw[i];
            if (v != null) {
                sum += v;
                count += 1;
            }
        }
        return count > 0 ? sum / count : null;
    }

    private function stopName(type as Number) as String {
        if (type == 0) {
            return t(:Food);
        }
        if (type == 1) {
            return t(:Sleep);
        }
        return t(:Other);
    }

    // ---------------------------------------------------------------- helpers

    private function deltaColor(a as Float, fg as Number, bg as Number) as Number {
        var dark = bg == Graphics.COLOR_BLACK;
        if (a >= 60) {
            return dark ? Graphics.COLOR_GREEN : Graphics.COLOR_DK_GREEN;
        }
        if (a <= -60) {
            return Graphics.COLOR_RED;
        }
        return fg;
    }
}
