// main.js

// Módulos do Electron e outras dependências
const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, dialog, globalShortcut } = require("electron")
const { GlobalKeyboardListener } = require("node-global-key-listener");
const http = require("http")
const path = require("path")
const fsp = require("fs").promises
const os = require("os");
const dns = require("dns");
const { exec } = require("child_process");

// Determina o Sistema Operacional
const isWindows = os.platform() === "win32";
const isLinux = os.platform() === "linux";

// Define o caminho seguro para salvar a configuração
const userDataPath = app.getPath("userData")
const configPath = path.join(userDataPath, "config.json")

// Variáveis de estado global
let config = null
let mainWindow = null
let tray = null
let currentHost = null
let connectionStatus = "disconnected"
let isQuitting = false
let resolvedHostCache = {}; // CACHE PARA ARMAZENAR IPs RESOLVIDOS
let isEditMode = false; // Flag para pausar disparos de atalhos de hardware em Modo Edição
let isWindowFocused = false; // Estado real de foco da janela principal
let lowLevelKeyboardListener = null; // Listener de baixo nível no Linux/SteamOS (X11KeyServer)
let isGlobalListenerActive = false; // Indica se há captura global de F1-F12 ativa
let listenerEpoch = 0; // Evita race condition se stop ocorrer durante start assíncrono
let reconnectTimer = null; // Timer de reconexão silenciosa em background
let reconnectAttempts = 0;

const RECONNECT_INTERVAL_MS = 3000;
const RECONNECT_MAX_ATTEMPTS = 10; // ~30s antes de desistir e marcar como desconectado
const FKEY_DEDUP_MS = 60; // Evita disparo duplo quando globalShortcut e X11KeyServer capturam o mesmo evento
const FUNCTION_KEYS = [
    "F1", "F2", "F3", "F4", "F5", "F6",
    "F7", "F8", "F9", "F10", "F11", "F12",
];
let lastFKeyTriggerAt = {};

// IPC para retornar SO atual para a interface (renderer)
ipcMain.handle("get-os", () => (isWindows ? "windows" : isLinux ? "linux" : "outro"));

// Configuração padrão
const defaultConfig = {
    hosts: {
        favela: { name: "PC Favela Rodrigo", address: "pcrodrigoxeon", port: 5000 },
        maria: { name: "PC Maria Rodrigo", address: "pcmariarodrigo", port: 5000 },
    },
    keyMappings: { favela: {}, maria: {} }, 
}

// Inicializa o mapeamento padrão F1-F12 (0-based)
for (let i = 1; i <= 12; i++) {
    defaultConfig.keyMappings.favela[`F${i}`] = { page: 0, scene: i - 1 }
    defaultConfig.keyMappings.maria[`F${i}`] = { page: 1, scene: i - 1 }
}

/**
 * @description Carrega a configuração do disco e faz a fusão com a configuração padrão
 */
async function loadConfig() {
    let loadedConfig = {}; 
    let configLoadedFromFile = false;

    try {
        const data = await fsp.readFile(configPath, "utf-8")
        loadedConfig = JSON.parse(data)
        configLoadedFromFile = true;
    } catch (error) {
        console.warn("⚠️ Arquivo config.json não encontrado ou inválido. Usando defaults.");
    }
    
    // ✅ CORREÇÃO AQUI: Garante que os mapeamentos são fundidos de forma profunda
    const finalConfig = {
        ...defaultConfig,
        hosts: Object.assign({}, defaultConfig.hosts, loadedConfig.hosts),
        keyMappings: Object.keys(defaultConfig.keyMappings).reduce((acc, hostKey) => {
            // Para cada host, funde o default F1-F12 com o que foi carregado do disco
            const loadedHostMapping = loadedConfig.keyMappings ? loadedConfig.keyMappings[hostKey] || {} : {};
            acc[hostKey] = Object.assign({}, defaultConfig.keyMappings[hostKey], loadedHostMapping);
            return acc;
        }, {}),
    };
    
    if (!configLoadedFromFile) {
        try {
            await fsp.mkdir(userDataPath, { recursive: true })
            await saveConfig(finalConfig);
        } catch (saveError) {
             console.error("❌ Erro ao salvar config padrão:", saveError.message);
        }
    }

    return finalConfig;
}


