# 自定义柜体（Custom cabinet）研究与实现方案

> 状态：决策稿 + 可运行原型。分支 `feat/cabinet`，原型见第 8 节与 `web/src/three/cabinet.js`。
> 目标不是把编辑器做成 CAD，而是让「一个柜子」从 7 个写死的目录类型，变成**一条带尺寸和门板分格的
> 参数化家具**，并且不破坏现有户型文件、AI 编辑和平面图检查。
>
> **实现状态（MVP，分支 `feat/cabinet-build`）**：`cabinet` 已是正式目录类型，`three/cabinet.js`
> 是唯一的布局/几何来源；`normalize()` 兜底与 warning、`plan-edit.js` 白名单、编辑器柜体面板、
> 平面图分格、贴墙/并排吸附、`check_plan.py` 上下叠例外、`config.js` 台面设备均已接入；样板间见
> `web/public/plans/cabinet-showroom.json`。**未做**：开门动画、用户预设、转角柜、拖分隔线、
> 台面开孔、嵌入式家电；`vanity` 目前只是带台面的柜体（台盆/镜柜仍属二期）。

![柜体原型：衣柜、边柜、厨房地柜 + 吊柜](media/cabinet-proto.png)

---

## 0. 结论（TL;DR）

1. **数据模型**：新增**一个**家具类型 `cabinet`，平铺在现有 furniture item 上：`family`（6 种柜族）
   + `width/depth/height/plinth/top` + `modules[]`（从左到右的门 / 抽屉组 / 开放格）。不引入
   `parts[]` 盒子列表，也不按柜族拆成多个 type。约 200 字节一个柜子，缺省字段回落到柜族预设。
2. **UX**：Add 列表加「自定义柜体」，添加后**直接复用现有 3D 预览**做实时预览；参数面板是检查器里的
   一段（柜族 6 选 1、宽/深/高滑杆、模块条、颜色、拉手），手机上就是现有底部 sheet，不新开页面、
   不做逐块编辑。
3. **渲染**：程序化拼装——箱体 5 块板 + 踢脚 + 台面 + 每格门板/抽屉面板 + 拉手；3 mm 门缝是「像柜子」
   的关键。4 个柜子约 48 个 box，现有 `batchStatic()` 会按材质合并，实测整间样板间 34 个 draw call。
4. **MVP 范围**：5 个柜族（衣柜 / 厨房地柜 / 吊柜 / 高柜 / 边柜-TV 柜），等分模块 + 数字改宽、
   颜色、拉手、台面、贴墙吸附、整排对齐。**不做**转角柜、开门动画、内部层板编辑、浴室柜（二期）。
   约 6–8 人日。
5. **最大风险**：`furniture.js` / `config.js` / `editor.js` 正被其他 agent 改，这三处恰好是新柜体
   必须碰的注册点；其次是 `plan-edit.js` 的白名单会**静默丢掉** `modules` 等新字段。

---

## 1. 今天柜子是怎么做的

目录里已经有 7 种「柜子」，但都是**一个盒子 + 几条缝**，没有门、没有分格：

| 类型 | 尺寸参数 | 造型 | 问题 |
|---|---|---|---|
| `wardrobe` | width(1.6), height(2.1) | 一个 0.6 m 深的盒子 + 竖向缝线 | 门缝是画的；不能抽屉、不能分格；深度写死 |
| `kitchen` | width(3), upper(true) | 下柜 0.86 h + 台面 + 水槽/灶块，吊柜 0.72 h | 下柜和吊柜绑在一个 item 里；门数量按宽度取整；不能一排混合抽屉 |
| `sideboard` | width(1.6) | 0.6 h × 0.42 d 木盒 + 4 条缝 + 摆件 | 没有拉手/台面；深度写死 |
| `vanity` | width(1.0) | 台盆 + 镜子 + 2 条缝 | 不能换模块；镜子位置写死 |
| `dresser` | width(1.3) | 白盒 + 3 条横缝 | 同上 |
| `tvStand` | width(1.5) | 低柜 + 3 条缝 | 同上 |
| `bookshelf` | width(1.0), height(1.8) | 有真实层板和书 | 不是柜门类 |

一个家具类型要在 **9 个地方**登记，这就是「加一个 type」的真实成本：

| 位置 | 作用 | 加柜体时 |
|---|---|---|
| `web/src/three/furniture.js` `builders` | 3D 造型 | 新增 builder（原型放在 `PROTOTYPE_BUILDERS`） |
| 同文件 `FURNITURE_TYPES` | 编辑器/Add 列表/AI 的目录 | **不进**（原型故意不注册，见第 8 节） |
| 同文件 `footprint()` | 平面图 2D 占地 | 加 `case 'cabinet'` |
| `web/src/config.js` `SURFACE_TOP/SIZE/W` | 小设备能站在哪些家具上 | 二期：地柜台面要能放水壶/电视 |
| `web/src/editor/editor.js` `addable()` / `TYPE_LABEL` | Add 按钮、类型下拉、行标题 | 加一项 |
| `editor.js` 家具检查器 | 尺寸/颜色编辑 | 加一段柜体面板 |
| `web/src/agent/plan-edit.js` `FURNITURE_KEYS` / `FURNITURE_GUIDE` | AI 改户型时的字段白名单 | **必须加字段**，否则 AI 一次编辑就把 `modules` 丢光 |
| `tools/check_plan.py` `sizes` / `WALL_MOUNTED` / `HEIGHT` | 校验器（独立实现） | 加柜体尺寸 + 靠墙规则 |
| `web/src/i18n.js` | 中文 | 加柜族/控件词条 |

