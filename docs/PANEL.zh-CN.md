# 面板与中文（产品线改造说明）

本文记录这个 fork 相对上游 `kichappa/ha-house3d` 的两项结构性改造：**原生面板/卡片**（不再用 iframe）
和**中文界面**。安装方式、构建产物和已知限制都在这里。

![中文面板](media/zh-panel.png)

## 1. 不再用 iframe：`panel.js` + `<house3d-card>`

上游的做法是在 Lovelace 视图里放一张 `iframe` 卡片，页面再伸手到父窗口里拿 `hass`。这要求同源、
要往父页面注入 CSS 做全屏（`kiosk.js`），而且每次构建都得换 URL 绕过 HA 对 `/local` 的 31 天缓存。

现在构建会额外产出一个**稳定文件名**的模块 `dist/panel.js`，由 Home Assistant 作为前端资源加载，
注册两个自定义元素：

| 元素 | 用途 |
|---|---|
| `<house3d-card>` | 仪表盘卡片：`type: custom:house3d-card`（`setup_dashboard.py` 默认写这个） |
| `<house3d-panel>` | `panel_custom` 侧栏面板（`embed_iframe: false`） |

Home Assistant 会把实时的 `hass` 对象作为属性赋给元素，并在每次状态变化时重新赋值；元素把它放到
`window.__HASS__`，`web/src/ha.js#getHass()` 优先读这里，其余代码完全不用改。CSS 只作用于
`#app` / `.house3d-overlay` 内部，`html, body` 规则只在独立页面（`index.html`，带 `house3d-host` 类）生效，
所以不会重排 Home Assistant 自己的页面。

编辑器和拍照扫描页改为**覆盖层**（`position: fixed`）打开，关闭时移除覆盖层并恢复 3D 渲染，
整个过程不再导航离开 HA 页面。两个模块的 `bootEditor()` / `bootScan()` 都返回一个 `dispose()`，
`panel-entry.js` 在移除覆盖层**之前**（以及面板元素的 `disconnectedCallback` 里）调用它：清掉本次
打开创建的定时器、`setInterval`、`requestAnimationFrame`、window/document 监听、`ResizeObserver`、
未上传完的照片引用，并释放编辑器预览的 3D 世界。模块级、随页面生命周期存在的监听（例如
`editor.js` 里唯一的 `pagehide`）不受影响，反复打开/关闭不会累积。

独立页面模式（`index.html?mode=editor`）仍然保留，方便开发。

### 卡片尺寸规则

| 场景 | 行为 |
|---|---|
| `<house3d-panel>`（侧栏面板） | 始终 `height: 100%`，铺满 Home Assistant 给的面板区域 |
| `<house3d-card>` 在 **panel 视图**里 | 父容器有确定高度，`height: 100%` 生效，全幅铺满（`setup_dashboard.py` 默认就是这种） |
| `<house3d-card>` 在**普通卡片视图**（网格 / masonry）里 | 父容器高度为 auto，`height: 100%` 退化为内容高度；卡片改用 `min-height: min(70vh, 640px)` 作为舞台高度 |

`@media (max-height: 560px)`（手机横屏等矮窗口）时改用 `min-height: calc(100vh - 64px)`，即
「窗口高度减去 HA 顶栏」，避免 70vh 在横屏下把 3D 舞台压得太小。`70vh` 和这个矮窗口回退值都
不超过 panel 视图分到的高度（约 85–90vh），所以 panel 视图的全幅布局不受影响。另外
`house3d-card` 内部用 flex 让 `#app` 长到最小高度，所以旧版“普通卡片里 3D 只剩一条”的情况不会再
出现——不再强制要求 `layout: panel`。

### 模块地址契约（`panel.js` + `?v=<build>`）

Home Assistant 把 `panel.js` 当作**前端资源（frontend resource）**加载，不是一个 HTML 页面，所以
下面几条是这个 fork 的安装契约：

1. **文件名稳定**：`web/vite.config.js` 固定输出 `dist/panel.js`（其余代码在 `dist/assets/<name>-<hash>.js`）。
   资源 URL 永远是 `.../panel.js`，升级不会换路径，HA 里不需要重建资源。
