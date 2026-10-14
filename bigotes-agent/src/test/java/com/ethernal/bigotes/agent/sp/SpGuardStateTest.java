package com.ethernal.bigotes.agent.sp;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Máquina de estados del armado temprano (modo estricto) y del modo fijado al entrar. */
class SpGuardStateTest {
    @BeforeEach
    @AfterEach
    void reset() {
        SpGuard.resetForTests();
        SpContent.resetForTests();
    }

    @Test
    void laCargaArmadaYaEsVanillaAntesDeQueArranqueElServidor() {
        SpGuard.applyPolicy(false, true);
        assertFalse(SpGuard.vanilla());
        SpGuard.armLoadingForTests(true);
        assertTrue(SpGuard.vanilla(), "los datos se cargan con los mods ya apagados");
        assertTrue(SpGuard.strict());
        assertTrue(SpGuard.strip());
    }

    @Test
    void elDisconnectInternoDeStartIntegratedServerNoDesarmaLaCarga() {
        SpGuard.applyPolicy(false, true);
        SpGuard.armLoadingForTests(true);
        SpGuard.beforeStart(null, new Object());      // pone "starting"
        SpGuard.afterStop();                          // el disconnect() interno del propio arranque
        assertTrue(SpGuard.vanilla(), "no se cierra lo que aún no ha empezado");
        assertTrue(SpGuard.strict());
        SpGuard.started();
        assertTrue(SpGuard.isSp());
        assertFalse(SpGuard.isLoadingForTests());
        assertTrue(SpGuard.vanilla());
        assertTrue(SpGuard.strict(), "started hereda el modo estricto");
        SpGuard.afterStop();                          // salir del mundo
        assertFalse(SpGuard.vanilla());
        assertFalse(SpGuard.strict());
        assertFalse(SpGuard.strip());
    }

    @Test
    void unaCargaArmadaQueSeCancelaSeDesarmaAlVolverAlTitulo() {
        SpGuard.applyPolicy(false, true);
        SpGuard.armLoadingForTests(true);
        SpGuard.afterStop();                          // el jugador vuelve atrás sin que arranque el servidor
        assertFalse(SpGuard.vanilla());
        assertFalse(SpGuard.strict());
    }

    @Test
    void apagarLosModsConElMundoYaAbiertoEsSoloNivelUnoNiQuitaNiEsEstricto() {
        SpGuard.applyPolicy(false, false);
        SpGuard.beforeStart(null, new Object());
        SpGuard.started();
        assertFalse(SpGuard.vanilla());
        SpGuard.applyPolicy(false, true);
        assertTrue(SpGuard.vanilla(), "ocultar es inmediato");
        assertFalse(SpGuard.strict(), "los datos y eventos de mods no se pueden quitar a mitad de mundo");
        assertFalse(SpGuard.strip(), "y sin la copia previa no se quita nada del mundo");
    }

    @Test
    void elModoSeFijaAlEntrarYReactivarLosModsEsperaALaSalida() {
        SpGuard.applyPolicy(false, true);
        SpGuard.armLoadingForTests(true);
        SpGuard.beforeStart(null, new Object());
        SpGuard.started();
        SpGuard.applyPolicy(false, false);            // el admin reactiva los mods con el mundo abierto
        assertTrue(SpGuard.vanilla());
        assertTrue(SpGuard.strict(), "siguen apagados hasta salir de este mundo");
        SpGuard.afterStop();
        assertFalse(SpGuard.vanilla());
    }

    @Test
    void conElSingleplayerBloqueadoNoSeArmaNada() {
        SpGuard.applyPolicy(true, true);
        SpGuard.onSession(new Object());
        assertFalse(SpGuard.vanilla());
        assertFalse(SpGuard.strict());
    }
}