**产品边界**：柜体是「家具体积 + 正面分格」，不是橱柜设计软件。用户要的是「我家这面墙放得下、
看起来像我买的那个柜子」，不是「每块板 18 mm、封边 1 mm、阻尼铰链型号」。

---

## 2. 产品范围

### 2.1 柜族（family）与参数

6 个柜族的**几何和交互完全一样**，只是默认值不同——所以是 `family` 字段，不是 6 个 type。

| family | 中文 | 默认 W×D×H | 踢脚 | 台面 | 默认分格 | 主要用途 | 版本 |
|---|---|---|---|---|---|---|---|
| `wardrobe` | 衣柜 | 1.8 × 0.60 × 2.20 | 0.08 | — | 门,门 | 卧室、玄关 | MVP |
| `base` | 厨房地柜 | 1.8 × 0.60 × 0.88 | 0.10 | 0.03 | 门,门,抽屉×3 | 厨房 | MVP |
| `wall` | 厨房吊柜 | 1.8 × 0.35 × 0.72 | — | — | 门,门 | 厨房（`y` 挂高） | MVP |
| `tall` | 高柜 | 0.9 × 0.60 × 2.10 | 0.10 | 0.03 | 门 | 冰箱/烤箱高柜 | MVP |
| `sideboard` | 边柜 / 电视柜 | 1.6 × 0.45 × 0.55 | 0.06 | — | 门,开放,门 | 客厅、餐厅 | MVP |
| `vanity` | 浴室柜 | 0.9 × 0.48 × 0.82 | 0.10 | 0.03 | 门,抽屉 | 卫生间 | 二期（要台盆开孔 + 镜） |

**每个实例可改**：`width` `depth` `height`（高度含踢脚和台面）、`plinth`（0 = 落地）、`top`（颜色；
`false` = 不要台面）、`color`（门板色）、`body`（箱体色）、`handle`（`bar`/`knob`/`none`）、
`modules[]`（数量 ≤ 12，每格宽度可不等）、以及原有的 `pos`/`rot`/`y`/`level`。

**内置预设 = family 的默认值**（代码里的一张表，见上表）。用户预设「我的柜体」放二期（4.5 节）。

**明确不做（至少这一轮）**：

| 不做 | 原因 |
|---|---|
| 转角柜 / L 形 / 斜角柜 | `footprint()`、`check_plan`、吸附都假设轴对齐矩形；要一整套多边形占地的改造 |
| 台面开孔（水槽/灶） | 现成 `kitchen` 已经画了水槽和灶；自定义柜不抢这个语义 |
| 家电嵌入（烤箱/洗碗机/冰箱门板） | 会引入「家电与柜体联动」，超出家具范围；用现有设备模型摆在旁边 |
| 内部结构编辑（层板高度、挂衣杆、抽屉内胆） | 门关着看不见；等能做「开门」再说 |
| 每块门板单独改色/改拉手位置 | 这是 CAD；要就换整套柜子 |
| 玻璃门 / 曲面 / 开放衣帽间 | 造型成本高、场景少 |

### 2.2 预设 vs 每实例参数

| | 放哪 | 内容 |
|---|---|---|
| **内置预设** | 代码（`CABINET_FAMILIES`） | 默认 W/D/H、踢脚、台面、默认模块、默认颜色 |
| **每实例参数** | 户型文件里的那个 furniture item | 上面「可改」的全部字段 |
| **用户预设「我的柜体」** | 二期：户型文件顶层 `presets[]`（见 4.5） | `{id, name, spec}`，`spec` 就是同一组字段 |

---

## 3. 数据模型（推荐 B：一个 type + 模块条）

### 3.1 三个方案对比

| 方案 | 写法 | 优点 | 缺点 | 结论 |
|---|---|---|---|---|
| **A. 通用 `parts[]`** | `parts:[{role:'side',size:[.018,2.1,.6],pos:[...],mat:'#fff'}, …]` | 任意造型；一套模型画所有家具 | 一个 2 m 衣柜要 10–20 条、一条 5–6 个字段；厨房一排 6 个柜子 4–6 KB；没有不变量（门宽、缝、台面要手算且永远不同步）；编辑器无法提供「平分」；AI 一定写错；2D 平面图没有语义 | 只作为**渲染时**的中间结构，不入户型文件 |
| **B. 一个 `cabinet` + `modules[]`** | `family:'wardrobe'`, `width:1.8`, `modules:[{kind:'door'},{kind:'door'},{kind:'drawer',n:3}]` | 一条 item ≈ 200 B；语义化（编辑器改的就是用户看到的）；缺省回落；不新增顶层数组；老版本读不了也只是不画 | 新家具类型，要 9 处登记（第 1 节）；字段要在 AI 白名单里补 | **推荐** |
| **C. 柜族即 type + 固定格数** | `type:'wardrobe3'`, `doors:3` | 实现最省 | 表达不了「两门 + 三抽屉」这种最常见的柜子；不等宽、开放格全无；类型数量爆炸 | 否 |

