package com.ethernal.capes.agent;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Hace que la capa nativa (el ModelPart de capa que Minecraft ya dibuja solo) muestre una secuencia
 * de PNGs en vez de uno fijo, reescribiendo en caliente la textura GPU que Minecraft ya registro
 * para esa capa. No reemplaza nada del dibujo: Minecraft sigue siendo quien posiciona y renderiza
 * la capa, esto solo le cambia los pixeles que esta mostrando.
 *
 * Por que hace falta esto y no alcanza con el hook de authlib que ya existe: ese hook solo cambia
 * la URL que Minecraft ve UNA vez (y la cachea); Minecraft nunca vuelve a pedir la textura sola, asi
 * que una URL no puede animarse. Esto reescribe directamente la imagen ya subida a la GPU, en el
 * MISMO Identifier que Minecraft ya uso, usando solo API publica de Minecraft.
 *
 * NOMBRES DE CLASE/METODO: el primer intento uso FabricLoader.getMappingResolver() para traducir
 * nombres Yarn a los reales de runtime -- fallo en juego real con ClassNotFoundException, porque
 * una instalacion normal de Fabric (no un workspace de Gradle/Loom) no carga las tablas de mapeo
 * Yarn, solo reenvia el nombre tal cual. Por eso aca van los nombres INTERMEDIARY (el namespace que
 * SI existe siempre en runtime) escritos a mano, verificados uno por uno desensamblando con javap
 * el jar real intermediary de 1.21.1 (minecraft-merged-intermediary-1.21.1-...-v2.jar). SOLO
 * 1.21.1 por ahora -- otra version de Minecraft requiere rehacer esta tabla; si bootstrap() falla
 * (clase/metodo no encontrado), el jugador se queda viendo el primer frame fijo (ya aplicado por
 * CapeHook/AuthlibBridge antes de que esto se llame), igual que una capa estatica.
 *
 * MULTI-CAPA: varios jugadores pueden tener capas animadas DISTINTAS equipadas a la vez. Cada capa
 * tiene su propio Identifier (se deriva del hash de su URL, no del jugador), asi que cada una recibe
 * su propio hilo de animacion; si dos jugadores comparten la misma capa, comparten Identifier y el
 * mismo hilo los cubre a ambos (deduplicado por STARTED, no hace falta logica extra).
 */
final class CapeAnimator {
    /** Dedup por publicUrl del frame 0 -- evita arrancar dos veces la misma capa. */
    private static final ConcurrentHashMap<String, Boolean> STARTED = new ConcurrentHashMap<>();
    private static volatile CapeAnimator SHARED;

    private final Object minecraftClientInstance;
    private final Method getTextureManager;
    private final Method textureManagerGetTexture;
    private final Method abstractTextureGetGlId;
    private final Method textureUtilPrepareImage;
    private final Method nativeImageRead;
    private final Method nativeImageUpload;
    private final Method nativeImageClose;
    private final Method nativeImageGetWidth;
    private final Method nativeImageGetHeight;
    private final Method identifierOf;
    private final Method renderSystemIsOnRenderThread;
    private final Method renderSystemRecordRenderCall;
    private final Class<?> renderCallInterface;

    private CapeAnimator(Object minecraftClientInstance,
                          Method getTextureManager, Method textureManagerGetTexture, Method abstractTextureGetGlId,
                          Method textureUtilPrepareImage, Method nativeImageRead, Method nativeImageUpload, Method nativeImageClose,
                          Method nativeImageGetWidth, Method nativeImageGetHeight,
                          Method identifierOf, Method renderSystemIsOnRenderThread, Method renderSystemRecordRenderCall,
                          Class<?> renderCallInterface) {
        this.minecraftClientInstance = minecraftClientInstance;
        this.getTextureManager = getTextureManager;
        this.textureManagerGetTexture = textureManagerGetTexture;
        this.abstractTextureGetGlId = abstractTextureGetGlId;
        this.textureUtilPrepareImage = textureUtilPrepareImage;
        this.nativeImageRead = nativeImageRead;
        this.nativeImageUpload = nativeImageUpload;
        this.nativeImageClose = nativeImageClose;
        this.nativeImageGetWidth = nativeImageGetWidth;
        this.nativeImageGetHeight = nativeImageGetHeight;
        this.identifierOf = identifierOf;
        this.renderSystemIsOnRenderThread = renderSystemIsOnRenderThread;
        this.renderSystemRecordRenderCall = renderSystemRecordRenderCall;
        this.renderCallInterface = renderCallInterface;
    }

