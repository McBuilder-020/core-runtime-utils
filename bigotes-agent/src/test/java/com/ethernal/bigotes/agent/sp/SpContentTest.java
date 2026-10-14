package com.ethernal.bigotes.agent.sp;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

class SpContentTest {
    @AfterEach
    void reset() {
        SpContent.resetForTests();
    }

    @Test
    void soloMinecraftYFabricQuedanVisibles() {
        assertTrue(SpContent.isVanillaNamespace("minecraft"));
        assertTrue(SpContent.isVanillaNamespace("c"));
        assertTrue(SpContent.isVanillaNamespace("fabric-item-group-api-v1"));
        assertFalse(SpContent.isVanillaNamespace("overcooked"));
        assertFalse(SpContent.isVanillaNamespace("ethernalcore"));
        assertFalse(SpContent.isVanillaNamespace("geckolib"));
    }

    @Test
    void lasClasesDeMinecraftNoSonDeMods() {
        assertTrue(SpContent.isVanillaClass("net.minecraft.class_3138$$Lambda/0x0000012345"));
        assertTrue(SpContent.isVanillaClass("com.mojang.brigadier.Command"));
        assertFalse(SpContent.isVanillaClass("net.studio.registry.ModCommands$$Lambda/0x01"));
    }

    /** Imita lo que el parche lee de un CommandNode de Brigadier. */
    public static final class FakeNode {
        private final Object command;
        private final Object redirect;
        private final List<Object> children = new ArrayList<>();

        FakeNode(Object command, Object redirect) {
            this.command = command;
            this.redirect = redirect;
        }

        public Object getCommand() {
            return command;
        }

        public Object getRedirect() {
            return redirect;
        }

        public Collection<Object> getChildren() {
            return children;
        }
    }

    @Test
    void unComandoDeModSeOcultaYTambienSuLiteralSinEjecutable() {
        Runnable modCommand = () -> {};   // lambda de esta clase: código "de un mod"
        FakeNode exec = new FakeNode(modCommand, null);
        assertTrue(SpContent.isHiddenCommand(exec));

        FakeNode literal = new FakeNode(null, null);
        literal.children.add(exec);
        assertTrue(SpContent.isHiddenCommand(literal));

        FakeNode alias = new FakeNode(null, literal);
        assertTrue(SpContent.isHiddenCommand(alias));
    }

    @Test
    void unNodoSinComandoNiHijosNoSeOculta() {
        assertFalse(SpContent.isHiddenCommand(new FakeNode(null, null)));
    }
}
