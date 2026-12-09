# House 3D 的 Home Assistant 沙箱（M6 验收用）

一个**一次性、可随时推倒重来**的 Home Assistant 实例，专门用来跑 House 3D 的 M6.1 验收清单。
它和真实家庭、真实设备、生产 Home Assistant **没有任何关系**：没有真实 plan，没有真实灯，
坏了就 `reset.sh` 重来。

> **铁律：生产 HA 永远不是测试床。** 所有会写数据、改配置、换版本、模拟损坏的测试都只能在这个
> 沙箱里做；生产环境只允许已经在这里跑通的构建，以及只读检查（M6.2）。

## 它跑在哪里

| 项 | 值 |
|---|---|
| 主机 | `hermes-debian`（Debian 12，Hermes，`192.168.2.64`） |
| 容器名 | `house3d-ha-sandbox` |
| 镜像 | `ghcr.io/home-assistant/home-assistant:stable`（HA **2026.12.1**） |
| 端口 | 宿主 **8124** → 容器 8123（bridge 网络，不是 host 网络，也不映射到公网） |
| 时区 | `Asia/Shanghai`（`TZ` 环境变量） |
| 配置卷 | `~/house3d-sandbox/config` → `/config`（**一次性**，reset 会整个删掉） |
| 重启策略 | `--restart=no`（机器/守护进程重启后不会自己起来，这是故意的） |
| 访问地址 | **http://192.168.2.64:8124/**（局域网；无公网暴露） |

目标机没有 `docker compose`，也没有 `docker-compose`，所以沙箱用普通 `docker run`（`run.sh`），
**没有 compose 文件**。脚本只按名字停/删 `house3d-ha-sandbox`，绝不动其他容器。

沙箱里同时跑着生产之外的东西，**不要碰**：
- `snowluma`（`motricseven7/snowluma:latest`）——一直在跑，验收时记录了它的启动时间，reset 前后不变；
- 任何生产 Home Assistant（不在这台机器上，也不在验收路径里）。

## 快速开始（在 Hermes 上）

脚本可以从仓库直接跑，也可以像本次验收一样平铺到 `~/house3d-sandbox/` 下：

```sh
# 仓库里
./sandbox/run.sh      # 停/删旧沙箱容器、准备 config、启动新容器
./sandbox/seed.sh     # 等 HA 起来，完成 onboarding、建账号、发长期 token

# 或者从 Mac 远程
ssh hermes-debian 'cd ~/house3d-sandbox && ./run.sh && ./seed.sh'
```

`run.sh` 做的事：按名字停/删旧容器 → 若 `config/configuration.yaml` 不存在就从
`config.seed/` 播种 → `docker run -d --name house3d-ha-sandbox --restart=no -p 8124:8123
-e TZ=Asia/Shanghai -v ~/house3d-sandbox/config:/config <image>`。

`seed.sh` 做的事：等 `http://127.0.0.1:8124/api/onboarding` 可用 → 用 owner 账号完成
onboarding（user → core_config → analytics → integration，语言 `zh-Hans`）→ 建**非管理员**家庭账号
→ 把 HA 的 core 配置设成上海位置 / `Asia/Shanghai` / `zh-Hans` / 公制（这样 met、太阳时间和服务端
语言是对的）→ 用 owner 的长期 token 验证 `/api/` → 把账号/口令/token 写进 `~/house3d-sandbox/.env`（600 权限）。
重复执行是安全的：token 还有效时直接退出。

需要 `curl`、`jq`、`python3`（Hermes 上都有；websocket 部分只用 Python 标准库）。

## 两个账号

| 账号 | 密码（一次性默认值） | 角色 | 用途 |
|---|---|---|---|
| `house3d-admin` | `sandbox-admin-3d` | owner / 管理员，语言 `zh-Hans` | 配置、升级、破坏性测试 |
| `family` | `sandbox-family-3d` | **非管理员**（`system-users`） | 验证普通家庭成员视角：看真实 plan、看不到管理功能 |

口令可以用环境变量覆盖（写进 `~/house3d-sandbox/.env` 的那份才是实际值）：

```sh
SANDBOX_ADMIN_USER=... SANDBOX_ADMIN_PASSWORD=... \
SANDBOX_USER_USER=...  SANDBOX_USER_PASSWORD=...  ./sandbox/seed.sh
```

`~/house3d-sandbox/.env` 里有 `SANDBOX_OWNER_TOKEN`（长期 token），**只在 Hermes 上**，不进 git。
仓库里没有任何 token、口令或密钥；`sandbox/.env`、`sandbox/config/` 已被 `.gitignore` 排除。

## 重置（推荐在每次验收前跑）

```sh
ssh hermes-debian 'cd ~/house3d-sandbox && ./reset.sh'
```

