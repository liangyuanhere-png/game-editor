# game sandbox · 游戏编辑器

**[打开游戏编辑器](https://liangyuanhere-png.github.io/game-editor/)**

用 Edge、Chrome 或其他现代浏览器打开链接，进入横向网页编辑器。无需安装软件、注册账号或配置 AI。

1. 点 **用接苹果开始**，保留默认玩法，点 **开始制作**。
2. 点 **开始游戏**，用左右方向键或拖动篮子接苹果。想让游戏更容易，可以在 **调整玩法** 中把漏接次数从 3 改成 5，保存为新版本。
3. 打开 **下载游戏**，点 **下载网页游戏（ZIP）**。把 ZIP 发给朋友，对方解压后打开 `index.html` 就能玩。[下载接苹果样例](examples/apple-catch-itch-r2.zip)

收藏编辑器链接，下次用同一设备和同一浏览器打开，在「项目库」继续。项目和版本保存在这个浏览器中。清除该站点数据或关闭无痕窗口会丢失其中的项目。首次打开需要联网。制作向导显示「已可离线使用」后，断网也能打开这个链接。

如果 Windows 提示「智能应用控制已阻止可能不安全的文件」，关闭提示，用 Edge 打开上面的编辑器链接即可。可以保持智能应用控制开启。

## 做自己的玩法

点「写自己的玩法」，给游戏起名，再用一句话写清玩家做什么、怎样结束。点「开始制作」保存。编辑器能直接做出支持的接物玩法。其他想法会进入游戏制作页。

可以自己编写网页游戏，也可以点「复制游戏需求」，发给常用的聊天 AI。把返回的单文件 HTML 粘贴回编辑器，点「保存并试玩」。试玩和下载的网页支持内联脚本、样式和内嵌资源。项目会保存每一次写入的游戏版本。

## 在电脑上运行编辑器服务（可选）

需要直接连接本机 AI 工具时，可以下载对应的个人版。便携包自带 Python。浏览器本地版和电脑服务版各自保存项目。

在已配置 Codex 或 TokenHub 的 Windows x64 电脑上，可以直接[下载 Codex 制作试用版](https://github.com/liangyuanhere-png/game-editor/releases/download/v0.2.0-windows.1/Game-Editor-Windows-x64.zip)。完整解压并双击 `Start.cmd`，在本机网页选「写自己的玩法」体验由 Codex 制作游戏。

1. 从下表下载适合你电脑的 ZIP。
2. 把 ZIP **完整解压**到一个好找的位置，打开里面的 **Game-Editor** 文件夹。
3. 按下表的系统说明启动。浏览器会打开编辑器，点 **用接苹果开始 → 开始制作** 就能试玩。

| 我的电脑 | 下载 | 解压后怎么打开 |
| --- | --- | --- |
| Windows 64 位（Intel / AMD） | [下载 Windows 版](https://github.com/liangyuanhere-png/game-editor/releases/latest/download/Game-Editor-Windows-x64.zip) | 启动文件为 `Start.cmd`。Windows 11 开启「智能应用控制」时可能会阻止打开。 |
| Mac（M 系列芯片） | [下载 Mac M 系列版](https://github.com/liangyuanhere-png/game-editor/releases/latest/download/Game-Editor-Mac-arm64.zip) | 双击 `Start.command` |
| Mac（Intel 芯片） | [下载 Mac Intel 版](https://github.com/liangyuanhere-png/game-editor/releases/latest/download/Game-Editor-Mac-Intel.zip) | 双击 `Start.command` |
| Linux x86_64（如 Ubuntu） | [下载 Linux 版](https://github.com/liangyuanhere-png/game-editor/releases/latest/download/Game-Editor-Linux-x64.zip) | 在解压后的文件夹中打开终端，运行 `sh Start.sh` |

v0.1.0 的 Windows 下载包使用命令脚本启动。如遇拦截，可直接使用[浏览器本地版](https://liangyuanhere-png.github.io/game-editor/)。[微软关于智能应用控制的说明](https://support.microsoft.com/en-us/windows/security/threat-malware-protection/smart-app-control-frequently-asked-questions)

Mac 用户可在苹果菜单的「关于本机」查看芯片。使用编辑器时请保留启动窗口，结束时在窗口按 Ctrl+C。下次运行同一个启动文件，用同一个浏览器打开「项目库」即可继续。

<details>
<summary>浏览器没打开，或想直接运行源码？</summary>

如果启动窗口已经显示「编辑器」和网址，可以手动打开本机页面。[打开本机编辑器](http://127.0.0.1:8776/)

开发者和其他处理器平台的用户可以安装 Python 3.9 或更高版本，解压源码后，在包含 `server.py` 的文件夹打开终端。[下载源码 ZIP](https://github.com/liangyuanhere-png/game-editor/archive/refs/heads/main.zip) · [下载 Python](https://www.python.org/downloads/)

**Windows**

```powershell
py -3 server.py --port 8776 --open
```

**macOS / Linux**

```sh
python3 server.py --port 8776 --open
```

</details>

### 在电脑服务版中直接连接 AI（可选）

- **从网页启动本机 Codex。** 在包含此功能的电脑个人版中，选择「写自己的玩法」，输入游戏想法并开始制作。「制作与试玩」显示当前任务的进度。Codex 返回游戏后，编辑器把它保存为新版本，可以试玩，也可以输入修改要求继续制作。制作期间保持个人版的启动窗口开启。在同一地址重新打开项目可以查看任务结果。
- **使用已配置 TokenHub 的 Windows 电脑。** 在平时运行 Codex App 的 Windows 用户账户里，完整解压新版个人版并双击 `Start.cmd`，在它打开的本机网页制作游戏。沿用该用户已配置的本地 Codex 模型服务和密钥。遇到认证错误时使用 TokenHub 配置工具的 `verify` 检查，再回到项目重试。公开静态网页仍将项目保存在浏览器中。
- **安装在其他目录时。** 如果页面提示找不到 Codex，管理员可以将环境变量 `GAME_EDITOR_CODEX_EXECUTABLE` 设为本机原生 `codex.exe` 的完整路径，再启动个人版。此项仅供自动检测不到安装位置时使用。
- **从 Codex 对话操作编辑器。** 如需在已有 Codex 对话流程里读写项目，可使用「制作向导 → 用 AI 帮忙 → 直接连接工具 → Codex」里的 MCP 注册命令及项目提示。
- **Ollama。** 在「直接连接工具」中选择 Ollama，检测本机服务，选择模型并保存。在尚未生成游戏的项目里选择用该模型制作。模型设置对当前编辑器服务进程生效。也可以启动时指定 `--model 模型名`。

### 其他平台和模板

项目库的「自选平台创建」可浏览全部目标。设备升级模板同时支持网页和 Roblox 工程。打开模板后先点「升级设备」试玩，再进「编辑规则」改变升级价格、判断条件或按钮样式。可以重放三个初始余额的场景，保存模板，或在「下载游戏」取得对应文件。

平台目录与下载页可打开各平台的工具清单。能否导出取决于当前玩法是否支持该平台。平台要求、竞品参考、测试记录和发布记录按需展开。

使用电脑服务版时，项目想法、模板、参考图和测试记录保存在浏览器中，游戏源码和各次版本保存在本机的 `~/.game-sandbox/personal.sqlite3`。可用 `--db` 指定数据库。继续制作时请使用同一浏览器、地址、端口和数据库。项目库导出的 JSON 包含当前可玩版本的 HTML，可以导入团队工作区。

## 团队工作区

需要 Python 3.9 或更高版本。以下命令从仓库根目录执行。单机体验可以直接启动服务，然后在[团队工作区](http://127.0.0.1:8777/team/)创建首个账号。首次设置只在监听地址和访问来源均为本机时开放，创建完成后自动关闭。

```sh
python3 team_server.py serve
```

新建项目时只需填写名称，玩法想法和目标平台可稍后补。项目默认仅所有者可见。在「协作者」中添加已有的员工账号并赋予编辑或查看权限。编辑者可以保存游戏和构建，查看者可以试玩和下载已有构建。两人同时编辑时，保存会检查项目版本；同一字段发生冲突时会保留草稿，等待编辑者选择。撤销成员权限后，原有试玩和下载链接也会重新检查权限。

在个人版项目库点「导出项目」，然后在团队版新建项目页导入 JSON。导入会创建独立的共享副本。原浏览器的构建包保存在 IndexedDB，团队项目的构建历史从第一次团队构建开始。

### 部署到公司内网

在一台内网主机运行一个服务进程。数据库使用该主机的本地持久磁盘，所有员工通过同一个 HTTPS 域名访问。下例中的 `games.example.internal`、账号和数据目录需替换为公司的实际值。运行账户需要对数据库目录有读写权限。

```sh
python3 team_server.py add-user --db /srv/game-sandbox/team.sqlite3 --user alice
python3 team_server.py add-user --db /srv/game-sandbox/team.sqlite3 --user bob
python3 team_server.py serve --db /srv/game-sandbox/team.sqlite3 --bind 127.0.0.1 --port 8777 --origin https://games.example.internal
```

在公司的 HTTPS 反向代理上将该域名的根路径转发到上面的服务。使用公司信任的证书，并将域名限制在内网或 VPN。以下为 Nginx 对应 HTTPS 虚拟主机内的配置。若对外使用自定义端口，`--origin` 需要包含该端口。使用现有进程管理器以同一运行账号、数据库路径和启动参数运行服务，可确保主机重启后恢复。

```nginx
location / {
    client_max_body_size 12m;
    proxy_set_header Host $http_host;
    proxy_pass http://127.0.0.1:8777;
}
```

默认数据库为服务账号主目录下的 `.game-sandbox/team.sqlite3`。项目、成员、游戏源码与构建文件均在数据库内。成员账号由服务器管理员创建。密码通过终端交互输入。重置密码会同时使该员工的登录会话和个人令牌失效。

```sh
python3 team_server.py set-password --db /srv/game-sandbox/team.sqlite3 --user alice
python3 team_server.py backup --db /srv/game-sandbox/team.sqlite3 --out /backups/game-sandbox-2026-12-07.sqlite3
```

备份可在运行时执行，输出路径必须为新文件。恢复时，将备份复制到新的私有数据目录，指定复制后的文件作为 `--db` 启动；先以测试地址核对项目与历史构建，再切换内部域名。备份包含密码哈希和令牌摘要，应限制读取权限。从较早备份恢复时，对备份后已撤权的员工重新执行撤权或重置密码。

### 连接公司的 Codex

员工在团队页面打开「连接工具」，下载 `team_mcp.py` 并创建个人令牌。桥接脚本使用 Python 标准库。将 `GAME_SANDBOX_URL` 设为员工浏览器使用的站点源地址（例如 `https://games.example.internal`），将 `GAME_SANDBOX_TOKEN` 设为该员工的令牌，通过公司现有的凭据配置提供给本机 Codex 进程。在 Codex 的 `config.toml` 中加入以下配置，并将脚本路径替换为下载位置。

```toml
[mcp_servers.game-sandbox]
command = "python3"
args = ["/absolute/path/to/team_mcp.py"]
env_vars = ["GAME_SANDBOX_URL", "GAME_SANDBOX_TOKEN"]
```

在 Codex 中可以直接说「在 game sandbox 新建一个接苹果的网页游戏，让我试玩」。Codex 可创建项目，写入自包含 HTML，返回试玩链接，并为选定的网页目标创建 ZIP。浏览器打开链接后使用自己的账号登录。员工继续使用公司已配置的 Codex 身份，编辑器服务端无需 OpenAI API Key。企业策略需要允许这台 MCP 服务器及内网域名。个人令牌有效期 90 天，可提前撤销。

当前网页游戏支持内联 JavaScript、CSS 和内嵌资源。试玩在隔离的 iframe 中运行。9 个网页目标可生成 ZIP，设备升级原型还可导出 Roblox 工程。其它目录目标可保存到项目。所有构建均可按历史版本下载，发布到第三方平台仍由团队完成。

## 检查

```sh
python3 -m unittest discover -s tests
```

本地生成、编辑器重放、平台运行和外部发布分别记录。标记为「待适配」的目标可登记需求，接入对应工具链后可开放本地构建。

已安装 Node.js、Playwright 和 Chromium 时，可在本地编辑器运行期间执行端到端回归测试。测试使用独立浏览器上下文。个人版测试会创建游戏版本，可用 `--db` 指定临时数据库启动测试服务。可通过 `CHROME_PATH` 指定已有 Chrome 的可执行文件。团队端到端测试会另起临时数据库与本机服务，测试账号保存在该临时数据库。

```sh
node tests/editor-flow.cjs http://127.0.0.1:8776/
node tests/personal-flow.cjs http://127.0.0.1:8776/
node tests/guide-flow.cjs
node tests/team-flow.cjs
node tests/workbench-shared.mjs
```
