# 用 HACS 安装 House 3D（Dashboard / 前端插件）

这是给生产 Home Assistant 的推荐安装方式：**HACS 只下载一个 JavaScript 文件，不需要在 HA 主机上构建、不用 Node.js，也没有 chunks 或 `/local/house3d/` 目录。**

HACS 后端把这类仓库叫 *plugin*，界面上的类别叫 **Dashboard**（旧称 Frontend / Lovelace）。本仓库没有 `custom_components/`，**不要**按 Integration 安装。

## 前提

- 已安装并配置好 [HACS](https://hacs.xyz/)（2.x）。
- 仓库是 **public** GitHub 仓库，并且发布过带 `house3d.js` 附件的 **release**。只有 tag 而没有 release 时，HACS 会退回默认分支找文件；本仓库的发布流程见文末。
- tag 用普通的 `vX.Y.Z`，release 不要是 draft / pre-release，否则 HACS 默认看不到新版本。

## 1. 添加自定义仓库

1. 打开 **HACS** → 右上角 **⋮** → **自定义存储库 / Custom repositories**。
2. URL 填 `https://github.com/kichappa/ha-house3d`。
3. 类别选 **Dashboard**（不是 Integration，也不是 Theme）。
4. 点 **添加 / Add**，然后关掉对话框。

## 2. 安装

1. 在 HACS 里搜索 **House 3D**（或到 **Dashboard** 分类里找），打开仓库。
2. 点右下角 **Download / 下载**，确认版本（默认最新 release）。
3. 安装完成后刷新一次 Home Assistant 页面。

HACS 会做这几件事：

| 动作 | 结果 |
|---|---|
| 从 release 下载 `house3d.js` | `/config/www/community/ha-house3d/house3d.js` |
| 生成 gzip 副本 | 同目录 `house3d.js.gz`，通过 `/hacsfiles/...` 提供，体积更小 |
| 注册前端模块资源 | `/hacsfiles/ha-house3d/house3d.js?hacstag=<仓库id><版本>` |

`?hacstag=` 是 HACS 的缓存标记：升级后它会变，所以不需要手动清 31 天的 `/local` 缓存。

> **HACS 没有自动加资源？**
> 某些情况（YAML 模式资源、旧版 HACS、升级时资源被手动改过）HACS 不会写资源。到
> **设置 → 仪表盘 → 右上角 ⋮ → 资源**，点 **+ 添加资源**：
>
> - URL：`/local/community/ha-house3d/house3d.js?v=<版本号或任意构建号>`
> - 资源类型：**JavaScript 模块 / JavaScript Module**
>
> `/local/community/...` 和 HACS 注册的 `/hacsfiles/...` 指向同一个文件；前者没有 gzip 和自动换版本，所以升级后要自己改 `?v=`。YAML 模式则在 `configuration.yaml` 的 `lovelace.resources` 里加同样一条。

## 3. 添加卡片

模块会注册两个自定义元素：

| 元素 | 用途 |
|---|---|
| `<house3d-card>` | 仪表盘卡片 `type: custom:house3d-card`（推荐） |
| `<house3d-panel>` | `panel_custom` 侧栏面板，`embed_iframe: false` |

### 方式 A：panel 视图 + 卡片（推荐）

新建一个仪表盘（或视图），视图类型选 **Panel**，加一张卡片：

```yaml
type: panel
title: House 3D
cards:
  - type: custom:house3d-card
```

`type: panel` 让卡片拿到确定的高度，3D 舞台会铺满内容区。普通网格/masonry 视图也能用，只是舞台高度改为 `min(70vh, 640px)`。

### 方式 B：`panel_custom` 侧栏面板

```yaml
panel_custom:
  - name: house3d-panel
    sidebar_title: House 3D
    sidebar_icon: mdi:home-floor-3
    module_url: /local/community/ha-house3d/house3d.js
    embed_iframe: false
    require_admin: false
```

如果你用的是 HACS 的 `/hacsfiles/` 资源，`module_url` 也可以写
`/hacsfiles/ha-house3d/house3d.js?hacstag=<...>`；两种路径加载的是同一份文件。

加好以后打开 `/house-3d`（或在侧栏点 **House 3D**）。第一次启动会看到内置 demo（见下节）。

## 4. 升级

1. **HACS → House 3D → Update / 重新下载**，选新版本。
2. HACS 覆盖 `house3d.js`、重新生成 `.gz`，并把资源 URL 的 `?hacstag=` 换成新值。
3. 浏览器硬刷新一次（`Ctrl/Cmd + Shift + R`）。

仪表盘、卡片 YAML 和已保存的户型都不用动。若你走的是手动 `/local/community/...` 资源，需要自己把 `?v=` 改成新版本号才能绕过 HA 对 `/local` 的 31 天缓存。

## 5. 卸载

1. **HACS → House 3D → Remove / 移除**。HACS 会删掉 `/config/www/community/ha-house3d/` 里的文件并移除它注册的资源。
2. 从仪表盘里删掉 `custom:house3d-card`（或 `panel_custom` 配置），否则页面会报
   `Custom element doesn't exist: house3d-card`。
3. 如果之前手动加过 `/local/community/ha-house3d/house3d.js` 资源，到 **设置 → 仪表盘 → 资源** 里删掉。

**户型不会丢。** 户型存在 HA 的隐藏仪表盘 `house3d-data` 里（`.storage/lovelace.house3d_data`），不在 `www/community` 下；卸载 HACS 插件、重装、换版本都会继续读同一份。要彻底清掉，需另外删这个隐藏仪表盘的数据。

## 6. 第一次启动：内置 demo

HACS 只装一个 `house3d.js`，不会带 `plans/demo.json`。所以 demo 户型被**编译进了 JavaScript 文件**：

- 还没在 HA 里保存过户型时，打开页面显示内置的 **Demo Home**（程序化 3D 模型 + 模拟设备），不会去请求 `plans/demo.json`，网络面板里没有 404。
- 在编辑器里点 **Save & apply** 后，户型写进 `house3d-data`；之后**任何用户、任何一次启动都以保存的户型为准**，内置 demo 只作为第一次的兜底。
- 想临时再看 demo：在地址后加 `?plan=demo`（例如 `/house-3d?plan=demo`）。这会绕过已保存户型，但不会删除它。
- 资源全部内置：没有外部字体、图片或 CDN 请求；3D 模型、图标和样式都在这一个文件里。

## 7. 排查

| 现象 | 检查 |
|---|---|
| HACS 里搜不到 / 加不了仓库 | 仓库必须 public；`hacs.json` 在仓库根；release tag 形如 `v1.2.3` 且附件名正好是 `house3d.js`；类别选 Dashboard |
| 卡片空白、控制台 `Custom element doesn't exist` | 资源没加载：**设置 → 仪表盘 → 资源** 里是否有 module 类型的 `.../house3d.js`；直接访问该 URL 应返回 JS，而不是 404 |
| 升级后还是旧界面 | 硬刷新；确认资源 URL 的 `?hacstag=` / `?v=` 已变化；HACS 覆盖文件后 `.gz` 会重新生成 |
| `house3d-data` 读不到 | 用管理员打开一次；非管理员只有读权限，保存户型需要管理员 |
| 想确认装的是 HACS 布局 | 浏览器网络面板里模块来自 `/hacsfiles/ha-house3d/house3d.js` 或 `/local/community/ha-house3d/house3d.js`，且没有额外的 chunk/CSS 请求 |

## 8. 维护者：发布与本地演练

发布（GitHub Actions，`.github/workflows/release.yml`）：

```sh
git tag v1.0.0 && git push origin v1.0.0
```

workflow 会 `npm ci` → `npm run build:hacs`（`web/vite.hacs.config.js`，`inlineDynamicImports` + 全部 CSS 内联）→ 检查 `dist-hacs/` 里**只有一个** `house3d.js` → 用 `GITHUB_TOKEN`（`contents: write`）创建/更新 release 并附上该文件。tag 不要用 draft/pre-release，除非你明确只想让开了 beta 的用户装。

> 注意：`inlineDynamicImports` 会把原本懒加载的 `main.js` 也变成随 bundle 一起执行。因此 `panel-entry.js` 设置 `window.__HOUSE3D_EMBEDDED__` 阻止 `main.js` 自己启动，并在卡片挂载时调用 `start(<卡片的 #app>)`。改入口时不要把这段启动逻辑移回 `main.js` 顶层，否则单文件构建会在卡片出现之前用空挂载点启动。

本地沙箱演练（不发布也能验证 HACS 布局）：

```sh
cd web && npm run build:hacs && cd ..
# 把单文件装进沙箱容器的 /config/www/community/ha-house3d/，并把资源指向它
tools/install-hacs.sh --ssh hermes-debian --container house3d-ha-sandbox \
  --ha-url http://192.168.2.64:8124 --token-file /path/to/.env
```

资源 URL 形如 `/local/community/ha-house3d/house3d.js?v=<sha256 前 12 位>`；脚本会打印实际使用的地址。验证完记得把资源换回原来的 `/local/house3d/panel.js?v=...`（或按你的生产方案保留 HACS 布局）。

`hacs.json` 只有 HACS Dashboard 插件认识的键：

```json
{
  "name": "House 3D",
  "filename": "house3d.js",
  "render_readme": true
}
```