B 的关键取舍：**模块条从左到右是一列竖切片**，每片是「门 / 抽屉组 / 开放格」。双开门 = 两个 `door`
切片，不需要第二个概念（`leaves`）；拉手自动落在靠柜体中线的那条边，所以两扇门看起来就是一对。

### 3.2 字段

家具 item 上平铺（和现有 `width` / `upper` / `chairs` 一致）：

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `type` | `"cabinet"` | — | 判别字段 |
| `family` | `wardrobe`\|`base`\|`wall`\|`tall`\|`sideboard`\|`vanity` | `wardrobe` | 只决定默认值和台面/踢脚语义 |
| `width` | m | 柜族默认 | 0.3–3.6 |
| `depth` | m | 柜族默认 | 0.2–0.9 |
| `height` | m | 柜族默认 | 0.3–2.6；**含**踢脚和台面 |
| `y` | m | 0 | 吊柜用；现有字段 |
| `plinth` | m | 柜族默认 | 0 = 无踢脚；前脸内缩 60 mm |
| `top` | `"#rrggbb"` \| `false` | 地柜/高柜/浴室柜：深色 0.03 m；其余无 | 台面颜色；`false` = 无台面 |
| `color` | hex | 柜族默认 | 门板正面色（与目录里其它家具的 `color` 同义） |
| `body` | hex | 门板色 × 0.94 | 箱体/侧板色 |
| `handle` | `bar`\|`knob`\|`none` | `bar` | 拉手样式；位置由分格推导，不单独存 |
| `modules` | array ≤ 12 | 柜族默认 | 从左到右的正面分格 |
| `modules[].kind` | `door`\|`drawer`\|`open` | `door` | 门 / 抽屉组 / 开放格 |
| `modules[].w` | m | 等分 | **只在不等宽时出现**；所有切片都带 `w` 时按比例缩放（改 `width` 会整体回流） |
| `modules[].n` | 1–4 | 3 | 抽屉数（`drawer`） |
| `modules[].shelves` | 0–4 | 2 | 层板数（只对 `open` 生效；门内的层板/挂衣杆在能做「开门」之前不存——看不见的数据不写） |

### 3.3 JSON 例子

**衣柜（两门 + 三抽屉）**：

```json
{
  "type": "cabinet", "family": "wardrobe",
  "pos": [1.6, 0.4], "rot": 0,
  "width": 2.0, "depth": 0.6, "height": 2.2, "plinth": 0.08,
  "color": "#e9e6df", "handle": "bar",
  "modules": [{"kind": "door"}, {"kind": "door"}, {"kind": "drawer", "n": 3}]
}
```

**厨房一排**（三个独立 item；贴墙吸附后天然对齐，见第 6 节）：

```json
[
  {"type": "cabinet", "family": "base", "pos": [4.2, 1.8], "rot": -90,
   "width": 1.5, "depth": 0.6, "height": 0.88, "plinth": 0.1,
   "top": "#2f3338", "color": "#93a48f",
   "modules": [{"kind": "drawer", "n": 3}, {"kind": "door"}]},
  {"type": "cabinet", "family": "wall", "pos": [4.325, 1.8], "rot": -90, "y": 1.45,
   "width": 1.5, "depth": 0.35, "height": 0.7, "color": "#dcd7cd",
   "modules": [{"kind": "door"}, {"kind": "door"}]},
  {"type": "cabinet", "family": "tall", "pos": [3.0, 0.4], "rot": 0,
   "width": 0.9, "depth": 0.6, "height": 2.1, "plinth": 0.1,
   "color": "#c8b9a2", "handle": "knob", "modules": [{"kind": "door"}]}
]
```

**边柜（中间开放格，带一层板）**：

```json
{"type": "cabinet", "family": "sideboard", "pos": [3.5, 0.325], "rot": 0,
 "width": 1.5, "depth": 0.45, "height": 0.55, "plinth": 0.06,
 "color": "#c08f5e", "handle": "knob",
 "modules": [{"kind": "door"}, {"kind": "open", "shelves": 1}, {"kind": "door"}]}
```

**不等宽**（0.6 / 0.9 / 0.3 三个切片，总宽 1.8）：只有带 `w` 时才会不等分；改 `width` 时按比例回流。

```json
{"type": "cabinet", "family": "wardrobe", "width": 1.8,
 "modules": [{"kind": "door", "w": 0.6}, {"kind": "drawer", "w": 0.9, "n": 2}, {"kind": "open", "w": 0.3, "shelves": 2}]}
```

### 3.4 容错与归一化

原则：**读取宽容、写入精确**。`normalize()` 只做校验/兜底并记 warning，**不改写用户数据**——
编辑器每次击键都会跑 `normalize`，如果它把 `width` 悄悄改掉，用户就永远打不出 0.55。

| 情况 | 处理 |
|---|---|
| `family` 不认识 | 落到 `wardrobe`，warning `unknownCabinetFamily`（与灯/门/墙的未知枚举一致） |
| `modules` 缺失/空/超 12 格 | 用柜族默认 / 截断到 12 |
| `kind` 不认识 | 当 `door` |
| `width/depth/height/plinth` 越界或非数字 | **builder 里 clamp**（0.3–3.6 / 0.2–0.9 / 0.3–2.6 / 0–0.3），文件原值保留 |
| `w` 之和 ≠ `width` | 按比例缩放到 `width`（不写回文件） |
| `top` 比柜子还高 | `top = max(0, min(top, height - plinth - 0.12))`，保证门有高度 |
| 未知的额外字段 | 保留（round-trip 不丢） |

