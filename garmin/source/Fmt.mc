import Toybox.Lang;
import Toybox.System;
import Toybox.Time;
import Toybox.Time.Gregorian;

// Text formatting, following the device's unit and clock settings.
module Fmt {

    // The device's distance unit. The functions below ask the system directly rather than through this one:
    // they run while the screen is drawn, where every call level counts (the data field's stack is small).
    function statute() as Boolean {
        return System.getDeviceSettings().distanceUnits == System.UNIT_STATUTE;
    }

    // 38200 m → "38 km" ; 4300 m → "4.3 km" (or miles)
    function dist(m as Float) as String {
        return distNum(m) + distUnit();
    }

    // 38200 m → "38" ; 4300 m → "4.3", in the device's unit
    function distNum(m as Float) as String {
        var v = System.getDeviceSettings().distanceUnits == System.UNIT_STATUTE ? m / 1609.344 : m / 1000.0;
        if (v < 0) {
            v = 0.0;
        }
        return v < 10 ? v.format("%.1f") : v.format("%.0f");
    }

    function distUnit() as String {
        return System.getDeviceSettings().distanceUnits == System.UNIT_STATUTE ? " mi" : " km";
    }

    // m/s → "27.4 km/h" (or mph)
    function speed(ms as Float) as String {
        return speedNum(ms) + speedUnit();
    }

    // Planned and live speed: "18.2 / 17.6 km/h"; "--" when the live speed is unknown.
    function speedPair(target as Float, now as Float?) as String {
        var live = "--";
        if (now != null) {
            live = speedNum(now);
        }
        return speedNum(target) + " / " + live + speedUnit();
    }

    // m/s → "27.4" in the device's unit
    function speedNum(ms as Float) as String {
        return (System.getDeviceSettings().distanceUnits == System.UNIT_STATUTE ? ms * 2.236936 : ms * 3.6).format("%.1f");
    }

    function speedUnit() as String {
        return System.getDeviceSettings().distanceUnits == System.UNIT_STATUTE ? " mph" : " km/h";
    }

    // metres → "6200 m" (or feet)
    function elev(m as Float) as String {
        return elevNum(m) + elevUnit();
    }

    function elevStatute() as Boolean {
        return System.getDeviceSettings().elevationUnits == System.UNIT_STATUTE;
    }

    // metres → "6200", in the device's unit
    function elevNum(m as Float) as String {
        var v = System.getDeviceSettings().elevationUnits == System.UNIT_STATUTE ? m * 3.28084 : m;
        if (v < 0) {
            v = 0.0;
        }
        return v.format("%.0f");
    }

    function elevUnit() as String {
        return System.getDeviceSettings().elevationUnits == System.UNIT_STATUTE ? " ft" : " m";
    }

    // Seconds ahead/behind → "+12 min", "-1 h 05"
    function delta(sec as Float) as String {
        var sign = sec < 0 ? "-" : "+";
        var total = (sec < 0 ? -sec : sec).toNumber() / 60;
        if (total < 60) {
            return sign + total + " min";
        }
        return sign + (total / 60) + " h " + (total % 60).format("%02d");
    }

    // Margin to a cutoff, compact: "+25 min", "+1h25", "-12 min".
    function margin(sec as Float) as String {
        var sign = sec < 0 ? "-" : "+";
        var total = (sec < 0 ? -sec : sec).toNumber() / 60;
        if (total < 60) {
            return sign + total + " min";
        }
        return sign + (total / 60) + "h" + (total % 60).format("%02d");
    }

    // Seconds → "25 min", "6 h 00"
    function duration(sec as Number) as String {
        var total = sec / 60;
        if (total < 60) {
            return total.toString() + " min";
        }
        return (total / 60).toString() + " h " + (total % 60).format("%02d");
    }

    // Moment → weekday, e.g. "Sat"
    function weekday(moment as Time.Moment) as String {
        return Gregorian.info(moment, Time.FORMAT_MEDIUM).day_of_week as String;
    }

    // Moment → "18:42" (or "6:42p"), with the weekday when asked: "Sat 18:42"
    function clock(moment as Time.Moment, withDay as Boolean) as String {
        var info = Gregorian.info(moment, Time.FORMAT_MEDIUM);
        var hour = info.hour as Number;
        var text;
        if (System.getDeviceSettings().is24Hour) {
            text = hour.format("%02d") + ":" + (info.min as Number).format("%02d");
        } else {
            var h12 = hour % 12 == 0 ? 12 : hour % 12;
            text = h12.toString() + ":" + (info.min as Number).format("%02d") + (hour < 12 ? "a" : "p");
        }
        return withDay ? (info.day_of_week as String) + " " + text : text;
    }
}