    /**
     * Punto de entrada real. Se llama desde CapeHook cuando la capa equipada (propia o de otro
     * jugador) es kind=animated. Idempotente: si ya esta animando (o arrancando) esta misma capa,
     * no hace nada. Nunca bloquea el hilo llamador (todo el trabajo pesado va a un hilo propio).
     */
    static void ensureAnimating(ClassLoader authlibLoader, CapeInfo cape) {
        String frame0Url = cape.publicUrl();
        if (STARTED.putIfAbsent(frame0Url, Boolean.TRUE) != null) return;
        Thread t = new Thread(() -> setup(authlibLoader, cape), "ethernal-cape-animator-setup-" + cape.capeId());
        t.setDaemon(true);
        t.start();
    }

    private static void setup(ClassLoader authlibLoader, CapeInfo cape) {
        try {
            List<byte[]> frames = downloadFrames(cape);
            if (frames.isEmpty()) {
                AgentLog.error("[cape-animator] " + cape.capeId() + ": no se pudo descargar ningun frame", null);
                return;
            }
            AgentLog.info("[cape-animator] " + cape.capeId() + ": " + frames.size() + "/" + cape.frameCount()
                + " frames descargados");
            CapeAnimator animator = getOrBootstrap(authlibLoader);
            animator.start(cape.capeId(), animator.predictIdentifiers(authlibLoader, cape.publicUrl()), frames, 33);
        } catch (Throwable t) {
            AgentLog.error("[cape-animator] " + cape.capeId() + ": no se pudo arrancar", t);
        }
    }

    /**
     * Descarga cada frame por HTTP (mismo patron que CapeApi pero para bytes de imagen, no JSON).
     * Si un frame falla a mitad de la secuencia, se corta ahi y se anima con los que si llegaron
     * (nunca menos de 1, el frame 0 ya se intento primero) en vez de descartar todo el intento.
     */
    private static List<byte[]> downloadFrames(CapeInfo cape) {
        List<byte[]> frames = new ArrayList<>();
        String frame0Url = cape.publicUrl();
        Integer frameCount = cape.frameCount();
        int total = frameCount == null ? 1 : frameCount;
        for (int i = 0; i < total; i++) {
            byte[] data = downloadBytes(deriveFrameUrl(frame0Url, i));
            if (data == null) break;
            frames.add(data);
        }
        return frames;
    }

    /** capes/<id>/frame-<sha12>-0000.png -> ...-0007.png (ver buildCapeFrameR2Key en el server). */
    private static String deriveFrameUrl(String frame0Url, int index) {
        if (index == 0) return frame0Url;
        String idx = String.format(Locale.ROOT, "%04d", index);
        return frame0Url.replace("-0000.", "-" + idx + ".");
    }

