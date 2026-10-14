package com.ethernal.bigotes.agent;

import java.io.File;
import java.io.FileWriter;
import java.io.IOException;
import java.lang.instrument.Instrumentation;
import java.security.CodeSource;
import java.security.ProtectionDomain;
import java.util.IdentityHashMap;
import java.util.Map;

/**
 * Ethernal Guardian — agente in-JVM (FASE 2: detección + enforce).
 *
 * Se carga con -javaagent en el arranque de la JVM del juego (lo inyecta el
 * launcher, junto a -XX:+DisableAttachMechanism). Corre DENTRO del JVM, así que
 * ve los ClassLoaders del cheat directamente — algo que el Guardian C++ no puede
 * desde fuera contra un agente Java inyectado nativamente (DoomsDay & co. entran
 * por CreateRemoteThread+JNI, bypaseando la Attach API y el flag).
 *
 * Detección (basada en la huella REAL capturada de DoomsDay en Fase 1):
 *   DoomsDay carga TODAS sus clases bajo un ClassLoader propio ofuscado
 *   (p.ej. "pe.33pldlajnay5e") que define las clases EN MEMORIA (CodeSource
 *   nulo). Los ClassLoaders legítimos son los del JDK (jdk.internal.loader.*,
 *   bootstrap) y los de Fabric (net.fabricmc.*). Un ClassLoader = inyección si
 *   su cadena de definición NO está respaldada por el ecosistema Y está definido
 *   en memoria / fuera de él. Es resistente a versiones: no depende del nombre
 *   exacto del paquete del cheat, sino del patrón estructural.
 *
 *   Anti-spoof (hardening): la confianza NO se decide por el nombre del loader
 *   —que el cheat controla y puede renombrar a "net.fabricmc.X" para colarse por
 *   la allowlist— sino verificando que la clase del loader, y la del loader que
 *   la definió, y así hasta el bootstrap, tengan TODAS un nombre del ecosistema
 *   (isTrustedLoaderChain). Un loader spoofeado se rompe en el primer eslabón: su
 *   clase falsa fue definida por el loader real del cheat, cuyo nombre no está en
 *   la allowlist. Esto generaliza la detección a CUALQUIER cheat que se inyecte
 *   como DoomsDay (loader propio en memoria), no sólo a DoomsDay. Queda un único
 *   vector avanzado sin enforce —JNI DefineClass directo dentro del App/Knot
 *   loader—; ése se registra report-only para capturar su huella antes de
 *   promoverlo, igual que se hizo con DoomsDay en Fase 1.
 *
 * Enforce: al confirmar (un ClassLoader inyectado con >= MIN_CLASSES clases),
 *   Runtime.halt() mata el JVM de inmediato — el cheat muere con la sesión. halt
 *   no corre shutdown hooks ni puede cancelarse, así que el cheat no lo evita.
 *
 * FP-safety: un mod legítimo carga vía Knot (allowlisted) o, si trae su propio
 *   ClassLoader, éste viene de un jar REAL (CodeSource no nulo de nuestro
 *   ecosistema) — nunca definido en memoria con nombre ajeno. Además exigimos
 *   MIN_CLASSES clases bajo el loader sospechoso para no reaccionar a una clase
 *   generada suelta. Todo el trabajo va en un daemon thread con try/catch total:
 *   ante cualquier duda interna, NO mata.
 */
public final class Agent {

    private static volatile Instrumentation INST;
    // Marcador que el launcher lee tras la salida de MC para reportar el ban al
    // server (POST /anticheat/report). El token Mojang vive en el launcher, NO
    // acá — así el cheat (que comparte este JVM) nunca lo ve.
    private static volatile File MARKER;
    private static final long INTERVAL_MS = 1000L;
    // Mínimo de clases bajo un ClassLoader ajeno para confirmar cheat (DoomsDay
    // carga decenas). Evita reaccionar a una clase generada aislada.
    private static final int MIN_CLASSES = 3;

