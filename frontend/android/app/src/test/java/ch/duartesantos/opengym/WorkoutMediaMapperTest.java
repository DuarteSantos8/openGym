package ch.duartesantos.opengym;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import java.util.Collections;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class WorkoutMediaMapperTest {
    @Test
    public void acceptsKnownMediaActionsAndRejectsInvalid() {
        assertEquals("play", WorkoutMediaMapper.normalizeAction("play"));
        assertEquals("pause", WorkoutMediaMapper.normalizeAction("PAUSE"));
        assertEquals("next", WorkoutMediaMapper.normalizeAction("next"));
        assertEquals("previous", WorkoutMediaMapper.normalizeAction("previous"));
        assertNull(WorkoutMediaMapper.normalizeAction("rewind"));
        assertNull(WorkoutMediaMapper.normalizeAction(null));
    }

    @Test
    public void clampsMetadataStringsSafely() {
        String longTitle = new String(new char[200]).replace('\0', 'A');
        assertEquals(80, WorkoutMediaMapper.clamp(longTitle, 80).length());
        assertEquals("", WorkoutMediaMapper.clamp(null, 80));
    }

    @Test
    public void enqueuesDeduplicatesAndAcksMediaActions() {
        JSONArray q = WorkoutMediaMapper.parse("");
        JSONObject ev = WorkoutMediaMapper.actionEvent("m-1", "play", 1700000000000L);
        assertNotNull(ev);
        q = WorkoutMediaMapper.enqueue(q, ev, 1L);
        q = WorkoutMediaMapper.enqueue(q, ev, 2L);
        assertEquals(1, WorkoutMediaMapper.actions(q).length());

        q = WorkoutMediaMapper.ack(q, Collections.singleton("m-1"));
        assertEquals(0, WorkoutMediaMapper.actions(q).length());
    }
}