// Salva configuração
async function saveConfig(newConfig) {
    try {
        await fsp.writeFile(configPath, JSON.stringify(newConfig, null, 2))
        return true
    } catch (error) {
        console.error("❌ ERRO AO SALVAR CONFIGURAÇÃO:", error)
        return false
    }
}

// Funções de resolução DNS com cache
async function resolveHostAddress(hostname) {
    if (resolvedHostCache[hostname]) {
        return resolvedHostCache[hostname];
    }
    
    return new Promise((resolve) => {
        dns.lookup(hostname, { family: 4 }, (err, address, family) => {
            if (err) {
                console.error(`❌ ERRO na resolução DNS para ${hostname}:`, err.code);
                return resolve(null);
            }
            resolvedHostCache[hostname] = address;
            resolve(address);
        });
    });
}


// Testa conexão
async function testConnection(hostKey) {
    if (!config || !config.hosts || !config.hosts[hostKey]) return false;

    const host = config.hosts[hostKey];
    const ipAddress = await resolveHostAddress(host.address);
    if (!ipAddress) return false;

    return new Promise((resolve) => {
        const req = http.request(
            { 
                hostname: ipAddress, 
                port: host.port, 
                path: "/", 
                method: "HEAD", 
                timeout: 3000,
            },
            (res) => resolve(true)
        )
        req.on("error", (err) => {
            delete resolvedHostCache[host.address]; 
            resolve(false);
        })
        req.on("timeout", () => { 
            req.destroy(); 
            delete resolvedHostCache[host.address];
            resolve(false); 
        })
        req.end()
    })
}

// Envia comando HTTP GET (0-based)
async function changeScene(page, scene) {
    if (!config || !currentHost || !config.hosts[currentHost]) return

    const targetHost = currentHost
    const host = config.hosts[targetHost]
    const ipAddress = await resolveHostAddress(host.address);
    if (!ipAddress) {
        scheduleReconnect(targetHost);
        return;
    }

    const options = {
        hostname: ipAddress,
        port: host.port,
        path: `/services/edmx_change_scene/${page}/${scene}`, // 0-based no backend
        method: "GET",
        timeout: 2000,
    }

    const req = http.request(options, () => {
        if (currentHost === targetHost) {
            clearReconnectLoop()
            if (connectionStatus !== "connected") {
                updateConnectionStatus("connected")
            }
        }
    })
    
    req.on("error", (err) => {
        console.warn(`[scene] Falha HTTP (${err.code || err.message}) em ${targetHost}; tentando reconectar em background.`);
        scheduleReconnect(targetHost);
    })
    req.on("timeout", () => { 
        req.destroy(); 
        console.warn(`[scene] Timeout HTTP em ${targetHost}; tentando reconectar em background.`);
        scheduleReconnect(targetHost);
    })
    req.end()
}

// Cancela loop de reconexão silenciosa
function clearReconnectLoop() {
    if (reconnectTimer) {
        clearTimeout(reconnectTimer)
        reconnectTimer = null
    }
    reconnectAttempts = 0
}

// Tenta reconectar em background por um período antes de desistir e desconectar
function scheduleReconnect(hostKey) {
    if (reconnectTimer || !hostKey || currentHost !== hostKey) return

    const attempt = async () => {
        reconnectTimer = null
        if (currentHost !== hostKey) {
            clearReconnectLoop()
            return
        }

        reconnectAttempts += 1
        console.log(`[reconnect] Tentativa ${reconnectAttempts}/${RECONNECT_MAX_ATTEMPTS} para ${hostKey}...`)
        const ok = await testConnection(hostKey)

        if (currentHost !== hostKey) {
            clearReconnectLoop()
            return
        }

        if (ok) {
            console.log(`[reconnect] Reconectado a ${hostKey} na tentativa ${reconnectAttempts}.`)
            clearReconnectLoop()
            if (connectionStatus !== "connected") {
                updateConnectionStatus("connected")
            }
            return
        }

        if (reconnectAttempts >= RECONNECT_MAX_ATTEMPTS) {
            console.warn(`[reconnect] Desistindo após ${reconnectAttempts} tentativas em ${hostKey}. Marcando como desconectado.`)
            clearReconnectLoop()
            currentHost = null
            stopGlobalKeyboardListener()
            updateConnectionStatus("disconnected")
            return
        }

        reconnectTimer = setTimeout(attempt, RECONNECT_INTERVAL_MS)
    }

    reconnectTimer = setTimeout(attempt, RECONNECT_INTERVAL_MS)
}

