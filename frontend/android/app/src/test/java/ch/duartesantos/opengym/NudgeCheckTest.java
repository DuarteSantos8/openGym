package ch.duartesantos.opengym;

import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class NudgeCheckTest {
    @Test
    public void anUnreadableRecordIsDistinctFromAClearedPlan() {
        NudgeCheck.StoredPlan missing = new NudgeCheck.StoredPlan(null, null);
        NudgeCheck.StoredPlan damaged = new NudgeCheck.StoredPlan("incomplete-iv", null);

        assertNull(missing.read());
        assertNull(damaged.read());
        assertFalse(missing.exists());
        assertTrue(damaged.exists());
    }

    @Test
    public void confirmedReminderIsCanceledEvenWhenSavingTheNewPlanFails() throws Exception {
        JSONObject plan = new JSONObject("{\"entries\":[{\"date\":\"2026-12-10\",\"reminder\":[9]}]}");
        List<Integer> canceled = new ArrayList<>();

        NudgeCheck.NextCheck next = NudgeCheck.settleResult(plan, new JSONArray(), () -> canceled.add(9), reduced -> false);

        assertEquals(List.of(9), canceled);
        assertEquals(1, next.plan().getJSONArray("entries").length());
        assertTrue("A failed save should back off before retrying", next.minDelay() > 0);
    }

    @Test
    public void aSuccessfulSaveSchedulesTheReducedPlan() throws Exception {
        JSONObject plan = new JSONObject("{\"entries\":[{\"date\":\"2026-12-10\",\"reminder\":[9]}]}");
        List<Integer> canceled = new ArrayList<>();
        List<JSONObject> saved = new ArrayList<>();
        JSONArray left = new JSONArray("[{\"date\":\"2026-12-11\"}]");

        NudgeCheck.NextCheck next = NudgeCheck.settleResult(plan, left, () -> canceled.add(9), saved::add);

        assertEquals(List.of(9), canceled);
        assertEquals(List.of(next.plan()), saved);
        assertEquals("2026-12-11", next.plan().getJSONArray("entries").getJSONObject(0).getString("date"));
        assertEquals(0, next.minDelay());
    }
}