它只做这些：停/删 `house3d-ha-sandbox` → 清空 `~/house3d-sandbox/config`（HA 在容器里以 root
写过文件，普通 `rm` 删不掉时用同镜像的临时容器 `find -delete`，不需要 sudo）→ 从 `config.seed/`
重新播种 → `run.sh` + `seed.sh` 重新 onboarding。

**不会**碰 `snowluma`、生产 HA、其他容器，也不会重启 Docker 守护进程。本次验收实测：reset 前
`snowluma` 的 `State.StartedAt = 2026-11-01T09:44:15.846531708Z`，reset 后完全一致；沙箱容器每次都被重建（ID 会变，本次最终为 `18a8f7dff487`），`snowluma` 的启动时间始终没变。

reset 会连 `/config/www/house3d` 一起删掉，所以**每次 reset 之后要重新装一次 House 3D 构建**
（见下一节）。

## 把 House 3D 构建装进沙箱

`/local` 是 HA 启动时注册的静态目录：`config/www` 必须在**容器启动前**就存在，否则 `/local/house3d/...`
会 404。因此第一次安装（以及每次 reset 之后）顺序是：复制 → 重启沙箱容器 → 建 dashboard。

```sh
cd <本仓库>

# 1) 构建（本项目在 worktree 里用这个 cache 目录，避免写 ~/.npm）
(cd web && npm_config_cache=/tmp/npm-cache npm ci --no-audit --no-fund && npm_config_cache=/tmp/npm-cache npm run build)
printf '%s\n' "$(shasum -a 256 web/dist/panel.js | cut -c1-12)" > web/dist/build.txt

# 2) 复制进容器的 /config/www/house3d（HA 以 root 写 config，所以用 docker exec 以 root 落盘）
tar -C web/dist -cf - . | ssh hermes-debian \
  'docker exec -i house3d-ha-sandbox sh -c "rm -rf /config/www/house3d && mkdir -p /config/www/house3d && tar -xf - -C /config/www/house3d"'

# 3) 让 HA 注册 /local（只有第一次或 reset 后需要；之后覆盖文件不用重启）
ssh hermes-debian 'docker restart house3d-ha-sandbox'

# 4) 建资源 + 三个 dashboard（house-3d / house3d-data / house3d-scans）
HASS_URL=http://192.168.2.64:8124 \
HASS_TOKEN=$(ssh hermes-debian 'sed -n "s/^SANDBOX_OWNER_TOKEN=//p" ~/house3d-sandbox/.env') \
  python3 tools/setup_dashboard.py
```

`setup_dashboard.py` 会打印 `created the panel module: ok`、三个 dashboard 和
`House 3D dashboard: ok (build <hash>)`。构建号同时也写进 `?v=`（HA 的 `/local` 有 31 天浏览器缓存，
升级必须换 URL）。

**升级演练**：重复第 1、2、4 步（不用重启）；新构建 → 新 `?v=` → 刷新页面即换新，旧缓存不会挡住。
**回滚**：把上一份 `web/dist` 重新复制进去并再跑一次 `setup_dashboard.py`，或在沙箱里直接
`git checkout` 旧提交重装。

验收时实际装入的构建号：`7f98b2e03df6`（`panel.js` 的 sha256 前 12 位），
资源 URL `/local/house3d/panel.js?v=7f98b2e03df6`。

## M6.1 验收清单（在沙箱里逐项做）

| 检查项 | 在沙箱里怎么做 |
|---|---|
| 资源出现在 Settings → Dashboards → Resources | 用 `house3d-admin` 登录 → 设置 → 仪表盘 → 资源；应看到 `module /local/house3d/panel.js?v=...`。或直接查：`docker exec ... cat /config/.storage/lovelace_resources` |
| 卡片占满 panel view | 打开 http://192.168.2.64:8124/house-3d ；`house-3d` 是 `type: panel` + `custom:house3d-card`，卡片应铺满内容区 |
| 编辑 / 扫描浮层覆盖整页并能干净关闭 | 卡片里打开编辑器、扫描页；浮层应 `position: fixed; inset: 0`，关闭后页面不残留监听/定时器（M4.2 的 teardown） |
| kiosk 隐藏侧栏/顶栏 | 用支持版本的 kiosk 模式（HA 自带的 kiosk 或 `?kiosk`）；沙箱就是为这个准备的，坏了 reset 即可 |
| 非管理员看到真实 plan（不是 demo） | 用 `family` 登录 → 打开 `house-3d`：应读到 `house3d-data` 里的真实 plan；`house3d-scans` 是 `require_admin: true`，侧栏不出现 |
| UI 跟随用户语言 | `house3d-admin` 的 onboarding 语言是 `zh-Hans`；浏览器切中文/英文各看一次，语言条只在语言变化后出现，点一下刷新 |
| `panel_custom` YAML 路径可用 | 在沙箱里加一个 YAML mode 的 `panel_custom` dashboard 指向 `/local/house3d/panel.js`，确认能加载（生产不要试） |
| 安装 → 升级 → 刷新拿到新构建 | 按上一节“升级演练”做一遍，确认 `?v=` 变化且页面是新代码 |
| 损坏 plan 能从 `house3d_plan_prev` 恢复 | 用管理员在 `house3d-data` 里把 plan 改成非法 JSON / 删字段，刷新 → 应回退到 `house3d_plan_prev`；测完 reset |

