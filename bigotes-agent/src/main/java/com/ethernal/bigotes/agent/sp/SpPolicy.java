package com.ethernal.bigotes.agent.sp;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * Política de singleplayer: la escribe el launcher (que la consulta al API) en la carpeta de estado de
 * la instancia y este agente la lee y la aplica en vivo.
 *
 * Formato: {@code {"v":1,"rev":123,"block":true,"mods":false,"inst":"id","mac":"hex"}}. El MAC es
 * HMAC-SHA256 con una clave aleatoria POR LANZAMIENTO que el launcher le pasa a la JVM; sin ella no se
 * puede fabricar un archivo válido, y {@code rev} solo sube, así que tampoco sirve reponer uno viejo.
 * Un archivo inválido se ignora: la política vigente no se relaja nunca por un archivo roto.
 */
final class SpPolicy {
    static final String FILE_NAME = "sp-policy.json";

    private static final Pattern REV = Pattern.compile("\"rev\"\\s*:\\s*(\\d+)");
    private static final Pattern BLOCK = Pattern.compile("\"block\"\\s*:\\s*(true|false)");
    private static final Pattern MODS = Pattern.compile("\"mods\"\\s*:\\s*(true|false)");
    private static final Pattern INST = Pattern.compile("\"inst\"\\s*:\\s*\"([^\"]*)\"");
    private static final Pattern MAC = Pattern.compile("\"mac\"\\s*:\\s*\"([0-9a-fA-F]+)\"");

    private final File file;
    private final byte[] key;
    private final String instance;
    private long lastModified = -1;
    private long lastLength = -1;
    private long rev = -1;

    SpPolicy(File stateDir, byte[] key, String instance) {
        this.file = new File(stateDir, FILE_NAME);
        this.key = key;
        this.instance = instance == null ? "" : instance;
    }

    /** Lee y aplica el archivo si cambió. Devuelve true si se aplicó una política nueva. */
    boolean poll() {
        try {
            if (!file.isFile()) return false;
            long mod = file.lastModified();
            long len = file.length();
            if (mod == lastModified && len == lastLength) return false;
            lastModified = mod;
            lastLength = len;
            String text = new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
            Parsed p = parse(text, key, instance);
            if (p == null) {
                SpLog.log("sp-policy.json inválido o con firma incorrecta: se ignora");
                return false;
            }
            if (p.rev <= rev) return false;
            rev = p.rev;
            SpGuard.applyPolicy(p.block, p.mods);
            return true;
        } catch (Throwable t) {
            // el archivo puede estar a medio escribir; se reintenta en el siguiente ciclo
            lastModified = -1;
            return false;
        }
    }

    // ------------------------------------------------------------------ formato (también lo usan las pruebas)

    static final class Parsed {
        final long rev;
        final boolean block;
        final boolean mods;

        Parsed(long rev, boolean block, boolean mods) {
            this.rev = rev;
            this.block = block;
            this.mods = mods;
        }
    }

    static Parsed parse(String text, byte[] key, String expectedInstance) {
        Matcher mRev = REV.matcher(text);
        Matcher mBlock = BLOCK.matcher(text);
        Matcher mMods = MODS.matcher(text);
        Matcher mInst = INST.matcher(text);
        Matcher mMac = MAC.matcher(text);
        if (!mRev.find() || !mBlock.find() || !mMods.find() || !mInst.find() || !mMac.find()) return null;
        long rev;
        try {
            rev = Long.parseLong(mRev.group(1));
        } catch (NumberFormatException e) {
            return null;
        }
        boolean block = Boolean.parseBoolean(mBlock.group(1));
        boolean mods = Boolean.parseBoolean(mMods.group(1));
        String inst = mInst.group(1);
        if (!inst.equals(expectedInstance)) return null;
        byte[] expected = sign(key, canonical(rev, block, mods, inst));
        byte[] given = fromHex(mMac.group(1));
        if (expected == null || given == null || !MessageDigest.isEqual(expected, given)) return null;
        return new Parsed(rev, block, mods);
    }

    static String canonical(long rev, boolean block, boolean mods, String inst) {
        return "v=1;rev=" + rev + ";block=" + (block ? 1 : 0) + ";mods=" + (mods ? 1 : 0) + ";inst=" + inst;
    }

    static byte[] sign(byte[] key, String data) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac.doFinal(data.getBytes(StandardCharsets.UTF_8));
        } catch (Throwable t) {
            return null;
        }
    }

    static byte[] fromHex(String hex) {
        if (hex == null || hex.length() % 2 != 0) return null;
        byte[] out = new byte[hex.length() / 2];
        for (int i = 0; i < out.length; i++) {
            int hi = Character.digit(hex.charAt(2 * i), 16);
            int lo = Character.digit(hex.charAt(2 * i + 1), 16);
            if (hi < 0 || lo < 0) return null;
            out[i] = (byte) ((hi << 4) | lo);
        }
        return out;
    }
}
