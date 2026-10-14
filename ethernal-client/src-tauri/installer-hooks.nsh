; Hooks del instalador NSIS de Tauri v2 (bundle.windows.nsis.installerHooks).
;
; NSIS_HOOK_PREINSTALL corre ANTES de copiar archivos. Cerramos Bigotes Anticheat
; (bigotes_anticheat / ethernal_guardian) porque puede seguir vivo (huérfano de una
; sesión previa, o el pre-warm de versiones viejas ≤0.9.49) y bloquea
; resources\bigotes\bigotes_anticheat.exe → la instalación de una update fallaba
; con "Error opening file for writing" (Abort/Retry/Ignore).
;
; taskkill /T mata también los procesos hijos. Es idempotente: si el proceso no
; existe, taskkill devuelve error y no pasa nada (nsExec ignora el código).
; Esto cubre el caso de correr el instalador A MANO (sin pasar por el updater del
; launcher, que también lo mata desde Rust con kill_all_guardians()).

!macro NSIS_HOOK_PREINSTALL
  DetailPrint "Cerrando Bigotes Anticheat antes de actualizar..."
  nsExec::Exec 'taskkill /F /T /IM bigotes_anticheat.exe'
  nsExec::Exec 'taskkill /F /T /IM ethernal_guardian.exe'
  Sleep 600
!macroend