**对现有户型零影响**：没有 `cabinet` 的户型走原来的路径（`builders` 命中、`footprint` 命中旧 case、
`check_plan` 的尺寸表不变）；唯一改到的公共逻辑是 `check_plan` 的「两个柜子可以上下叠」例外，它只对
`type: "cabinet"` 生效，不影响任何现有家具。

### 3.5 迁移、往返与各读取方

**不升 `house3d_format`，也不加 `migrate()` 分支**。这是纯增量：老数据没有 `cabinet`，新数据老版本
只是「不认识这个家具类型」。

| 路径 | 行为 |
|---|---|
| 编辑器保存 | 保存的是整个 `doc`，柜体字段**原样写回**（即使编辑器还不会编辑它） |
| 导出 / 导入 | `download()` 是 `JSON.stringify(doc)`，导入走 `?plan=` / HA 存储，均无损 |
| HA 存储 | `house3d_plan` 里就是这条 item，无额外键 |
| 老版本打开 | `buildFurniture` 打印 `unknown furniture type "cabinet"` 并跳过 → 柜子不画但数据还在；旧编辑器的类型下拉显示空白，用户不去动就不会丢。**要在 release note 里说明** |
| AI 编辑（`plan-edit.js`） | **必须**把 `family/plinth/top/color/body/handle/modules` 加进 `FURNITURE_KEYS`，并在 `FURNITURE_GUIDE` 里写一行；否则 `cleanFurniture` 会把它们全丢掉（这是最容易埋的坑） |
| `check_plan.py` | 独立实现：`sizes` 加柜体 W/D、`WALL_MOUNTED` 加 `cabinet`、`HEIGHT` 用 `y + height`；重叠判定要允许「上下叠」（吊柜在地柜上方，见 6.5） |
| SVG 平面图 | `footprint()` 返回 `[width, depth]`，再加模块分隔线（见下面的「平面的画法」）；选中时的旋转手柄/前脸短线沿用现有逻辑 |

**平面的画法**：现有 `p-furn` 是「矩形 + 正面短线」。柜体额外画 `modules` 的分隔线即可（本地坐标
`x0-w/2 … x1-w/2`），开放格可以用一条浅色带；抽屉不画横线（平面图尺度下太碎）。

**为什么不用 `parts[]` 存**：`parts[]` 是渲染器的中间表示。把它写进文件会让「改总宽」变成一次
几何重算（所有板的 x 都要改），而 `modules[]` 让「改总宽」只是换一个数——这正是编辑器滑杆要的。

---

## 4. 编辑器 UX

### 4.1 入口

`addable()` 是 Mac 底部工具条和手机 Add 面板共用的数组，加一项即可：

```js
['cabinet', 'box', 'Custom cabinet', () => add('furniture', { type: 'cabinet' })],
```

- **Mac**：工具条本来就能横向滚动（房间/灯/开关/插座/设备/空调/门/窗/楼梯/家具），加第 11 个
  「自定义柜体」；图标用 `box`（lucide Box 已在 `icons.js`）。
- **手机**：Add 面板的网格多一格，4 行 × 3 列仍然放得下。
- 点击后：在当前房间的中心偏空处插入一个 `wardrobe` 默认柜（贴最近墙，见第 6 节），选中它，
  检查器直接滚到「柜体」这一段；3D 预览（右侧/手机 3D 按钮）立刻显示。

### 4.2 面板结构（复用检查器，不新开页面）

```
柜体
  柜族   [衣柜] [地柜] [吊柜] [高柜] [边柜]        ← 5 选 1（浴室柜在二期）
  宽  [———●————] 1.80 m     高 [——●——————] 2.20 m
  深  [——●——————] 0.60 m     踢脚 [—●———] 0.08 m  (地柜/高柜/边柜)
  台面 [色块] 0.03 m  (地柜/高柜；关 = 无)
  ── 正面分格 ───────────────────────────────
  [ 门 0.60 ][ 门 0.60 ][ 抽屉×3 0.60 ]   ＋门 ＋抽屉 ＋开放   平分
  ── 颜色与拉手 ─────────────────────────────
  门板 [■] #e9e6df   箱体 [■] #dedad2
  拉手 (无) (横条) (圆钮)
```

- 实现上就是 `renderInspector()` 里 `kind === 'furniture'` 分支加一个
  `if (item.type === 'cabinet') nodes.push(cabinetSection(item))`；`cabinetSection` 是一个独立函数，
  用现有的 `section()/bind()/row()/choice()/number()`，不新增编辑器框架。
- **实时预览**：滑杆 `input` 事件 → `snapshot()` + 改字段 + `touch({ inspector: false })`。现有预览
  本来就是「每次改动重建 furniture group」，所以柜子参数一变就重画，**不需要第二套预览渲染器**。
  这和灯色滑杆（`led`）是同一条路径。
- **模块条**：一排 chip，每个显示类型 + 宽度；点 chip 弹出小菜单换 `kind`（门/抽屉/开放）并设
  `n`/`shelves`；末尾 `＋` 加一格；`平分` 清掉所有 `w`。**不等宽**在 MVP 用 chip 里的数字输入
  （0.05 m 步进），拖分隔线放二期（见 7.2）。