    // ClassLoaders legítimos: prefijos del nombre de SU clase.
    private static final String[] LEGIT_LOADER_PREFIXES = {
        "jdk.internal.loader.",      // App/Platform ClassLoader
        "java.",                     // java.* (URLClassLoader del JDK, etc.)
        "javax.",
        "sun.",
        "com.sun.",
        "net.fabricmc.",             // KnotClassLoader y el mundo Fabric
        "org.spongepowered.",        // Mixin
        "com.ethernal.",             // nosotros mismos
    };

    public static void premain(String agentArgs, Instrumentation inst) {
        start(inst, agentArgs);
    }

    public static void agentmain(String agentArgs, Instrumentation inst) {
        start(inst, agentArgs);
    }

    private static synchronized void start(Instrumentation inst, String agentArgs) {
        if (INST != null) return;
        INST = inst;
        File base = resolveBaseDir(agentArgs);
        final File log = new File(base, "bigotes-agent.log");
        MARKER = new File(base, ".guardian-detection");
        // Limpiar cualquier marcador viejo: solo debe existir si ESTA sesión
        // detecta algo, para que el launcher no reporte un ban en falso.
        try { if (MARKER.exists()) MARKER.delete(); } catch (Throwable ignored) {}
        Thread t = new Thread(() -> loop(log), "eth-bigotes-agent");
        t.setDaemon(true);
        t.setPriority(Thread.MIN_PRIORITY);
        t.start();
        write(log, "=== eth-bigotes-agent FASE2 enforce arrancado · jdk="
                + System.getProperty("java.version") + " ===");
        // Control de singleplayer (bloquear mundos locales / apagar mods): solo actúa si el launcher pasó
        // la clave de política; ver sp/SpLauncher. Nunca debe impedir el arranque del juego.
        try {
            com.ethernal.bigotes.agent.sp.SpLauncher.install(inst, base);
        } catch (Throwable ignored) {
        }
    }

    /** El launcher pasa el dir de la instancia como agent arg. Fallback: APPDATA. */
    private static File resolveBaseDir(String agentArgs) {
        if (agentArgs != null && !agentArgs.isBlank()) {
            File f = new File(agentArgs.trim());
            // compat: si pasaron un archivo .log, usamos su carpeta.
            if (!f.isDirectory() && f.getName().toLowerCase().endsWith(".log")) {
                File p = f.getParentFile();
                if (p != null) return p;
            }
            return f;
        }
        String appdata = System.getenv("APPDATA");
        return (appdata != null && !appdata.isBlank())
                ? new File(appdata, ".ethernalclient")
                : new File(System.getProperty("user.home"));
    }

    private static void loop(File log) {
        while (true) {
            try {
                scan(log);
            } catch (Throwable ignored) {
                // nunca propagar: un fallo del agente jamás debe tumbar el juego
            }
            try {
                Thread.sleep(INTERVAL_MS);
            } catch (InterruptedException ie) {
                return;
            }
        }
    }

