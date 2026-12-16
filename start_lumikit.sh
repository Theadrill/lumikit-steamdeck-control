#!/bin/bash

# Carrega o Node / NVM para garantir que 'node' seja encontrado mesmo fora do terminal
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"
export PATH="$HOME/.nvm/versions/node/$(ls $HOME/.nvm/versions/node 2>/dev/null | tail -n 1)/bin:$PATH"

# Define o diretório raiz do seu projeto Lumikit
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$SCRIPT_DIR"

# 🛑 CORREÇÃO CRÍTICA: Define o backend gráfico para Wayland
# Isso garante que o Electron saiba como se conectar ao GameScope.
export GDK_BACKEND=wayland,x11

# 🛑 Garante que o DISPLAY use o display ativo do GameScope/XWayland se não fornecido
if [ -z "$DISPLAY" ]; then
    export DISPLAY=:0
fi

cd "$PROJECT_DIR" || exit 1

# Limpa trava de instância única órfã: se o app estava aberto num
# reboot/shutdown, o SingletonLock do boot anterior fica em
# ~/.config e o Electron acha que já está rodando e sai na hora.
USER_DATA="$HOME/.config/lumikit-steamdeck-control"
LOCK_FILE="$USER_DATA/SingletonLock"
if [ -L "$LOCK_FILE" ]; then
    lock_pid="$(readlink "$LOCK_FILE" | sed 's/.*-//')"
    if [ -n "$lock_pid" ] && { ! kill -0 "$lock_pid" 2>/dev/null || ! grep -qa 'lumikit' "/proc/$lock_pid/cmdline" 2>/dev/null; }; then
        rm -f "$LOCK_FILE" "$USER_DATA/SingletonCookie" "$USER_DATA/SingletonSocket"
    fi
fi

# Inicia o Electron com --no-sandbox (necessário no SteamOS)
./node_modules/.bin/electron . --no-sandbox