2. **`?v=<build>` 来自 `dist/build.txt`**：`tools/install.sh` 构建后写 `web/dist/build.txt`
   （`panel.js` 的 sha256 前 12 位），再把 `dist/` 拷到 HA 的 `/config/www/house3d/`
   （`build.txt` 一起过去）。Home Assistant 对 `/local` 有 31 天浏览器
   缓存，只有 query 变化才会重新抓取；`setup_dashboard.py` 读 `dist/build.txt` 拼出
   `/local/house3d/panel.js?v=<build>`，不会退回 `?v=1`（拿不到 build 号就直接报错退出）。
3. **资源类型必须是 `module`**：`panel.js` 是 ES module（动态 `import()` 编辑器/扫描页）。用
   `lovelace/resources/create` 时传 `res_type: "module"`；写成 `js` 会在动态 import 处报错。
4. **每个 HA 实例只注册一条**：`setup_dashboard.py` 按去掉 query 的路径查找已有资源并**原地更新**
   URL，不会重复创建。手动在「设置 → 仪表盘 → 资源」里添加时也只加一条
   `/local/house3d/panel.js?v=<build>`；同一个模块被不同 `?v=` 加载两次会执行两遍。
5. **升级流程固定两条命令**：
   ```sh
   tools/install.sh root@homeassistant.local:/config/www/house3d   # 拷贝 dist + 写 build.txt
   HASS_URL=... HASS_TOKEN=... python3 tools/setup_dashboard.py    # 更新 ?v= 与 dashboard
   ```
   先 `install.sh` 再 `setup_dashboard.py`，顺序反了会把旧的 build 号写进资源 URL。
6. **`panel_custom` 的 YAML 方案**（见下）不走资源注册，但 `module_url` 同样建议带 `?v=`：
   ```yaml
   module_url: /local/house3d/panel.js?v=<build>
   ```
   否则 HA 页面在 31 天缓存内可能一直用旧构建。`panel_custom` 只注册 `<house3d-panel>` 到侧栏，
   不会自动创建仪表盘；仪表盘卡片仍需 `setup_dashboard.py` 或手写 `custom:house3d-card`。

### 安装

```sh
tools/install.sh root@homeassistant.local:/config/www/house3d
HASS_URL=http://homeassistant.local:8123 HASS_TOKEN=<长期令牌> python3 tools/setup_dashboard.py
```

`setup_dashboard.py` 现在会：

1. 把 `/local/house3d/panel.js?v=<构建号>` 注册为 **module** 前端资源（已存在则更新 URL，用来绕缓存）；
2. 把 `house-3d` 仪表盘写成「一个 panel 视图 + `custom:house3d-card`」，保留你自己加的其它视图；
3. 把计划库 `house3d-data` 改为**所有用户可读**（写入仍由 `saveStoredPlan` 里的管理员判断把关），
   这样家里的非管理员账号看到的是真实户型，而不是演示户型。

### 也可以用 YAML 的 panel_custom

```yaml
panel_custom:
  - name: house3d-panel          # 必须是已注册元素名：house3d-panel 或 house3d-card；要带连字符
    sidebar_title: House 3D
    sidebar_icon: mdi:home-floor-3
    url_path: house-3d
    module_url: /local/house3d/panel.js
    embed_iframe: false
    require_admin: false
```

改完需要重启 Home Assistant。`name` 会变成元素标签，必须是 `house3d-panel`（或 `house3d-card`）——`house3d` 没有连字符，不是合法的自定义元素名。面板模式下同样享受原生 `hass`，编辑器和扫描页照样以覆盖层打开；`panel_custom` 的 `ha-panel-custom` 外层高度是 auto，`house3d-panel` 会自己撑满 100vh。

## 2. 中文界面

![中文编辑器](media/zh-editor.png)

- **语言来源**：`?lang=zh`（会记住）→ Home Assistant 用户语言（`hass.language`）→ 浏览器语言。
  任何 `zh` 开头都按中文处理，其余按英文。
