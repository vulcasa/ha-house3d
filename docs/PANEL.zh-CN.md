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
整个过程不再导航离开 HA 页面。独立页面模式（`index.html?mode=editor`）仍然保留，方便开发。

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
  - name: house3d
    sidebar_title: House 3D
    sidebar_icon: mdi:home-floor-3
    url_path: house-3d
    module_url: /local/house3d/panel.js
    embed_iframe: false
    require_admin: false
```

改完需要重启 Home Assistant。面板模式下同样享受原生 `hass`，编辑器和扫描页照样以覆盖层打开。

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
| 缓存 | `panel.js` 是稳定文件名，靠 `?v=` 更新；`setup_dashboard.py` 每次安装后必须重跑 |
| 卡片尺寸 | 卡片铺满仪表盘 panel 视图；若放进普通卡片网格，需要用 `layout: panel` 或给它足够高度 |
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