所有会破坏数据的步骤都只允许在这个沙箱里做。

## 网络与镜像的坑（已解决，记录备查）

- Hermes 的 Docker 是 **20.10.24**，不支持 zstd 压缩的 OCI layer；而 `ghcr.io/home-assistant/home-assistant:stable`
  的层全是 `application/vnd.oci.image.layer.v1.tar+zstd`，直接 `docker pull` 会在最后一层报
  `failed to register layer: ... archive/tar: invalid tar header`（下载本身是成功的）。
- 不能升级/重启 Docker 守护进程（`snowluma` 在跑），所以做法是：在 Hermes 上按 manifest 把各层
  用 `curl` 拉下来，`zstd -d` 还原成 `layer.tar`，拼成 legacy `docker load` 归档后导入。
  本次导入的镜像：**ID `af38cf2f6674`，2.48 GB**；`stable` 的 amd64 manifest digest 为
  `sha256:0a3a7badf29b52b8dc757e75f655252735d1b90a6858182befbb70a73161662b`（`docker images` 的
  DIGEST 列显示 `<none>`，因为镜像是 `docker load` 进来的，没有 registry RepoDigest）。
- 拉层时直连 ghcr 的 CDN 会间歇性卡在几 KB/s；用临时 HTTP 代理（本机 LAN 的 Clash，走环境变量，
  不写进任何提交文件、不改守护进程配置）重试即可。
- 生产 HA 不在这台机器上，以上操作没有触碰它。

## 本次验收证据（2026-12-09）

```
# 从 Mac 访问
GET http://192.168.2.64:8124/              -> 200
GET http://192.168.2.64:8124/manifest.json -> 200
GET http://192.168.2.64:8124/api/          -> 401   (未带 token，预期)
GET http://192.168.2.64:8124/local/house3d/panel.js     -> 200
GET http://192.168.2.64:8124/local/house3d/build.txt    -> 200

# 容器（reset 之后）
house3d-ha-sandbox  Up ...  ghcr.io/home-assistant/home-assistant:stable
snowluma            Up 5 weeks  motricseven7/snowluma:latest
snowluma State.StartedAt = 2026-11-01T09:44:15.846531708Z   # reset 前后一致

# 沙箱容器（run/reset 每次都会重建，ID 会变；下面是本次验收最终的那个）
id       18a8f7dff48775f6d61da5eefefc4a538a9879f990c2d872a5fb90d4edd653cf
image    sha256:af38cf2f6674a6337d1a16fd7f8ec9f27bea24152d278c341afeed2cc40f78a9
ports    0.0.0.0:8124->8123/tcp
tz       TZ=Asia/Shanghai
volume   /home/vulcan/house3d-sandbox/config -> /config
restart  no

# HA 与实体
HA 2026.12.1
/api/config -> location "House 3D Sandbox", 31.2304/121.4737, Asia/Shanghai, zh-Hans, metric, CN/CNY
home-assistant.log -> 0 条 ERROR
/api/states -> 133 个实体（demo: light/climate/media_player/... 都在，另加两个 template 实体）

# House 3D
build 7f98b2e03df6
资源   module /local/house3d/panel.js?v=7f98b2e03df6
dashboard  house-3d (panel view, custom:house3d-card)、house3d-data、house3d-scans(admin)
用户   house3d-admin(owner, system-admin)、family(system-users, 非管理员)
family 用 /auth/login_flow 登录实测 create_entry 成功
```

## 目录

```
sandbox/
  run.sh                  # 启动/重建沙箱容器（只动 house3d-ha-sandbox）
  seed.sh                 # onboarding + 建非管理员账号 + 长期 token -> ~/house3d-sandbox/.env
  reset.sh                # 删容器 + 清 config + 重新播种/启动/onboarding
  config.seed/            # 提交进 git 的种子配置（default_config/demo/template/logger）
  README.zh-CN.md         # 本文件
```

运行时产物（`config/`、`.env`、`www/`、日志）都在 Hermes 的 `~/house3d-sandbox/` 下，不入库。
