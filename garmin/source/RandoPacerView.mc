import Toybox.Activity;
import Toybox.Application;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Time;
import Toybox.UserProfile;
import Toybox.WatchUi;

// Full-page data field: ahead/behind the plan, targets, required average, finish time,
// next stop and what is left, all on one screen.
class RandoPacerView extends WatchUi.DataField {

    private var _plan as Plan?;
    private var _planError as String = "empty";
    private var _guidance as Number = 0; // 0 power, 1 heart rate
    private var _ftp as Number = 0;
    private var _hrZones as Array<Number>?;

    private var _startTime as Time.Moment?;
    private var _pos as Float = 0.0;
    private var _elapsed as Number = 0;
    private var _speed as Float?;
    private var _power as Number?;
    private var _hr as Number?;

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
            :Required => Rez.Strings.Required,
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
    }

    // Once per second.
    function compute(info as Activity.Info) as Void {
        _startTime = info.startTime;
        _speed = info.currentSpeed;
        _power = info.currentPower;
        _hr = info.currentHeartRate;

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
        var font = h < 150 ? Graphics.FONT_XTINY : Graphics.FONT_SMALL;
        var lh = dc.getFontHeight(font);
        var y = (h - lh * lines.size()) / 2;
        dc.setColor(fg, Graphics.COLOR_TRANSPARENT);
        for (var i = 0; i < lines.size(); i++) {
            dc.drawText(w / 2, y + i * lh, font, lines[i], Graphics.TEXT_JUSTIFY_CENTER);
        }
    }

    private function drawCompact(dc as Graphics.Dc, fg as Number, bg as Number, w as Number, h as Number, p as Plan) as Void {
        var a = Pacer.ahead(p, _pos, _elapsed);
        var font = h < 70 ? Graphics.FONT_MEDIUM : Graphics.FONT_LARGE;
        var fh = dc.getFontHeight(font);
        var small = Graphics.FONT_XTINY;
        var sh = dc.getFontHeight(small);
        var showReq = h >= fh + sh + 4;
        var y = showReq ? (h - fh - sh) / 2 : (h - fh) / 2;
        dc.setColor(deltaColor(a, fg, bg), Graphics.COLOR_TRANSPARENT);
        dc.drawText(w / 2, y, font, Fmt.delta(a), Graphics.TEXT_JUSTIFY_CENTER);
        if (showReq) {
            dc.setColor(fg, Graphics.COLOR_TRANSPARENT);
            dc.drawText(w / 2, y + fh, small, t(:Required) + " " + requiredText(p), Graphics.TEXT_JUSTIFY_CENTER);
        }
    }

    private function drawFull(dc as Graphics.Dc, fg as Number, bg as Number, w as Number, h as Number, p as Plan) as Void {
        var pad = 6;
        var labelFont = Graphics.FONT_XTINY;
        var labelH = dc.getFontHeight(labelFont);
        var bigFont = Graphics.FONT_LARGE;
        var bigH = dc.getFontHeight(bigFont);

        // Header: status word and the gap to the plan.
        var a = Pacer.ahead(p, _pos, _elapsed);
        var finished = _pos >= p.totalDist - 100;
        var status = finished ? t(:Finished) : (a >= 60 ? t(:Ahead) : (a <= -60 ? t(:Behind) : t(:OnTime)));
        dc.setColor(fg, Graphics.COLOR_TRANSPARENT);
        dc.drawText(w / 2, 2, labelFont, status, Graphics.TEXT_JUSTIFY_CENTER);
        dc.setColor(deltaColor(a, fg, bg), Graphics.COLOR_TRANSPARENT);
        dc.drawText(w / 2, 2 + labelH, bigFont, Fmt.delta(a), Graphics.TEXT_JUSTIFY_CENTER);

        // Rows: label above value.
        var rows = buildRows(p, a, finished);
        var top = 2 + labelH + bigH + 2;
        var rowH = (h - top) / rows.size();
        for (var i = 0; i < rows.size(); i++) {
            var y = top + i * rowH;
            var row = rows[i];
            dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
            dc.drawLine(pad, y, w - pad, y);
            dc.setColor(fg, Graphics.COLOR_TRANSPARENT);
            dc.drawText(pad, y + 1, labelFont, row[0], Graphics.TEXT_JUSTIFY_LEFT);
            var font = fitFont(dc, row[1], w - 2 * pad, rowH - labelH);
            dc.drawText(pad, y + labelH, font, row[1], Graphics.TEXT_JUSTIFY_LEFT);
        }
    }

    // ---------------------------------------------------------------- content

    private function buildRows(p as Plan, a as Float, finished as Boolean) as Array<Array<String>> {
        var start = _startTime as Time.Moment;
        var multiDay = p.targetTotal > 20 * 3600;
        var rows = [] as Array<Array<String>>;

        if (!finished) {
            rows.add([t(:Target), Fmt.speed(Pacer.targetSpeed(p, _pos))]);
            rows.add([t(:Effort), effortText(p)]);
            rows.add([t(:Required), requiredText(p)]);
        }
        var finishEst = start.add(new Time.Duration((p.targetTotal - a).toNumber()));
        var finishGoal = start.add(new Time.Duration(p.targetTotal));
        rows.add([t(:Finish), Fmt.clock(finishEst, multiDay) + " / " + Fmt.clock(finishGoal, false)]);

        if (!finished) {
            var here = Pacer.stopHere(p, _pos);
            var stopped = _speed == null || (_speed as Float) < 1.0;
            if (here >= 0 && stopped) {
                var leave = a > 0 ? Fmt.clock(Time.now().add(new Time.Duration(a.toNumber())), multiDay) : t(:LeaveNow);
                rows.add([t(:StopNow), leave]);
            } else {
                var next = Pacer.nextStop(p, _pos);
                if (next >= 0) {
                    rows.add([t(:NextStop), stopName(p.stopType[next]) + " " + Fmt.duration(p.stopDur[next])
                        + ", " + t(:In) + " " + Fmt.dist(p.stopPos[next] - _pos)]);
                } else {
                    rows.add([t(:NextStop), t(:NoStop)]);
                }
            }
            rows.add([t(:Remaining), Fmt.dist(p.totalDist - _pos) + ", D+ "
                + Fmt.elev(p.totalGain() - Pacer.gainAt(p, _pos))]);
        }
        return rows;
    }

    private function requiredText(p as Plan) as String {
        var v = Pacer.requiredSpeed(p, _pos, _elapsed);
        return v != null ? Fmt.speed(v) : "--";
    }

    // Target effort for the current section, with the live value in brackets.
    private function effortText(p as Plan) as String {
        var watts = Pacer.targetPower(p, _pos);
        var hasFtp = _ftp > 0;
        var pct = hasFtp ? watts / _ftp : 0.0;
        if (_guidance == 1) {
            var zones = _hrZones;
            if (!hasFtp || zones == null || zones.size() < 6) {
                return t(:NoFtp);
            }
            var z = Pacer.hrZone(pct);
            var lo = z == 1 ? zones[0] : zones[z - 1] + 1;
            var hrText = "Z" + z + " " + lo + "-" + zones[z];
            if (_hr != null) {
                hrText += " (" + _hr + ")";
            }
            return hrText;
        }
        if (watts < 10) {
            return "--";
        }
        var text = watts.format("%.0f") + " W";
        if (hasFtp) {
            text += " Z" + Pacer.powerZone(pct);
        }
        if (_power != null) {
            text += " (" + _power + ")";
        }
        return text;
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

    // Largest font (medium down to extra tiny) in which the text fits.
    private function fitFont(dc as Graphics.Dc, text as String, maxW as Number, maxH as Number) as Graphics.FontType {
        var fonts = [Graphics.FONT_MEDIUM, Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY];
        for (var i = 0; i < fonts.size() - 1; i++) {
            if (dc.getTextWidthInPixels(text, fonts[i]) <= maxW && dc.getFontHeight(fonts[i]) <= maxH) {
                return fonts[i];
            }
        }
        return Graphics.FONT_XTINY;
    }
}