// Atualiza foco real da janela principal e notifica o renderer
function setWindowFocus(focused, reason) {
    const next = !!focused
    if (isWindowFocused === next) return
    isWindowFocused = next
    console.log(`[focus] ${isWindowFocused ? "GAINED" : "LOST"} (${reason})`)
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("window-focus-change", { focused: isWindowFocused })
    }
}

// Atualiza status e envia para o frontend
function updateConnectionStatus(status) {
    connectionStatus = status
    if (mainWindow && !mainWindow.isDestroyed()) {
        const hostName = currentHost && config && config.hosts[currentHost] ? config.hosts[currentHost].name : null;
        mainWindow.webContents.send("connection-status-update", {
            status: connectionStatus,
            host: currentHost,
            hostName: hostName,
            config: config,
            globalListenerActive: isGlobalListenerActive,
        })
    }
    updateTrayMenu()
}

// Registra F1-F12 via Electron globalShortcut (faz XGrabKey para interceptar e não vazar para outros apps)
function registerGlobalShortcutsFKeys() {
    FUNCTION_KEYS.forEach((key) => {
        globalShortcut.register(key, () => {
            handleTriggerFKey(key, "globalShortcut");
        });
    });
    isGlobalListenerActive = true;
}

// Listener Global de Teclado (F1-F12):
// - Sempre registra globalShortcut para interceptar F1-F12 (evita vazar F11/F5/etc. para o app em foco)
// - No Linux/SteamOS, também inicia X11KeyServer como rede de segurança para captura em background no Game Mode
// - handleTriggerFKey deduplica eventos simultâneos das duas fontes via janela curta (FKEY_DEDUP_MS)
async function registerGlobalKeyboardListener() {
    stopGlobalKeyboardListener();
    const myEpoch = ++listenerEpoch;

    try {
        registerGlobalShortcutsFKeys();
        globalShortcut.register("CommandOrControl+R", () => {
            console.log("Atalho de sistema CommandOrControl+R bloqueado.");
        });
        console.log("⌨️ Atalhos globais (Electron globalShortcut) registrados para interceptar F1-F12.");
    } catch (error) {
        console.error("❌ Erro ao registrar globalShortcut:", error.message);
        isGlobalListenerActive = false;
    }

    if (isLinux) {
        try {
            const listener = new GlobalKeyboardListener();
            await listener.addListener((e) => {
                if (e.state === "DOWN" && e.name && /^F(1[0-2]|[1-9])$/.test(e.name)) {
                    handleTriggerFKey(e.name, "x11");
                }
                return false;
            });

            if (myEpoch !== listenerEpoch || isEditMode || !currentHost) {
                try { listener.kill(); } catch (e) {}
                return;
            }

            lowLevelKeyboardListener = listener;
            isGlobalListenerActive = true;
            console.log("⌨️ Listener de baixo nível (X11) ativo junto ao globalShortcut (com deduplicação).");
        } catch (llError) {
            console.warn("⚠️ X11KeyServer indisponível; mantendo apenas globalShortcut:", llError.message);
        }
    }

    if (myEpoch !== listenerEpoch || isEditMode || !currentHost) return;
    updateConnectionStatus(connectionStatus);
}

// Handler unificado de disparo de cena (com deduplicação por tecla)
function handleTriggerFKey(key, source = "unknown") {
    if (isEditMode) return;
    const now = Date.now();
    if (lastFKeyTriggerAt[key] && now - lastFKeyTriggerAt[key] < FKEY_DEDUP_MS) {
        return;
    }
    lastFKeyTriggerAt[key] = now;

    if (currentHost && config && config.keyMappings[currentHost]) {
        const keyMap = config.keyMappings[currentHost];
        const mapping = keyMap[key];

        if (mapping) {
            changeScene(mapping.page, mapping.scene); // Ação Principal

            if (mapping.command) {
                runCommand(mapping.command); // Comando Opcional
            }
            console.log(`🎮 Tecla ${key} disparada no Lumikit (${currentHost}) via ${source}.`);
        }
    }
}

// Desregistra todos os atalhos
function stopGlobalKeyboardListener() {
    listenerEpoch += 1;
    isGlobalListenerActive = false;
    lastFKeyTriggerAt = {};

    try {
        globalShortcut.unregisterAll();
    } catch (e) {}

    if (lowLevelKeyboardListener) {
        try {
            lowLevelKeyboardListener.kill();
        } catch (e) {}
        lowLevelKeyboardListener = null;
    }
    console.log("Atalhos globais desregistrados.");
}