    private static void scan(File log) {
        Instrumentation inst = INST;
        if (inst == null) return;

        Class<?>[] all = inst.getAllLoadedClasses();
        // Agrupar por ClassLoader NO confiable: contar clases + guardar una de
        // ejemplo. La confianza se valida por cadena de definición, no por nombre
        // (isTrustedLoaderChain), así que un loader que renombra su clase para
        // parecer del ecosistema NO se exime.
        Map<ClassLoader, int[]> counts = new IdentityHashMap<>();
        Map<ClassLoader, String> sample = new IdentityHashMap<>();
        Map<ClassLoader, Boolean> trustCache = new IdentityHashMap<>();

        for (Class<?> c : all) {
            ClassLoader cl;
            try {
                cl = c.getClassLoader();
            } catch (Throwable t) {
                continue;
            }
            if (cl == null) continue;             // bootstrap = JDK, legítimo
            Boolean trusted = trustCache.get(cl);
            if (trusted == null) {
                trusted = isTrustedLoaderChain(cl);
                trustCache.put(cl, trusted);
            }
            if (trusted) {
                maybeLogInMemoryInTrusted(log, c);   // telemetría report-only
                continue;
            }
            counts.computeIfAbsent(cl, k -> new int[1])[0]++;
            sample.putIfAbsent(cl, c.getName());
        }

        for (Map.Entry<ClassLoader, int[]> e : counts.entrySet()) {
            ClassLoader cl = e.getKey();
            int n = e.getValue()[0];
            if (n < MIN_CLASSES) continue;
            if (!loaderIsInjected(cl)) continue;   // viene de un jar legítimo → no

            String clName = cl.getClass().getName();
            // Marcador para que el launcher reporte el ban tras la salida de MC.
            writeMarker("classloader=" + clName + ";clases=" + n
                    + ";ejemplo=" + sample.get(cl) + ";at=" + System.currentTimeMillis());
            write(log, "DETECTED inyeccion in-JVM · classloader=" + clName
                    + " · clases=" + n + " · ejemplo=" + sample.get(cl)
                    + " · -> Runtime.halt()");
            // Pequeña gracia para vaciar log + marcador a disco antes de matar.
            try { Thread.sleep(200L); } catch (InterruptedException ignored) {}
            Runtime.getRuntime().halt(0xDEADCED);
        }
    }

    /** true si el NOMBRE de la clase del loader empieza por un prefijo legítimo. */
    private static boolean nameAllowlisted(ClassLoader cl) {
        String n = cl.getClass().getName();
        for (String p : LEGIT_LOADER_PREFIXES) {
            if (n.startsWith(p)) return true;
        }
        return false;
    }

    /**
     * true sólo si cl es del ecosistema de forma VERIFICABLE: la clase del loader,
     * y la del loader que la definió, y así sucesivamente, tienen TODAS un nombre
     * allowlisted hasta tocar el bootstrap (definer == null). Cierra el spoof de
     * nombre —la evasión más barata—: un loader que se hace llamar
     * "net.fabricmc.Fake" pero fue definido por el loader real del cheat rompe la
     * cadena en ese eslabón (nombre real fuera de la allowlist) y NO se considera
     * confiable. Acotado en profundidad por si un cheat fabrica una cadena larga.
     */
    private static boolean isTrustedLoaderChain(ClassLoader cl) {
        ClassLoader cur = cl;
        for (int depth = 0; depth < 32 && cur != null; depth++) {
            if (!nameAllowlisted(cur)) return false;   // nombre real fuera del ecosistema
            ClassLoader definer;
            try {
                definer = cur.getClass().getClassLoader();
            } catch (Throwable t) {
                return false;
            }
            if (definer == null) return true;          // tocó el bootstrap → cadena íntegra
            if (definer == cur) return false;          // auto-referencia → no confiar
            cur = definer;
        }
        return false;  // cadena demasiado profunda / sin fondo → no confiar
    }

    // Clases ya registradas por telemetría: evita re-loguear y re-inspeccionar la
    // misma clase en cada scan (1s). Crece una vez por clase nueva, no por scan.
    private static final java.util.Set<String> TELEMETRY_SEEN =
            java.util.concurrent.ConcurrentHashMap.newKeySet();

    /**
     * Report-only (NO mata): registra una vez una clase definida DENTRO de un
     * loader confiable pero sin CodeSource y con nombre no-JDK/no-sintético. Es la
     * huella del único vector avanzado que queda: el cheat usa JNI DefineClass para
     * inyectar su clase en el App/Knot loader (que sí es confiable), evadiendo la
     * detección por loader ajeno. No enforce: demasiados FP (lambdas, proxies y
     * clases generadas por libs legítimas también van sin CodeSource). Sólo deja
     * rastro en el log para capturar la huella real y luego promover a enforce.
     */
    private static void maybeLogInMemoryInTrusted(File log, Class<?> c) {
        try {
            String name = c.getName();
            if (looksSynthetic(name)) return;
            if (c.isHidden() || c.isArray() || c.isPrimitive() || c.isSynthetic()) return;
            ProtectionDomain pd = c.getProtectionDomain();
            CodeSource cs = (pd == null) ? null : pd.getCodeSource();
            if (cs != null && cs.getLocation() != null) return;  // tiene origen → ok
            if (!TELEMETRY_SEEN.add(name)) return;               // ya registrada
            ClassLoader cl = c.getClassLoader();
            write(log, "TELEMETRY in-memory-en-loader-confiable · clase=" + name
                    + " · loader=" + (cl == null ? "bootstrap" : cl.getClass().getName())
                    + " (report-only, sin enforce)");
        } catch (Throwable ignored) {
            // la telemetría jamás debe afectar el juego
        }
    }

