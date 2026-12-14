import Toybox.Lang;
import Toybox.Test;

// Run in VS Code: "Monkey C: Run Tests". The code below is made by the web planner
// (tests/core.test.js checks the planner still produces it):
// 10 km, goal 40 min, sections 4 km in 10 min at 200 W (+40 m) and 6 km in 20 min at 150 W,
// a 10 min food stop at km 4, power meter correction +10 %.
const GOLDEN = "UlABkE7gEgIBzAigH9gEyAEo8C6wCZYBAKAfCgAN";

(:test)
function decodesThePlannerCode(logger as Logger) as Boolean {
    var res = PlanCodec.decode(GOLDEN);
    Test.assert(res instanceof Plan);
    var p = res as Plan;
    Test.assertEqual(p.totalDist, 10000);
    Test.assertEqual(p.targetTotal, 2400);
    Test.assertEqual(p.segCount(), 2);
    Test.assertEqual(p.segEnd[1], 10000);
    Test.assertEqual(p.segTime[1], 1800);
    Test.assertEqual(p.segPower[0], 200);
    Test.assertEqual(p.totalGain(), 40);
    Test.assertEqual(p.stopPos[0], 4000);
    Test.assertEqual(p.stopDur[0], 600);
    Test.assertEqual(p.stopType[0], 0);
    Test.assert((p.sensorCorr - 0.1).abs() < 0.0001);
    return true;
}

(:test)
function rejectsDamagedCodes(logger as Logger) as Boolean {
    Test.assertEqual(PlanCodec.decode(null), "empty");
    Test.assertEqual(PlanCodec.decode(""), "empty");
    Test.assertEqual(PlanCodec.decode("UlABkE7gEgIBzAigH9gEyAEo8C6wCZYBAKAfCgAM"), "bad");
    Test.assertEqual(PlanCodec.decode("hello world, this is not a plan"), "bad");
    // Spaces and line breaks from pasting are ignored.
    Test.assert(PlanCodec.decode("UlABkE7gEgIB zAigH9gEyAEo\n8C6wCZYBAKAfCgAN") instanceof Plan);
    return true;
}

(:test)
function pacingArithmetic(logger as Logger) as Boolean {
    var p = PlanCodec.decode(GOLDEN) as Plan;
    // Moving time is linear within a section: 2 km of the first 4 km in 10 min = 5 min.
    Test.assert((Pacer.movingAt(p, 2000.0) - 300.0).abs() < 0.01);
    // The stop at km 4 counts from 300 m before it.
    Test.assertEqual(Pacer.stopsReached(p, 3600.0), 0);
    Test.assertEqual(Pacer.stopsReached(p, 3800.0), 600);
    // At km 7 the plan says 10 min + 10 min stop + 10 min = 1800 s; at 1700 s the rider is 100 s ahead.
    Test.assert((Pacer.ahead(p, 7000.0, 1700) - 100.0).abs() < 0.01);
    // Required average at km 7 after 1700 s: 3 km in 700 s.
    var req = Pacer.requiredSpeed(p, 7000.0, 1700) as Float;
    Test.assert((req - 3000.0 / 700.0).abs() < 0.001);
    Test.assertEqual(Pacer.nextStop(p, 1000.0), 0);
    Test.assertEqual(Pacer.nextStop(p, 3800.0), -1);
    Test.assertEqual(Pacer.stopHere(p, 4100.0), 0);
    // Target power in meter units: 200 W / 1.1.
    Test.assert((Pacer.targetPower(p, 1000.0) - 181.818).abs() < 0.01);
    Test.assert((Pacer.targetSpeed(p, 5000.0) - 5.0).abs() < 0.001);
    Test.assertEqual(Pacer.powerZone(0.70), 2);
    Test.assertEqual(Pacer.hrZone(0.95), 4);
    Test.assert((Pacer.gainAt(p, 2000.0) - 20.0).abs() < 0.01);
    return true;
}