// Função para executar comando externo 
function runCommand(command) {
    const adapted = isWindows ? command : command.replace(/\\.bat/g, ".sh");
    exec(adapted, { cwd: __dirname }, (error, stdout, stderr) => {
        if (error) {
            dialog.showErrorBox("Erro", `Falha ao executar: ${error.message}`); 
            return;
        }
    });
}


// Cria janela principal
function createMainWindow() {
    mainWindow = new BrowserWindow({
        width: 1280,
        height: 800,
        minWidth: 800,
        minHeight: 600,
        // ✅ Inicia a janela visível e adequada para 1280x800 do Steam Deck
        show: true,
        skipTaskbar: false,
        resizable: true,
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false,
        },
        icon: path.join(__dirname, isWindows ? "icon.ico" : "icon.png"),
    })

    mainWindow.loadFile("index.html")
    mainWindow.setMenuBarVisibility(false)

    mainWindow.on("focus", () => setWindowFocus(true, "focus"))
    mainWindow.on("blur", () => setWindowFocus(false, "blur"))
    mainWindow.on("hide", () => setWindowFocus(false, "hide"))
    mainWindow.on("minimize", () => setWindowFocus(false, "minimize"))
    mainWindow.on("show", () => setWindowFocus(mainWindow.isFocused(), "show"))
    mainWindow.on("restore", () => setWindowFocus(mainWindow.isFocused(), "restore"))

    mainWindow.on("close", (event) => {
        // Mantém a lógica de esconder, não fechar
        if (!isQuitting) {
            event.preventDefault()
            mainWindow.hide() 
        }
    })
    
    // ✅ ADIÇÃO: Força a janela a aparecer (Segurança)
    mainWindow.show();
    isWindowFocused = mainWindow.isFocused();
}

// Cria Tray
function createTray() {
    try {
        const iconFile = isWindows ? "icon.ico" : "icon.png";
        const iconPath = path.join(__dirname, iconFile);
        let icon = nativeImage.createFromPath(iconPath);
        if (isLinux) {
            icon.setTemplateImage(true);
        }
        tray = isWindows ? new Tray(icon.resize({ width: 16, height: 16 })) : new Tray(icon);
        tray.on("click", () => {
            if (mainWindow.isVisible()) {
                mainWindow.hide();
            } else {
                mainWindow.show();
                mainWindow.focus();
            }
        });
    } catch (error) {
        // Se a criação do Tray falhar (comum no Wayland), o aplicativo continua rodando
        // e é acessível pela barra de tarefas (Taskbar), graças às correções acima.
        console.error("❌ Erro ao criar tray. Continuando a execução.", error);
    }
}

// Atualiza menu do tray
function updateTrayMenu() {
    if (!tray || !config || !config.hosts || !config.hosts.favela || !config.hosts.maria) return; 

    const statusText = currentHost && config.hosts[currentHost]
        ? `${config.hosts[currentHost].name} (${connectionStatus})`
        : "Não conectado";

    const contextMenu = Menu.buildFromTemplate([
        { label: "Lumikit Steam Deck Control", enabled: false },
        { type: "separator" },
        { label: "Abrir Interface", click: () => { mainWindow.show(); mainWindow.focus(); } },
        { label: `Status: ${statusText}`, enabled: false },
        { type: "separator" },
        { label: `Conectar ${config.hosts.favela.name}`, click: () => connectToHost("favela") },
        { label: `Conectar ${config.hosts.maria.name}`, click: () => connectToHost("maria") },
        { label: "Desconectar", enabled: currentHost !== null, click: () => { clearReconnectLoop(); currentHost = null; stopGlobalKeyboardListener(); updateConnectionStatus("disconnected"); } },
        { type: "separator" },
        { label: "Sair", click: () => { isQuitting = true; stopGlobalKeyboardListener(); app.quit(); } },
    ]);

    tray.setContextMenu(contextMenu);
    tray.setToolTip(`Lumikit Control - ${statusText}`);
}