    /** Nombres de clases generadas por la propia JVM / libs legítimas. */
    private static boolean looksSynthetic(String n) {
        return n.startsWith("java.")
            || n.startsWith("javax.")
            || n.startsWith("jdk.")
            || n.startsWith("sun.")
            || n.startsWith("com.sun.")
            || n.startsWith("net.fabricmc.")
            || n.startsWith("org.spongepowered.")
            || n.startsWith("com.ethernal.")
            || n.contains("$$Lambda")
            || n.contains("$Proxy")
            || n.contains("$$")                  // ByteBuddy / CGLIB / Mixin synthetics
            || n.contains("GeneratedConstructorAccessor")
            || n.contains("GeneratedMethodAccessor")
            || n.contains("GeneratedSerializationConstructorAccessor")
            || n.contains("/");                  // forma interna de hidden classes
    }

    /**
     * true si el ClassLoader ajeno está "inyectado": definido en memoria
     * (CodeSource nulo) o cargado desde fuera de nuestro ecosistema. Un mod
     * legítimo con ClassLoader propio vendría de un jar REAL bajo
     * .ethernalclient/fabric/.runtime → CodeSource no nulo y conocido → false.
     */
    private static boolean loaderIsInjected(ClassLoader cl) {
        try {
            ProtectionDomain pd = cl.getClass().getProtectionDomain();
            CodeSource cs = (pd == null) ? null : pd.getCodeSource();
            if (cs == null || cs.getLocation() == null) return true;  // en memoria
            return isOutsideEcosystem(cs.getLocation().toString());
        } catch (Throwable t) {
            return true;  // si no podemos inspeccionarlo, es sospechoso
        }
    }

    /** true si la location NO pertenece al ecosistema Ethernal/Minecraft/JDK. */
    private static boolean isOutsideEcosystem(String loc) {
        String l = loc.toLowerCase();
        if (l.contains(".ethernalclient")) return false;
        if (l.contains(".runtime")) return false;
        if (l.contains("fabric")) return false;
        if (l.startsWith("ethernal:")) return false;
        if (l.contains("/libraries/") || l.contains("\\libraries\\")) return false;
        if (l.contains("minecraft")) return false;
        if (l.contains("eclipse adoptium") || l.contains("jdk-21")) return false;
        // Auto-exclusión: el agente no debe detectarse a sí mismo como inyección.
        // Se aceptan AMBOS nombres del jar (el del rebrand y el histórico): si
        // aquí quedara solo uno y se desplegara el otro, el agente se marcaría a
        // sí mismo como "fuera del ecosistema" y banearía a todos los jugadores.
        if (l.contains("bigotes-agent") || l.contains("guardian-agent")) return false;
        return true;
    }

    /** Escribe (sobrescribe) el marcador one-shot que el launcher lee post-exit. */
    private static void writeMarker(String content) {
        File m = MARKER;
        if (m == null) return;
        try {
            File parent = m.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            try (FileWriter w = new FileWriter(m, false)) {
                w.write(content);
            }
        } catch (IOException ignored) {
            // silencio — el halt protege igual aunque el ban no se reporte
        }
    }

    private static synchronized void write(File log, String msg) {
        try {
            File parent = log.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            try (FileWriter w = new FileWriter(log, true)) {
                w.write(msg);
                w.write(System.lineSeparator());
            }
        } catch (IOException ignored) {
            // silencio
        }
    }

    private Agent() {}
}
