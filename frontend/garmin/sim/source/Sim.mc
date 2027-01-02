// The simulator build plays the phone (sim/run.sh, docs/GARMIN.md "Simulator"): every run starts
// clean, as if openGym on the phone had just sent its snapshot (sim/gen.mjs, from
// test/snapshot.json). From there the watch is driven with its own buttons: START starts today's
// routine, START logs a set and the rest begins, MENU (UP held) opens the workout menu with Finish.
// Events the watch sends stay in its outbox (Link.wired() is false here). Every 2 s the memory in
// use goes to the console (monkeydo's output: "mem <used> <peak> <total>"). With SIM_PHONE it also
// plays the phone's side of a workout (sim/phone.mc.in, SimPhone).
import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

(:sim)
module Sim {
    var timer = null;
    var peak = 0;

    function begin() as Void {
        G.state = Core.normalize(null);
        G.ended = null;
        if (!SimData.none()) {
            Core.applySnapshot(G.state, SimPhone.first(SimData.snapshot()));
        }
        SimPhone.begin();
        G.save();
        timer = new Timer.Timer();
        timer.start(new Lang.Method(Sim, :mem), SimData.every(), true);
    }

    function mem() as Void {
        var st = System.getSystemStats();
        var used = st.usedMemory;
        if (used > peak) {
            peak = used;
        }
        System.println("mem " + used + " " + peak + " " + st.totalMemory);
        // SIM_PAUSE=1: the phone pauses the first rest (its snapshot, through the real followRest)
        if (SimData.pause() && !paused && G.state["rest"] != null) {
            paused = true;
            Core.followRest(G.state, { "restAt" => Core.nowMs(), "restPaused" => true, "restLeft" => 42 });
            WatchUi.requestUpdate();
        }
        SimPhone.turn();
    }
    var paused = false;
}