- 柜族切换：把尺寸/踢脚/台面/模块**重置为该柜族默认值**（一次 undo 可回），颜色和拉手保留。

### 4.3 手机 / 面板

- 检查器已经是底部 sheet（peek/full 两档，可拖），柜体段直接放进去；**模块条放在数字前面**，因为
  用户先决定「几个门/几个抽屉」，再微调尺寸。
- 模块条 `overflow-x: auto`、`-webkit-overflow-scrolling: touch`，chip 高 44 px；滑杆全宽。
- 预览用现有的「3D」工具键切换，不需要在小屏里塞第二个画布。
- 嵌在 HA 面板里时，编辑器是覆盖层（`PANEL.zh-CN.md`），新面板不引入新的 fixed 定位，天然适配。

### 4.4 预设：内置 + 「我的柜体」

- **MVP**：5 个内置柜族 + 「复制」（现有 `duplicate()`，偏移 0.4 m）就够了——把旁边的柜子复制一份
  改宽，是最快的复用方式。
- **二期「我的柜体」**：建议存在**户型文件顶层** `presets: [{ id, name, spec }]`，理由是
  - 户型文件本来就在 HA 里、会同步到手机/面板、导出即带走；
  - `localStorage` 是「这台设备的秘密」，换设备/清缓存就没了，用户会以为丢了；
  - 新建一个 hidden dashboard 要把存储、权限、迁移、清理全做一遍，收益只是一个数组。
  - 纯增量字段：老版本忽略；`normalize` 不解包它；`save()` 原样保留。
  - 注意：`presets` 不进 `plan-edit.js` 的白名单（AI 不写预设），但 `replacePlan` 会保留未知顶层键
    （它只改 `rooms/furniture/…`），确认一下即可。

### 4.5 不做的交互

- 不在 3D 里拖门板/拖层板；不做「双击门板改尺寸」。
- 不在平面图上拖模块分隔线（平面图只显示，不编辑；要改去检查器）。
- 不弹「新建柜体」向导（多一步、没有信息量）；添加即默认柜，再改。

---

## 5. 3D 渲染

### 5.1 部件（一个柜子 = 这些盒子）

| 部件 | 几何 | 说明 |
|---|---|---|
| 踢脚 | W-20mm × `plinth` × D-60mm，前脸内缩 60 mm | 内缩是「像定制柜」的关键；`plinth: 0` 不画 |
| 箱体 | 左右侧板 18 mm、底板、顶板、背板 8 mm | 背板/内侧用更深的颜色，开放格才有「里面」 |
| 台面 | W × `top` × D+20 mm，前缘挑出 20 mm | 地柜/高柜/浴室柜；颜色 `top` |
| 门板 | 每格 1 块，门缝 3 mm（外侧留 1.5 mm）；厚 18 mm | 覆盖式（overlay），盖住箱体前脸 |
| 抽屉面板 | 每格 n 块等分，缝 3 mm | 同样覆盖式 |
| 拉手 | 横条 120×12×20 mm / 圆钮 26 mm | 门：靠柜体中线的边；抽屉：居中靠上；`none` 不画 |
| 开放格 | 层板 n 块（16 mm） | 箱体已经是空的，加层板即可 |

`y` 由现有 `buildFurniture` 设置（吊柜挂高），builder 本身站 `y=0`、朝 `+z`、居中占地——和目录里
其它 builder 的约定完全一致。

### 5.2 伪代码（原型即此实现）

```js
function buildCabinet(item) {
  const L = cabinetLayout(item);          // 纯函数：默认值、clamp、等分/按 w 缩放
  const g = new THREE.Group();
  if (L.plinth > 0) g.add(plinth);        // 内缩
  g.add(leftSide, rightSide, bottom, topRail, back);
  if (L.top > 0) g.add(worktop);          // 前缘 +20 mm
  for (const m of L.modules) {
    if (m.kind === 'door')   g.add(panel(m) + handle(m));
    if (m.kind === 'drawer') for (i of n) g.add(panel(m, i) + handle(m, i));
    if (m.kind === 'open')   for (i of shelves) g.add(shelf(m, i));
  }
  return g;                               // 一个 Group，交给 buildFurniture 摆位/转/阴影
}
```

`cabinetLayout()` 同时给 3D、平面图、编辑器模块条用，保证三处宽度永远一致（这是不做 `parts[]`
的另一个理由：布局只有一个真源）。

### 5.3 材质与颜色

全部走 `kit.js` 的 `mat()` 缓存（同色同粗糙度复用一个材质，批量合并的前提）：

| 部件 | 材质 |
|---|---|
| 门板 | `mat(color, { rough: 0.55 })` 哑光 |
| 箱体 | `mat(body, { rough: 0.7 })`，默认 = 门板色 × 0.94 |
| 内胆/背板 | 门板色 × 0.62，`rough: 0.8`（开放格不发灰） |
| 台面 | `mat(top, { rough: 0.35, metal: 0.1 })` 深色石英石 |
| 拉手 | 横条深色金属；圆钮浅金属 |

不做贴图/木纹：目录里 `WOOD` 也是纯色，加纹理要额外资源，和现有观感不一致。二期可加
`finish: 'matte'|'wood'`（程序化细纹），不做真实木皮。

