package com.ethernal.bigotes.agent.sp;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

class McTableEffectsTest {
    @Test
    void en1211SePuedenQuitarLosEfectosDeMods() {
        McTable t = McTable.forVersion("1.21.1");
        assertTrue(t != null && t.hasEffects());
        assertEquals("method_6016", t.effRemove);
    }
}