// Conecta a um host
async function connectToHost(hostKey) {
    clearReconnectLoop();

    if (!config) {
        updateConnectionStatus("error");
        return { success: false, status: "error", host: currentHost, globalListenerActive: isGlobalListenerActive };
    }

    updateConnectionStatus("connecting")

    const success = await testConnection(hostKey)
    if (success) {
        currentHost = hostKey
        isEditMode = false; // Ao conectar com sucesso no Live, desativa o edit mode
        updateConnectionStatus("connected")
        await registerGlobalKeyboardListener()
    } else {
        updateConnectionStatus("error")
    }
    return { success: success, status: connectionStatus, host: currentHost, globalListenerActive: isGlobalListenerActive };
}

// ===================================
// ===== IPC HANDLERS =====
// ===================================

ipcMain.handle("get-config", async () => config);
ipcMain.handle("save-config", async (event, newConfig) => {
    const success = await saveConfig(newConfig)
    if (success) config = newConfig;
    return { success }
});
ipcMain.handle("connect-host", async (event, hostKey) => await connectToHost(hostKey));
ipcMain.handle("disconnect-host", async () => {
    clearReconnectLoop()
    currentHost = null
    stopGlobalKeyboardListener() 
    updateConnectionStatus("disconnected")
    return { success: true }
});
ipcMain.handle("get-window-focus", () => isWindowFocused);
ipcMain.handle("get-status", async () => ({
    currentHost,
    connectionStatus,
    hostName: currentHost && config && config.hosts[currentHost] ? config.hosts[currentHost].name : null,
    globalListenerActive: isGlobalListenerActive,
}));
ipcMain.handle("test-connection", async (event, hostKey) => await testConnection(hostKey));

ipcMain.handle("simulate-f-key", async (event, fKey) => {
    if (!config || !currentHost || !config.keyMappings[currentHost] || !config.keyMappings[currentHost][fKey]) {
        return { success: false }
    }
    const mapping = config.keyMappings[currentHost][fKey];
    const { page, scene, command } = mapping;
    
    await changeScene(page, scene); // 0-based

    if (command) {
        runCommand(command);
    }
    
    return { success: true }
});

ipcMain.handle("run-command", async (event, command) => {
    return new Promise((resolve, reject) => {
        const adapted = isWindows ? command : command.replace(/\\.bat/g, ".sh");
        exec(adapted, { cwd: __dirname }, (error, stdout, stderr) => {
            if (error) {
                dialog.showErrorBox("Erro", `Falha ao executar: ${error.message}`);
                return reject(stderr);
            }
            resolve(stdout);
        });
    });
});

ipcMain.handle("set-edit-mode", async (event, editMode) => {
    const nextEditMode = !!editMode;
    const changed = nextEditMode !== isEditMode;
    isEditMode = nextEditMode;
    console.log(`[mode] isEditMode=${isEditMode}`);
    if (isEditMode) {
        // Ao entrar em modo de edição, libera as teclas F1-F12 do atalho global do SO
        // para que a janela do Chromium receba os eventos keydown para navegação D-Pad
        stopGlobalKeyboardListener();
    } else if (currentHost && connectionStatus === "connected" && (changed || !isGlobalListenerActive)) {
        // Ao voltar para o Live Mode, reativa os atalhos globais se ainda não estiverem ativos
        await registerGlobalKeyboardListener();
    }
    return { success: true, isEditMode, globalListenerActive: isGlobalListenerActive };
});

// Inicialização
app.whenReady().then(async () => {
    config = await loadConfig() 
    createMainWindow()          
    createTray()                
    updateTrayMenu()            
})

app.on("window-all-closed", () => {
    if (!isQuitting) return
    app.quit()
})

app.on("before-quit", () => {
    isQuitting = true
    clearReconnectLoop()
    stopGlobalKeyboardListener() 
    if (tray) tray.destroy()
})

app.on("will-quit", (event) => {
    if (!isQuitting) event.preventDefault()
    clearReconnectLoop()
    stopGlobalKeyboardListener() 
})

const gotTheLock = app.requestSingleInstanceLock()
if (!gotTheLock) {
    app.quit()
} else {
    app.on("second-instance", () => {
        if (mainWindow) {
            if (mainWindow.isMinimized()) mainWindow.restore()
            mainWindow.focus()
            mainWindow.show()
        }
    })
}

process.on("uncaughtException", (error) => console.error("❌ Erro não capturado:", error))
process.on("unhandledRejection", (reason, promise) => console.error("❌ Promise rejeitada:", reason))