### 5.4 合并 / LOD / 性能

- 一个柜子 **9–16 个 box**：衣柜（2 门 + 3 抽屉）16 个，地柜（3 抽屉 + 1 门 + 台面）11 个，
  边柜 12 个，吊柜 9 个。4 个柜子 ≈ 48 个 mesh。
- 现有 `three/batch.js` 的 `batchStatic(furniture)` 在低功耗档会把整层家具按「材质 + 投影」合并，
  颜色烘到顶点色；**门板是普通 mesh，会被合并**（MVP 不开门，正合适）。
- 实测（本机 headless SwiftShader，1440×1000，4 个柜子 + 2 盏灯 + 1 窗）：整间房 **34 draw calls**。
  换成 3 m 长的一排 6 个地柜 ≈ 70 个 box，仍然只是同一批合并后的几个 call；几何量 ~6k 三角形，
  对平板不是负担。
- 高画质档不合并时，48–90 个 mesh 也就是 48–90 次 draw call，桌面端没问题；**真正的成本是未来的
  开门动画**：门一旦要转，就不能被合并，得用 `isScope` 把它排除（`world.js` 已支持 scope）。
- 不需要几何 LOD：柜子是低多边形盒子，远处也不会更省。

### 5.5 交互：要不要「点一下开门」？

**现在不做。** 理由：

- 今天 3D 里**家具完全不可拾取**：`world.js` 的 `hitTargets` 只有房间地板和设备（灯/空调），
  家具连 hover 都没有。开门要先加「家具拾取 → 选中态 → 面板 sheet」，这是一整套新交互；
- 开门必须让门绕铰链转 → 门不能进合并批次 → 每个门板一个 scope，低功耗平板上 draw call 和
  matrix 更新都会上去；
- 收益有限：用户看的是「柜子在这面墙好不好看」，不是打开看内部；要看内部，MVP 用 `open` 模块
  （开放格）表达。

**二期做法**（如果真要做）：给 `buildFurniture` 的 Group 加 `userData: { kind:'furniture', index }`，
门板包一个 `pivot` Group（枢轴在铰链边），`world.js` 拾取后 `panel.openSheet({kind:'furniture'})`，
sheet 里一个「开门」开关，`world` 里 0.35 s 旋转；`batchStatic` 用 `isScope` 跳过 pivot。约 2 人日。

---

## 6. 摆放 / 吸附 / 碰撞

### 6.1 现状

- 家具拖动只吸附到 **0.05 m 网格**（`round()`），旋转 15°；**没有贴墙吸附**
  （`ROADMAP.md` M5.3 里「furniture back-snapping」仍是 ◻）。
- 墙板（开关/插座）有贴墙逻辑：`config.js` 的 `snapToWall()`（私有），返回墙线上的点 + 朝向，
  距离 0.6 m 内生效。
- 柜子没有贴墙就会「浮在房间中间」，而且 0.6 m 深的衣柜很容易穿墙——这是柜体体验的头号问题。

### 6.2 贴墙吸附（MVP 必做）

把 `snapToWall()` 提取/导出为 `wallSnap(point, roomParts, openings)`，返回 `{ point, rot, half, normal }`：

```
放下柜子时：
  w = wallSnap(pos, room.parts, openings)
  if w && 角度差(rot, w.rot) < 12° && 背面到墙 < 0.35 m:
     item.rot = w.rot
     item.pos = w.point - w.normal * (w.half + depth/2)   // half: 外墙 0.10 / 内墙 0.05
```

- 背面必须落在墙的**内表面**（房间矩形向内退 `half`），不是墙中线——`check_plan` 的 `TOUCH=0.02`
  就是按内表面算的。
- 已经贴墙的柜子再拖动：只沿墙滑（锁住法向），并吸附到 0.05 m 网格和相邻柜子的边（6.3）。
- 旋转手柄转 90° 后自动重新贴最近墙。

### 6.3 相邻 / 整排

柜体是**独立 item**，不是「一排」对象。这样每个柜子可以单独换色/换拉手/删掉，而整排感由吸附保证：

- **并排吸附**：拖动时如果同墙、同 `depth`、同 `rot`，且侧面间隙 < 0.08 m，把侧面贴到 0（`pos`
  沿墙方向对齐）。
- **台面齐平**：同墙同 family 的相邻柜子，`height` 差 < 0.02 时把台面高度对齐（只改 `height`，
  一次 undo）。
- **「延伸到墙」**（二期，很便宜）：选中柜子 → 沿正面方向算到最近障碍（墙转角 / 门洞 / 相邻柜子）
  的距离，设成 `width`；模块按比例回流（因为 `w` 是权重）。这是「填满一排」最实用的一键操作。

### 6.4 抬高地面 `floorRaise`（另一个 agent 正在加）

- 不依赖它，也不加柜体专用字段。柜子站在 `y` 上，而 `y` 是**相对本层地面**的（`world` 把整层
  group 抬到 `level.elevation`）。所以 `floorRaise` 落地后，只要它作用在房间/楼层上，柜子自动跟随。
- 唯一要确认的集成点：如果新字段是「房间地面抬高」，而 `buildFurniture` 只读 `item.y`，那就要么
  在 `normalize` 里给没有 `y` 的家具补 `room.floorRaise`，要么在 `world` 里把地板和家具一起抬
  （后者更干净，但要连墙一起）。**在 `floorRaise` 合并前，柜体代码不碰它**。
