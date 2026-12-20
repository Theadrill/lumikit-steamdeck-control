<div align="center">

<img src="icon.png" alt="Lumikit Deck Control" width="112" />

# Lumikit Deck Control

**Controle instantâneo de cenas DMX do Lumikit via Steam Deck — em segundo plano, sem sair da sua mesa de som.**

[![Version](https://img.shields.io/badge/version-2.0.0-38bdf8?style=for-the-badge)](https://github.com/Theadrill/lumikit-steamdeck-control/releases)
[![Electron](https://img.shields.io/badge/Electron-36-47848F?style=for-the-badge&logo=electron&logoColor=white)](https://www.electronjs.org/)
[![Node.js](https://img.shields.io/badge/Node.js-24-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Platform](https://img.shields.io/badge/Platform-SteamOS%20%7C%20Linux%20%7C%20Windows-1e293b?style=for-the-badge&logo=steam&logoColor=white)](#-instalação-e-execução)
[![License](https://img.shields.io/badge/License-ISC-34d399?style=for-the-badge)](package.json)

[![Build Windows App](https://github.com/Theadrill/lumikit-steamdeck-control/actions/workflows/build.yml/badge.svg)](https://github.com/Theadrill/lumikit-steamdeck-control/actions/workflows/build.yml)

<br />

[Visão Geral](#-visão-geral) •
[Screenshots](#-screenshots) •
[Funcionalidades](#-funcionalidades) •
[Arquitetura](#-arquitetura) •
[Instalação](#-instalação-e-execução) •
[Controles](#-controles-no-steam-deck) •
[Configuração](#-configuração)

</div>

---

## 🎯 Visão Geral

Durante um show ao vivo, alternar entre o aplicativo de mixagem de áudio e o software de iluminação custa tempo e atenção. O **Lumikit Deck Control** transforma o **Steam Deck** (ou um PC Windows/Linux) em um console portátil dedicado para disparar cenas DMX em servidores **Lumikit** na rede local com baixa latência — **mesmo em segundo plano**, usando os botões físicos mapeados para `F1–F12`.

A interface foi projetada especificamente para **SteamOS Gaming Mode (`1280×800`)**, com alto contraste em modo escuro (*Cyber Slate & Sky Blue*), foco visual nítido para cabines com pouca luz e operação completa via **D-Pad, botões de ação ou touchscreen**.

---

## 📸 Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/live-mode.jpg" alt="Modo Operação (Live) do Lumikit Deck Control" width="100%" />
      <br />
      <sub><b>Modo Operação (Live)</b> — Alternância rápida entre hosts e status de conexão em tempo real.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/edit-grid.jpg" alt="Modo Edição da grade F1-F12 no Lumikit Deck Control" width="100%" />
      <br />
      <sub><b>Modo Edição (Grade F1–F12)</b> — Navegação por D-Pad sem disparar cenas acidentalmente.</sub>
    </td>
  </tr>
</table>

---

## ✨ Funcionalidades

| Recurso | Descrição |
| :--- | :--- |
| **Disparo em segundo plano** | Captura global de `F1–F12` via `globalShortcut` (Electron) e listener de baixo nível (`node-global-key-listener`) para funcionar mesmo com outro app em foco. |
| **Multi-Host** | Gerencie e alterne rapidamente entre múltiplos servidores Lumikit na rede local (ex.: PC principal e PC reserva), com resolução DNS IPv4 e teste de conexão integrado. |
| **Modo Live × Modo Edição** | Ao entrar em edição, `F1–F4` / D-Pad navegam pela interface sem disparar cenas DMX acidentalmente no palco. |
| **Mapeamento F1–F12** | Cada tecla armazena **Página**, **Cena** e um **comando/script opcional** (`command`) executado junto com a troca de cena. |
| **Ergonomia Steam Deck** | Layout pensado para `1280×800`, operação por gamepad/touchscreen, bandeja do sistema (*tray*) com fallback seguro em Wayland e limpeza automática de `SingletonLock` órfão após reboot. |
| **CI/CD para Windows** | Workflow no GitHub Actions gera automaticamente o instalador NSIS (`.exe`) a cada push e publica releases em tags `v*`. |

---

## 🧱 Arquitetura

```mermaid
flowchart LR
    SD["Steam Deck / Teclado<br/>(F1–F12 / D-Pad)"] -->|"Captura global<br/>(Live Mode)"| GL["Electron Main Process<br/>globalShortcut +<br/>node-global-key-listener"]
    UI["Interface (1280×800)<br/>Live / Edição F1–F12"] <-->|"IPC"| GL
    GL -->|"config.json"| CFG[("Hosts &<br/>Key Mappings")]
    GL -->|"GET /services/edmx_change_scene/{page}/{scene}"| API["Servidor Lumikit<br/>(Rede Local)"]
    GL -.->|"Opcional"| CMD["Script / Comando Local<br/>(.sh / .bat)"]
```

> **Convenção de índices:** a interface exibe **Página** e **Cena** em base `1` (mais intuitivo para operação), enquanto a chamada REST ao servidor Lumikit (`GET /services/edmx_change_scene/{page}/{scene}`) envia os valores em base `0`, convertidos internamente pelo backend.

---

## 🚀 Instalação e Execução

### Pré-requisitos

- **Node.js** 18+ (o pipeline de build utiliza **Node.js 24**)
- **npm**
- Servidor **Lumikit** acessível na mesma rede local (porta padrão `5000`)

### Clonar o repositório

```bash
git clone https://github.com/Theadrill/lumikit-steamdeck-control.git
cd lumikit-steamdeck-control
npm install
```

### SteamOS / Steam Deck (Gaming Mode)

O script [start_lumikit.sh](start_lumikit.sh) carrega o ambiente Node/NVM automaticamente, define `GDK_BACKEND=wayland,x11` e `DISPLAY=:0`, remove travas `SingletonLock` órfãs deixadas por reboots e inicia o Electron com `--no-sandbox`:

```bash
chmod +x start_lumikit.sh
./start_lumikit.sh
```

> **Dica:** adicione `start_lumikit.sh` como **jogo não-Steam** na biblioteca para executá-lo direto no Gaming Mode e configurar os botões traseiros / D-Pad como `F1–F12` no **Steam Input**.

### Linux imutável via Distrobox (ex.: Bazzite)

Use o script [start_lumikit_DISTROBOX.sh](start_lumikit_DISTROBOX.sh), ajustando `CONTAINER_NAME` e `PROJECT_DIR` conforme o seu ambiente:

```bash
./start_lumikit_DISTROBOX.sh
```

### Windows

- **Instalador pronto:** baixe o `.exe` mais recente na página de [**Releases**](https://github.com/Theadrill/lumikit-steamdeck-control/releases) (gerado via GitHub Actions).
- **Via código-fonte:** execute `iniciar.bat` ou rode:
  ```powershell
  npm start
  ```

---

## 🎮 Controles no Steam Deck

| Entrada | Modo Operação (Live) | Modo Edição (Grade F1–F12) |
| :--- | :--- | :--- |
| **`F1` – `F12`** | Dispara a cena DMX mapeada (+ comando opcional) | `F1–F4` / D-Pad movem o foco sem disparar cenas |
| **`A`** | Abre a edição do mapeamento | Abre o card selecionado para edição |
| **`X`** | — | Edita IP / endereço e porta do host |
| **`Y`** | Alterna o host ativo em modo Live | Salva as configurações |
| **`B`** | — | Trocar host / voltar |

---

## ⚙️ Configuração

As configurações ficam armazenadas em [`config.json`](config.json). Os valores de `page` e `scene` no arquivo são **0-based** (enviados diretamente à API REST do Lumikit):

```json
{
  "hosts": {
    "principal": {
      "name": "PC Palco Principal",
      "address": "pc-palco-1",
      "port": 5000
    },
    "reserva": {
      "name": "PC Reserva",
      "address": "192.168.1.50",
      "port": 5000
    }
  },
  "keyMappings": {
    "principal": {
      "F1": { "page": 0, "scene": 0 },
      "F2": { "page": 0, "scene": 1 },
      "F3": { "page": 0, "scene": 2, "command": "/caminho/para/script.sh" }
    },
    "reserva": {
      "F1": { "page": 0, "scene": 0 }
    }
  }
}
```

| Campo | Tipo | Descrição |
| :--- | :--- | :--- |
| `hosts.<id>.name` | `string` | Nome amigável exibido nos cards da interface. |
| `hosts.<id>.address` | `string` | Hostname na rede local ou endereço IPv4. |
| `hosts.<id>.port` | `number` | Porta HTTP da API REST do servidor Lumikit. |
| `keyMappings.<id>.F1..F12` | `object` | `{ page, scene }` em base `0`, com `command` opcional. |

---

## 📦 Build e Distribuição

```bash
# Gerar build padrão (electron-builder)
npm run build

# Gerar instalador Windows (NSIS x64)
npm run build-win

# Gerar executável portátil Windows
npm run build-portable

# Build local sem publicar
npm run dist
```

O workflow [`.github/workflows/build.yml`](.github/workflows/build.yml) executa automaticamente o build Windows (`windows-latest` + Node.js 24) a cada push na branch `main` e cria uma GitHub Release ao enviar uma tag `v*` (ex.: `v2.0.0`).

---

## 📂 Estrutura do Projeto

```text
lumikit-steamdeck-control/
├── .github/workflows/build.yml      # CI/CD Windows (NSIS + Releases)
├── docs/
│   ├── screenshots/                 # Capturas reais no SteamOS (1280×800)
│   │   ├── live-mode.jpg
│   │   └── edit-grid.jpg
│   └── plano_de_refatoração_da_UI.md
├── main.js                          # Processo principal Electron, REST, DNS, Tray e hotkeys globais
├── renderer.js                      # Lógica da UI (Live, hosts, grade F1–F12 e modais)
├── index.html                       # Estrutura das telas (#view-home, #view-choose-host, #view-edit-grid)
├── styles.css                       # Tema escuro centralizado (Cyber Slate & Sky Blue)
├── config.json                      # Hosts e mapeamentos F1–F12
├── start_lumikit.sh                 # Launcher otimizado para SteamOS / GameScope
├── start_lumikit_DISTROBOX.sh       # Launcher alternativo via Distrobox
├── iniciar.bat                      # Launcher rápido para Windows
├── icon.png / icon.ico              # Ícones da aplicação
├── PRODUCT.md                       # Visão de produto e diretrizes de UX
└── package.json                     # Dependências, scripts e configuração electron-builder
```

---

## 🛠️ Tecnologias

- **[Electron 36](https://www.electronjs.org/)** — Shell desktop multiplataforma
- **[Node.js](https://nodejs.org/)** — Runtime, cliente HTTP REST e resolução DNS
- **[node-global-key-listener](https://www.npmjs.com/package/node-global-key-listener)** — Captura global de teclas em background
- **[electron-builder](https://www.electron.build/)** — Empacotamento e instalador NSIS
- **HTML / CSS / JavaScript vanilla** — Interface leve, responsiva e sem frameworks pesados

---

## 📄 Documentação Adicional

- [PRODUCT.md](PRODUCT.md) — contexto de uso, princípios de UX e especificações de produto
- [docs/plano_de_refatoração_da_UI.md](docs/plano_de_refatoração_da_UI.md) — histórico e diretrizes da refatoração da UI v2.0

---

## 👤 Autor e Licença

Desenvolvido por **[Theadrill](https://github.com/Theadrill)** · Licenciado sob a licença **ISC** (veja [package.json](package.json)).

<div align="center">
<sub>Se este projeto te ajudou em um show ou setup ao vivo, considere deixar uma ⭐ no repositório.</sub>
</div>
