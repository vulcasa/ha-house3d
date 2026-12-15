# 生产环境上线 / 回滚清单（HACS 版）

适用于把 House 3D 装到**真实 Home Assistant**（不是沙箱）。先完成沙箱验证和 Windows Chrome 复验，
再按下面顺序做。生产环境只做只读核对，不做破坏性测试。

## 0. 前置

- [ ] 已在沙箱（<http://192.168.2.64:8124/>）走完 HACS 安装 → 加卡片 → 保存计划 → 升级一次；
- [ ] Windows Chrome 强刷后文字/按钮可读，灯亮度可接受（`?lamp=0.5` 可现场调）；
- [ ] 生产 HA 已装 HACS 2.x，当前用户是管理员；
- [ ] **整机备份**（设置 → 系统 → 备份），并额外记录：
  - `/config/www`（如果已有其他前端资源）；
  - 当前 `house-3d` 仪表盘和前端资源列表（截图/文本）。
- [ ] 确认生产没有同名的 `house3d-data` / `house3d-scans` 仪表盘；有的话先记下内容。

## 1. HACS 安装

1. HACS → ⋮ → **自定义存储库**：`https://github.com/vulcasa/ha-house3d`，类别 **Dashboard**；
2. 搜索 **House 3D** → Download → 选 **v0.3.0**（或当前最新 release tag）；
3. 刷新 HA。确认资源列表里有
   `/hacsfiles/ha-house3d/house3d.js?hacstag=...`（类型：JavaScript 模块）。
   若没有：设置 → 仪表盘 → 资源 → 添加
   `/local/community/ha-house3d/house3d.js?v=0.3.0`（类型：JavaScript 模块）。

## 2. 添加仪表盘

**推荐：panel 视图 + 卡片**

```yaml
type: panel
title: House 3D
cards:
  - type: custom:house3d-card
```

或 **panel_custom 侧栏面板**（`name` 必须是 `house3d-panel`，要带连字符）：

```yaml
panel_custom:
  - name: house3d-panel
    sidebar_title: House 3D
    sidebar_icon: mdi:home-floor-3
    url_path: house-3d
    module_url: /local/community/ha-house3d/house3d.js
    embed_iframe: false
    require_admin: false
```

## 3. 首次打开与计划

- 第一次打开显示内置的 **Demo Home**（正常：库里还没有计划）；
- 点右上角滑杆进入编辑器 → 画房间/添加设备/绑定实体 → **Save & apply**；
- 计划写入隐藏仪表盘 `house3d-data`（`house3d_format: 1`），非管理员只读；
- 编辑器里可随时「恢复上一版」；fatal 页也有恢复入口。

## 4. 上线后只读核对

- [ ] `/house-3d` 打开：标题、3D 舞台、房间/设备列表、场景；
- [ ] 点一盏真实灯：HA 里状态变化，面板回读一致；
- [ ] 非管理员账号：能看到同一计划，保存被拒（`unauthorized`）；
- [ ] Windows Chrome：文字/设置按钮可读；
- [ ] `?fps=1` 角标正常（调试期默认开，`?fps=0` 关）；
- [ ] 资源 URL 带 `hacstag`，刷新后仍正常（缓存已换版本）。

## 5. 回滚

1. HACS → House 3D → 卸载（会删除 `www/community/ha-house3d` 和资源条目）；
2. 删除/还原 `house-3d` 仪表盘视图；
3. 若之前手动加过资源，删除 `/local/community/ha-house3d/house3d.js` 条目；
4. 计划数据仍在 `house3d-data`，不会因卸载丢失；需要时用「恢复上一版」或 HA 备份还原。

HACS 升级：HACS 里 Download 新版本即可，`hacstag` 自动换，不需要清 31 天缓存。

### 手动部署版的一键回滚命令（非 HACS 路径）

部署前先把旧目录备份为 `/config/www/house3d.backup-<OLD_HASH>`，回滚时只做目录切回 + 资源版本号回指：

```sh
# 1) 切回旧构建目录
rm -rf /config/www/house3d && cp -a /config/www/house3d.backup-<OLD_HASH> /config/www/house3d
# 2) 把前端资源 ?v= 指回旧构建号（不触碰 house3d-data 里的户型数据）
HASS_URL=<HA_URL> HASS_TOKEN=<TOKEN> python3 tools/setup_dashboard.py --version <OLD_HASH>
```

## 6. M6.2 沙箱演练记录（2026-12-15）

在一次性沙箱 `house3d-ha-sandbox`（`http://192.168.2.64:8124`）完成完整演练，生产环境未触碰：

- **Dry-run**：`setup_dashboard.py --dry-run --version dbd75707c03b` 输出预期 diff（`?v=0c0e948e5368 -> ?v=dbd75707c03b`）；
- **备份与部署**：备份旧构建至 `/config/www/house3d.backup-0c0e948e5368`，原子切入 `dbd75707c03b`；验证 `build.txt = dbd75707c03b`、`panel.js?v=dbd75707c03b` HTTP `200`；
- **一键回滚**：切回 `0c0e948e5368` 并回指资源 URL；验证 `build.txt = 0c0e948e5368`；
- **再次升级**：重新部署 `dbd75707c03b` 并确认 `build.txt = dbd75707c03b`、同宿主机 `snowluma` 容器 `StartedAt`（`2026-11-01T09:44:15.846531708Z`）全程未变。

## 已知限制

- 首次启动必须是管理员保存计划；非管理员只读。
- `panel_custom` 的 `name` 不能写 `house3d`（非法元素名），用 `house3d-panel`。
- 相机/照片扫描需要另一台带 NVIDIA GPU 的 worker（`tools/pipeline/`），与前端安装无关。
- 本仓库的 GitHub Pages demo 未启用（fork 默认关闭 Pages），不影响 HACS 安装。