- `check_plan` 的 `y_span()` 已经读 `f.y`，届时也要把 `floorRaise` 加进基准高度。

### 6.5 `check_plan.py` 与 `surfaceUnder`

- `check_plan.py` 把柜体当「靠墙家具」：`WALL_MOUNTED` + `sizes` + `HEIGHT=y+height`。
- **新问题**：吊柜和地柜在平面投影上重叠，2D 检查器会报「overlap」。原型已经修了这条规则：
  两个 `cabinet` 的 `[y, y+height]` 区间不相交就允许重叠（这是家具第一次出现「同一占地、不同高度」）。
- **设备站在台面上**（水壶、电视、音箱）：`config.js` 的 `SURFACE_TOP` 要给 `cabinet` 加一条，
  并且 `SURFACE_SIZE` 要能读每条 item 的 `depth`（现在深度是按类型写死的表）。只让 `base`/
  `sideboard`/`vanity` 当台面，`wall` 和 `wardrobe` 不算。这条建议放 MVP 最后一天，没做的话
  台面上的设备会掉到地板（`surfaceUnder` 找不到面）。

---

## 7. 工作量、阶段与风险

### 7.1 阶段与天数（1 人）

| 阶段 | 内容 | 天数 |
|---|---|---|
| **P0 原型（已完成）** | `cabinet.js` builder + layout；`furniture.js` 少量注册（import + `PROTOTYPE_BUILDERS` + `footprint` 一个 case）；样板间户型；`check_plan` 认识柜体；截图 | 0.5 |
| **P1 数据** | `normalize` 兜底 + warning；`plan-edit.js` 字段白名单/guide；`config.js` 台面；`check_plan` 尺寸/靠墙/上下叠 | 1 |
| **P2 3D** | 5 个柜族、踢脚/台面/门缝/拉手/开放格、材质、颜色；和目录现有家具观感对齐 | 1.5 |
| **P3 编辑器** | Add 入口；柜族/滑杆/模块条/颜色/拉手；平分与数字改宽；实时预览；手机 sheet | 2 |
| **P4 平面图 + i18n** | 模块分隔线；中文词条（柜族、控件、提示） | 0.5 |
| **P5 摆放** | 贴墙吸附、并排吸附、台面齐平 | 1 |
| **P6 收尾** | 手机/面板实测、demo 户型、性能、保存/导出/AI 往返、文档 | 1 |
| **合计** | | **≈ 7.5 人日**（不含 P0；含原型约 8 人日） |

如果砍掉贴墙吸附（P5）和平面图分隔线（P4 一半），可以压到 **5 人日**，但体验会明显差——**不建议**
砍贴墙。

### 7.2 二期

| 项 | 内容 | 天数 |
|---|---|---|
| 我的柜体 | 户型 `presets[]` + Add 面板「我的」分组 + 保存/删除 | 1 |
| 拖分隔线 | 模块条上拖分隔线改宽（触摸 + 鼠标），双击平分 | 1 |
| 开门动画 | 家具拾取 + 门枢轴 + `isScope` 排除合并 + sheet 开关 | 2 |
| 浴室柜 | 台盆开孔（用一个凹面/圆盆）+ 镜柜 | 1 |
| 内部结构 | 门内层板/挂衣杆（开门后才可见） | 1 |
| 表面 | `finish: matte/wood`（程序化细纹）、台面挡水条 | 1 |

### 7.3 风险

| # | 风险 | 影响 | 缓解 |
|---|---|---|---|
| 1 | **和 `feat/panel-zh` / `feat/furniture` 冲突**：`furniture.js`、`config.js`、`editor.js` 正被改，注册点和检查器分支恰好是热点 | 中高 | 代码布局「新文件 + 小锚点」：`cabinet.js` 独立；`furniture.js` 只加 import + `PROTOTYPE_BUILDERS` + `footprint` 一个 case；`editor.js` 只加一个 `cabinetSection()` 函数和一处调用；i18n 只往 zh 字典末尾追加；合并顺序上**最后合**，每次 rebase 只重放这 5 个锚点 |
| 2 | `plan-edit.js` 静默丢字段 | 高（AI 改一次户型，柜子就变成默认柜） | P1 第一件事：`FURNITURE_KEYS` 加字段 + guide 加一行；加一条 `check()` 断言 |
| 3 | 老版本打开新户型：柜子不画但数据在 | 中 | release note 说明；不改 `house3d_format`；「保存前先升级」提示可选 |
| 4 | `check_plan.py` 与渲染器两套尺寸实现漂移 | 中 | 两侧都从同一张表抄；原型已加柜体；后续加一条「样板间户型必须 0 violation」的 CI |
| 5 | 台面设备悬空/掉落 | 中 | `SURFACE_TOP/SIZE` 加柜体（P1 末尾） |
| 6 | 功能蔓延成 CAD | 中 | 第 2.1 节「不做」清单 + 模块 ≤ 12 + 只允许 3 种 `kind` |
| 7 | 平板性能 | 低 | 盒子几何 + 现有 batching；开门动画才需要重新评估 |

