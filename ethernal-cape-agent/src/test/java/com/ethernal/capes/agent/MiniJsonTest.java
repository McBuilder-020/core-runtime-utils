package com.ethernal.capes.agent;

import static org.junit.jupiter.api.Assertions.*;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class MiniJsonTest {
    @Test
    void parsesNestedObjectsArraysAndScalars() {
        Map<String, Object> o = MiniJson.parseObject(
            "{\"a\":\"x\",\"n\":null,\"t\":true,\"f\":false,\"num\":-1.5e2,\"arr\":[1,\"b\",{\"k\":\"v\"}],\"o\":{\"i\":{\"j\":\"deep\"}}}");
        assertEquals("x", MiniJson.str(o, "a"));
        assertNull(o.get("n"));
        assertEquals(Boolean.TRUE, o.get("t"));
        assertEquals(Boolean.FALSE, o.get("f"));
        assertEquals(-150.0, (Double) o.get("num"));
        List<?> arr = (List<?>) o.get("arr");
        assertEquals(3, arr.size());
        assertEquals("deep", MiniJson.str(MiniJson.obj(MiniJson.obj(o, "o"), "i"), "j"));
    }

    @Test
    void parsesEscapesAndUnicode() {
        Map<String, Object> o = MiniJson.parseObject("{\"s\":\"a\\\"b\\\\c\\/d\\n\\t\\u00e9\"}");
        assertEquals("a\"b\\c/d\n\t\u00e9", MiniJson.str(o, "s"));
    }

    @Test
    void strAndObjAreNullSafe() {
        Map<String, Object> o = MiniJson.parseObject("{\"n\":null,\"num\":1}");
        assertNull(MiniJson.str(o, "n"));
        assertNull(MiniJson.str(o, "num"));      // no es string
        assertNull(MiniJson.str(o, "missing"));
        assertNull(MiniJson.obj(o, "num"));
        assertNull(MiniJson.str(null, "x"));
    }

    @Test
    void rejectsMalformedInput() {
        for (String bad : new String[] {"", "{", "{\"a\"}", "{\"a\":}", "[1,]x", "{\"a\":1} extra", "nul", "{\"a\":\"\\q\"}", "\"sin cerrar"}) {
            assertThrows(IllegalArgumentException.class, () -> MiniJson.parse(bad), bad);
        }
        assertThrows(IllegalArgumentException.class, () -> MiniJson.parseObject("[1]"));
        assertThrows(IllegalArgumentException.class, () -> MiniJson.parse(null));
    }

    @Test
    void rejectsExcessiveNestingWithoutStackOverflow() {
        String deep = "[".repeat(5000) + "]".repeat(5000);
        assertThrows(IllegalArgumentException.class, () -> MiniJson.parse(deep));
    }
}
