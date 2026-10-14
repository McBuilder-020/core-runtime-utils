Aquí el CI copia ethernal-cape-agent.jar (agente de capas).
Para desarrollo local:
  cd ethernal-cape-agent
  ./gradlew shadowJar
  cp build/libs/ethernal-cape-agent.jar ../ethernal-client/src-tauri/resources/capes/