- **字典位置**：`web/src/i18n.js`。键是源码里的英文原文，值是译文；缺条目自动回落英文，不会漏字或报错。
- **静态文案**：`h()`（`web/src/ui/dom.js`）在渲染文本和 `title` / `aria-label` / `placeholder`
  时自动查字典，所以加一句翻译只需要往字典里加一行，不用改调用点。
- **动态文案**：带数字/时间的句子用 `t('共 {n} 盏', { n })`，例如
  `tf('{on} of {total} on', …)`、`tf('off in {time}', …)`；时长用 `timers.js#spoken()`，中文输出「2 小时 5 分」。
- **不翻译的内容**：户型名、房间名、设备名、场景名——这些是用户数据（来自 `demo.json` 或 HA 实体名）。
  字典里恰好有同名键时（例如房间就叫 “Home”），自动翻译会把用户数据也翻掉，所以这些名字
  一律用 `h(..., { i18n: false }, name)` 渲染（元素的 `title` / `aria-label` 一起跳过），不要
  把用户数据直接交给 `tr()` / `t()`。动态句子用 `t('...{name}...', { name })` 插入的是原值，
  不会查字典，是安全的。内置楼层名（Ground floor…）由 `floorText()` 单独处理：只有这些默认
  值会翻译，用户改过的楼层名保持原样。
- **切换语言**：`setLang` 会通知 `onLangChange`。面板和已打开的编辑器不再重排（字符串是渲染时
  写入的），而是在顶部显示「语言已更改 · 点击应用」，点一下刷新即可；不会静默保留旧语言。

界面截图：`docs/media/zh-panel.png`（面板）、`docs/media/zh-editor.png`（编辑器覆盖层）。

## 3. 已知限制 / 下一步

| 项目 | 现状 |
|---|---|
| 编辑器文案覆盖 | 面板、编辑器、连接页、Tuya 登录流程、扫描任务状态、校验报错均已进字典（M3.3）；英文界面也只显示英文 |
| 语言切换 | 面板/编辑器不重排，顶部出现「语言已更改 · 点击应用」，点一下刷新（M3.4 部分完成，见路线图决定 13） |
| 浅色主题 | 界面仍是作者设定的深色；浅色 chrome 需要整套配色与对比度评审，M3.8 已跳过（决定 16） |
| 无障碍 | 编辑器行支持 Enter/Space；详情/确认是 `role="dialog"`，焦点进出并用 Escape 关闭；状态与提示是 `aria-live`。减少动态效果会跳过 3D 入场与 CSS 动画，WebGL 墙体下沉仍在 `three/`（M3.7 部分） |
| 单位 | 计划、界面与引擎保持 °C；华氏（或开尔文）安装只在 Home Assistant 边界换算（M3.6） |
| 缓存 | `panel.js` 是稳定文件名，靠 `?v=` 更新（见上面的「模块地址契约」）；`setup_dashboard.py` 每次安装后必须重跑 |
| 卡片尺寸 | panel 视图里 `height:100%` 铺满；普通卡片视图退化为 `min(70vh, 640px)`（详见「卡片尺寸规则」），不再需要 `layout: panel` |
| 旧 iframe 路径 | `index.html?v=` 仍可用，便于回退与对照 |
| 测试 | CI 有构建 + `check_plan.py`；M3 的面板/编辑器验收用本地 harness 与 headless Chrome 完成，未提交自动化用例 |

## 4. 开发与验收

```sh
cd web && npm ci
npm run dev            # 独立页面：http://127.0.0.1:5199/index.html?lang=zh
npm run build          # dist/：index.html + panel.js + hashed chunks
python3 ../tools/check_plan.py public/plans/demo.json
```

面板模式的本地验证：把 `dist/` 用任意静态服务器跑起来，打开一个包含
`<house3d-card style="display:block;height:100vh">` 并 `import('./panel.js')` 的页面即可；
没有 `hass` 时会用演示户型，3D、卡片布局、语言切换都能验证。