**合并到 `feat/panel-zh` 的最大风险**：不是代码量，而是**语义冲突**——另一个 agent 可能正在把
`FURNITURE_TYPES` 从 `Object.keys(builders)` 改成带元数据的表，或重写家具检查器；届时
「`PROTOTYPE_BUILDERS` 旁路目录」和「检查器里加一段」都要重放。建议：本分支先只交付**文档 +
独立原型**，等 `feat/furniture` 落地后再按最终目录结构接 P1–P6。

---

## 8. 本次原型（分支 `feat/cabinet`）

### 8.1 做了什么

| 文件 | 改动 |
|---|---|
| `web/src/three/cabinet.js`（新） | `CABINET_FAMILIES` 6 柜族；`cabinetLayout()` 纯布局（默认值/clamp/等分/按 `w` 缩放）；`buildCabinet()` 箱体/踢脚/台面/门/抽屉/开放格/拉手；`cabinetFootprint()` |
| `web/src/three/furniture.js` | import + `PROTOTYPE_BUILDERS = { cabinet: buildCabinet }` + `buildFurniture` 里 `builders[type] \|\| PROTOTYPE_BUILDERS[type]` + `footprint` 一个 case |
| `web/public/plans/cabinet-proto.json`（新） | 4.6 × 3.4 m 样板间：衣柜、边柜（带开放格）、地柜 + 吊柜、窗、2 盏灯 |
| `tools/check_plan.py` | 柜体尺寸/靠墙/高度；允许上下叠的两个柜体在平面投影上重叠 |
| `docs/media/cabinet-proto.png` | 第 1 节的截图 |

**没有**接进编辑器目录：`FURNITURE_TYPES` 不含 `cabinet`，Add 面板没有它，AI 目录也没有它。
带 `cabinet` 的户型能在 viewer、编辑器（平面图 + 预览）、`check_plan` 里正常打开和保存，只是
类型下拉显示原始字符串、没有柜体编辑面板。这是故意的——原型只证明「数据 + 渲染」，不抢 P3 的
设计空间。

### 8.2 怎么跑

```sh
cd web && npm run build && npm run build:demo
# 任意静态服务器指向 web/dist，例如：
python3 -m http.server 8084 --directory web/dist
# 打开（?sun 固定一个白天光照，便于截图）：
http://127.0.0.1:8084/index.html?plan=cabinet-proto&lang=zh&sun=250,40
# 编辑器：
http://127.0.0.1:8084/index.html?mode=editor&plan=cabinet-proto&lang=zh
# 校验：
python3 tools/check_plan.py web/public/plans/cabinet-proto.json
python3 tools/check_plan.py web/public/plans/demo.json
```

### 8.3 原型证明了什么 / 没证明什么

- 证明：`modules[]` 能用一个 builder 画出衣柜/边柜/地柜/吊柜；门缝、踢脚、台面、拉手、开放格
  的观感成立；`footprint()` 让平面图占地正确；`check_plan` 能接受它；4 个柜子 34 draw calls。
- 没证明：编辑器面板（P3）、贴墙吸附（P5）、不等宽拖拽、设备站台面、老版本行为（只在文档里推理）。
- 原型本身**不建议直接合入默认目录**：它没有 i18n、没有 `SURFACE_TOP`、没有 AI 目录登记，
  一旦出现在 Add 列表里，用户会立刻踩到「放不到墙上」和「台面放不了东西」。

---

### 8.4 MVP 实拍（`feat/cabinet-build`）

![编辑器：柜族 chips、宽/深/高/踢脚与实时预览](media/cabinet-mvp-editor-top.png)

![编辑器：模块条、平分、颜色与拉手，右侧实时预览](media/cabinet-mvp-editor.png)

![viewer：衣柜、厨房地柜+吊柜、高柜、边柜（开放格）与浴室柜；右侧是在编辑器里新加并改过的地柜](media/cabinet-mvp-viewer.png)

手机 / 面板布局（底部 sheet 全开，模块条横向滚动）：

![手机：模块条、平分、颜色与拉手](media/cabinet-mvp-phone.png)

手机 3D 开关：新加的柜体在实时预览里立即可见：

![手机：3D 实时预览](media/cabinet-mvp-phone-3d.png)

这些截图由本地 harness 驱动构建后的 `web/dist` 得到（Chrome headless + CDP）：样板间
`web/public/plans/cabinet-showroom.json` 打开 viewer；编辑器里添加柜体、改柜族/尺寸/模块/颜色/拉手，
导出 JSON 再导入，最后以纯 plan 文件重载；`check_plan.py` 对样板间与导出文件均为 0 violation。
预览图（导入后 vs 重载后）逐像素一致。

## 9. 需要拍板的问题

1. **默认柜族**：Add「自定义柜体」后默认给衣柜还是给「上次用过的柜族」？（建议后者，用
   `localStorage` 记一个 UI 偏好，不写进户型）
2. **厨房一排是一个 item 还是多个**：本方案是多个（可单独换色/删除，靠吸附成排）。如果产品希望
   「选中整排一起改」，需要加一个 `run` 分组字段——建议先不做，靠多选（编辑器已有 Shift/⌘ 多选）。
3. **「我的柜体」放户型还是放设备**：建议户型（第 4.4 节）；如果要跨户型共享，才需要 HA 侧存储。
4. **开门动画**：值不值得 2 人日 + 家具拾取？建议二期先看真实使用反馈；MVP 用开放格表达「看得见内部」。