    private static byte[] downloadBytes(String urlStr) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(urlStr).openConnection();
            c.setConnectTimeout(6_000);
            c.setReadTimeout(8_000);
            c.setRequestProperty("User-Agent", "EthernalCapeAgent/1.0 (+https://ethernalstudios.com)");
            c.setInstanceFollowRedirects(true);
            if (c.getResponseCode() != 200) return null;
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
                return out.toByteArray();
            }
        } catch (Exception e) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private static CapeAnimator getOrBootstrap(ClassLoader seed) throws ReflectiveOperationException {
        CapeAnimator cached = SHARED;
        if (cached != null) return cached;
        synchronized (CapeAnimator.class) {
            if (SHARED == null) SHARED = bootstrap(seed);
            return SHARED;
        }
    }

    // Nombres intermediary de 1.21.1, verificados con javap contra minecraft-merged-intermediary
    // (ver javadoc de la clase). TextureUtil y RenderSystem no estan ofuscados (blaze3d no es parte
    // del jar remapeado) asi que sus nombres de clase Y de metodo quedan igual en cualquier namespace.
    private static final String MINECRAFT_CLIENT = "net.minecraft.class_310";
    private static final String TEXTURE_MANAGER = "net.minecraft.class_1060";
    private static final String ABSTRACT_TEXTURE = "net.minecraft.class_1044";
    private static final String NATIVE_IMAGE = "net.minecraft.class_1011";
    private static final String IDENTIFIER = "net.minecraft.class_2960";
    private static final String TEXTURE_UTIL = "com.mojang.blaze3d.platform.TextureUtil";
    private static final String RENDER_SYSTEM = "com.mojang.blaze3d.systems.RenderSystem";
    private static final String RENDER_CALL = "net.minecraft.class_4573";

    private static CapeAnimator bootstrap(ClassLoader gl) throws ReflectiveOperationException {
        Class<?> minecraftClientClass = Class.forName(MINECRAFT_CLIENT, false, gl);
        Class<?> textureManagerClass = Class.forName(TEXTURE_MANAGER, false, gl);
        Class<?> abstractTextureClass = Class.forName(ABSTRACT_TEXTURE, false, gl);
        Class<?> textureUtilClass = Class.forName(TEXTURE_UTIL, false, gl);
        Class<?> nativeImageClass = Class.forName(NATIVE_IMAGE, false, gl);
        Class<?> identifierClass = Class.forName(IDENTIFIER, false, gl);
        Class<?> renderSystemClass = Class.forName(RENDER_SYSTEM, false, gl);
        Class<?> renderCallClass = Class.forName(RENDER_CALL, false, gl);

        Method getInstance = minecraftClientClass.getMethod("method_1551");
        Object mcInstance = getInstance.invoke(null);
        if (mcInstance == null) throw new IllegalStateException("MinecraftClient.getInstance() devolvio null -- el juego no arranco todavia");

        Method getTextureManager = minecraftClientClass.getMethod("method_1531");
        Method textureManagerGetTexture = textureManagerClass.getMethod("method_4619", identifierClass);
        Method abstractTextureGetGlId = abstractTextureClass.getMethod("method_4624");
        Method textureUtilPrepareImage = textureUtilClass.getMethod("prepareImage", int.class, int.class, int.class);
        Method nativeImageRead = nativeImageClass.getMethod("method_4309", java.io.InputStream.class);
        Method nativeImageUpload = nativeImageClass.getMethod("method_4301", int.class, int.class, int.class, boolean.class);
        Method nativeImageClose = nativeImageClass.getMethod("close");
        Method nativeImageGetWidth = nativeImageClass.getMethod("method_4307");
        Method nativeImageGetHeight = nativeImageClass.getMethod("method_4323");
        Method identifierOf = identifierClass.getMethod("method_60655", String.class, String.class);
        Method renderSystemIsOnRenderThread = renderSystemClass.getMethod("isOnRenderThread");
        Method renderSystemRecordRenderCall = renderSystemClass.getMethod("recordRenderCall", renderCallClass);

        return new CapeAnimator(mcInstance, getTextureManager, textureManagerGetTexture, abstractTextureGetGlId,
            textureUtilPrepareImage, nativeImageRead, nativeImageUpload, nativeImageClose, nativeImageGetWidth, nativeImageGetHeight,
            identifierOf, renderSystemIsOnRenderThread, renderSystemRecordRenderCall, renderCallClass);
    }

    /** Directorios con los que Minecraft registra las texturas de capa y de elytra (ver predictIdentifiers). */
    private static final String[] TEXTURE_DIRS = {"capes", "elytra"};

    /**
     * Replica lo que PlayerSkinProvider.FileCache hace para derivar el Identifier que Minecraft
     * registra para una textura de perfil: sha1(Guava hashUnencodedChars) del hash de la textura
     * (= MinecraftProfileTexture.getHash(), que a su vez es el nombre de archivo de la URL SIN
     * extension -- verificado desensamblando authlib real, no es una suposicion), prefijado con un
     * directorio segun el TIPO de textura. Ese switch (class_1071$class_8687.method_52871 en
     * intermediary 1.21.1, verificado con javap) usa "skins" / "capes" / "elytra": la capa y la
     * elytra son texturas de GPU DISTINTAS aunque el agente les ponga la misma URL, asi que hay que
     * reescribir las dos -- si no, en modo elytra el jugador se queda viendo el primer frame fijo.
     * Guava se resuelve por nombre real (no ofuscado: es una libreria de terceros, igual que
     * authlib, Mojang/Fabric no tocan el bytecode de dependencias externas).
     */
    private List<Object> predictIdentifiers(ClassLoader gl, String url) throws Exception {
        String path = new java.net.URL(url).getPath();
        String lastSegment = path.substring(path.lastIndexOf('/') + 1);
        int dot = lastSegment.lastIndexOf('.');
        String hash = dot > 0 ? lastSegment.substring(0, dot) : lastSegment;

        Class<?> hashingClass = Class.forName("com.google.common.hash.Hashing", false, gl);
        Class<?> hashFunctionClass = Class.forName("com.google.common.hash.HashFunction", false, gl);
        Class<?> hashCodeClass = Class.forName("com.google.common.hash.HashCode", false, gl);
        Object hashFunction = hashingClass.getMethod("sha1").invoke(null);
        Object hashCode = hashFunctionClass.getMethod("hashUnencodedChars", CharSequence.class).invoke(hashFunction, hash);
        String sha1Hex = (String) hashCodeClass.getMethod("toString").invoke(hashCode);

        List<Object> identifiers = new ArrayList<>();
        for (String dir : TEXTURE_DIRS) identifiers.add(identifierOf.invoke(null, "minecraft", dir + "/" + sha1Hex));
        return identifiers;
    }

    /**
     * Arranca el hilo que cicla los frames para ESTA capa. No espera a que la descarga inicial de
     * Minecraft termine: cada swap re-resuelve el AbstractTexture actual desde TextureManager (no
     * se cachea entre frames), asi que si el registro real de Minecraft llega DESPUES de que esto ya
     * empezo a escribir sobre un placeholder, el siguiente frame (como mucho 33ms despues) ya escribe
     * sobre el objeto correcto solo -- no hace falta esperar ni sondear nada antes de arrancar.
     */
    private void start(String capeId, List<Object> identifiers, List<byte[]> frames, int frameDelayMs) {
        Thread loop = new Thread(() -> {
            int i = 0;
            boolean failedOnce = false;
            while (!failedOnce) {
                try {
                    swapToFrame(identifiers, frames.get(i % frames.size()));
                    i++;
                    Thread.sleep(frameDelayMs);
                } catch (Throwable t) {
                    AgentLog.error("[cape-animator] " + capeId + ": loop de animacion detenido tras error", t);
                    failedOnce = true;
                }
            }
        }, "ethernal-cape-animator-loop-" + capeId);
        loop.setDaemon(true);
        loop.start();
        AgentLog.info("[cape-animator] " + capeId + ": animando " + frames.size() + " frames sobre " + identifiers);
    }

    /** Errores de subida ya registrados: un fallo persistente se repetiria cada 33 ms. */
    private final java.util.concurrent.atomic.AtomicInteger uploadErrorsLogged = new java.util.concurrent.atomic.AtomicInteger();

    private void swapToFrame(List<Object> identifiers, byte[] pngBytes) throws Exception {
        Object onRenderThread = renderSystemIsOnRenderThread.invoke(null);
        Runnable task = () -> {
            for (Object identifier : identifiers) uploadFrame(identifier, pngBytes);
        };
        if (Boolean.TRUE.equals(onRenderThread)) {
            task.run();
        } else {
            Object renderCall = Proxy.newProxyInstance(renderCallInterface.getClassLoader(),
                new Class<?>[]{renderCallInterface}, (InvocationHandler) (proxy, method, args) -> {
                    task.run();
                    return null;
                });
            renderSystemRecordRenderCall.invoke(null, renderCall);
        }
    }

    /** Sube un frame a UNA textura. Cada identifier es independiente: un fallo aca no afecta al otro. */
    private void uploadFrame(Object identifier, byte[] pngBytes) {
        Object nativeImage = null;
        boolean uploaded = false;
        try {
            nativeImage = nativeImageRead.invoke(null, new ByteArrayInputStream(pngBytes));
            Object textureManager = getTextureManager.invoke(minecraftClientInstance);
            Object abstractTexture = textureManagerGetTexture.invoke(textureManager, identifier);
            int glId = (int) abstractTextureGetGlId.invoke(abstractTexture);
            int width = (int) nativeImageGetWidth.invoke(nativeImage);
            int height = (int) nativeImageGetHeight.invoke(nativeImage);
            textureUtilPrepareImage.invoke(null, glId, width, height);
            // upload(level, offsetX, offsetY, close=true) -- cierra el NativeImage solo, igual que
            // PlayerSkinTexture.uploadTexture en vanilla.
            nativeImageUpload.invoke(nativeImage, 0, 0, 0, true);
            uploaded = true;
        } catch (Throwable t) {
            if (uploadErrorsLogged.getAndIncrement() < 5) AgentLog.error("[cape-animator] fallo subiendo un frame a " + identifier, t);
        } finally {
            // si fallo ANTES de upload(..., close=true), el NativeImage nunca se cerro -- evita
            // fugar memoria nativa en cada frame que falle.
            if (!uploaded && nativeImage != null) {
                try {
                    nativeImageClose.invoke(nativeImage);
                } catch (Throwable ignored) {
                    // mejor esfuerzo; ya se registro el error principal arriba
                }
            }
        }
    }
}
