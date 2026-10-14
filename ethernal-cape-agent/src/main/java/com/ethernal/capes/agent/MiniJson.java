package com.ethernal.capes.agent;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Parser JSON mínimo y sin dependencias (en premain no hay Gson garantizado). Solo java.base. */
final class MiniJson {
    private static final int MAX_DEPTH = 64;

    private final String s;
    private int i;
    private int depth;

    private MiniJson(String s) {
        this.s = s;
    }

    /** Devuelve Map&lt;String,Object&gt;, List&lt;Object&gt;, String, Double, Boolean o null. */
    static Object parse(String text) {
        if (text == null) throw new IllegalArgumentException("JSON nulo");
        MiniJson p = new MiniJson(text);
        p.ws();
        Object v = p.value();
        p.ws();
        if (p.i != p.s.length()) throw p.err("texto sobrante");
        return v;
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> parseObject(String text) {
        Object v = parse(text);
        if (!(v instanceof Map)) throw new IllegalArgumentException("se esperaba un objeto JSON");
        return (Map<String, Object>) v;
    }

    /** String de un objeto; null si falta, no es string o es JSON null. */
    static String str(Map<String, Object> o, String key) {
        Object v = o == null ? null : o.get(key);
        return v instanceof String ? (String) v : null;
    }

    /** Número de un objeto; null si falta o no es un número. */
    static Double num(Map<String, Object> o, String key) {
        Object v = o == null ? null : o.get(key);
        return v instanceof Double ? (Double) v : null;
    }

    /** Objeto anidado; null si falta o no es objeto. */
    @SuppressWarnings("unchecked")
    static Map<String, Object> obj(Map<String, Object> o, String key) {
        Object v = o == null ? null : o.get(key);
        return v instanceof Map ? (Map<String, Object>) v : null;
    }

    private IllegalArgumentException err(String m) {
        return new IllegalArgumentException("JSON inválido en la posición " + i + ": " + m);
    }

    private boolean peek(char c) {
        return i < s.length() && s.charAt(i) == c;
    }

    private void ws() {
        while (i < s.length() && Character.isWhitespace(s.charAt(i))) i++;
    }

    private Object value() {
        if (i >= s.length()) throw err("fin inesperado");
        switch (s.charAt(i)) {
            case '{': return object();
            case '[': return array();
            case '"': return string();
            case 't': literal("true"); return Boolean.TRUE;
            case 'f': literal("false"); return Boolean.FALSE;
            case 'n': literal("null"); return null;
            default: return number();
        }
    }

    private void literal(String w) {
        if (!s.startsWith(w, i)) throw err("se esperaba " + w);
        i += w.length();
    }

    private Map<String, Object> object() {
        if (++depth > MAX_DEPTH) throw err("anidamiento excesivo");
        Map<String, Object> m = new LinkedHashMap<>();
        i++;
        ws();
        if (peek('}')) {
            i++;
            depth--;
            return m;
        }
        while (true) {
            ws();
            if (!peek('"')) throw err("se esperaba una clave");
            String k = string();
            ws();
            if (!peek(':')) throw err("se esperaba ':'");
            i++;
            ws();
            m.put(k, value());
            ws();
            if (peek(',')) { i++; continue; }
            if (peek('}')) { i++; depth--; return m; }
            throw err("se esperaba ',' o '}'");
        }
    }

    private List<Object> array() {
        if (++depth > MAX_DEPTH) throw err("anidamiento excesivo");
        List<Object> l = new ArrayList<>();
        i++;
        ws();
        if (peek(']')) {
            i++;
            depth--;
            return l;
        }
        while (true) {
            ws();
            l.add(value());
            ws();
            if (peek(',')) { i++; continue; }
            if (peek(']')) { i++; depth--; return l; }
            throw err("se esperaba ',' o ']'");
        }
    }

    private String string() {
        StringBuilder sb = new StringBuilder();
        i++; // comilla de apertura
        while (true) {
            if (i >= s.length()) throw err("string sin cerrar");
            char c = s.charAt(i++);
            if (c == '"') return sb.toString();
            if (c != '\\') { sb.append(c); continue; }
            if (i >= s.length()) throw err("escape incompleto");
            char e = s.charAt(i++);
            switch (e) {
                case '"': sb.append('"'); break;
                case '\\': sb.append('\\'); break;
                case '/': sb.append('/'); break;
                case 'b': sb.append('\b'); break;
                case 'f': sb.append('\f'); break;
                case 'n': sb.append('\n'); break;
                case 'r': sb.append('\r'); break;
                case 't': sb.append('\t'); break;
                case 'u':
                    if (i + 4 > s.length()) throw err("\\u incompleto");
                    try {
                        sb.append((char) Integer.parseInt(s.substring(i, i + 4), 16));
                    } catch (NumberFormatException ex) {
                        throw err("\\u inválido");
                    }
                    i += 4;
                    break;
                default: throw err("escape desconocido \\" + e);
            }
        }
    }

    private Double number() {
        int start = i;
        while (i < s.length() && "+-0123456789.eE".indexOf(s.charAt(i)) >= 0) i++;
        if (start == i) throw err("valor inesperado");
        try {
            return Double.valueOf(s.substring(start, i));
        } catch (NumberFormatException ex) {
            throw err("número inválido");
        }
    }
}
