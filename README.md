# IRPG Web

一个基于 [Ruffle](https://ruffle.rs) 的网页播放外壳。**本仓库和网站不包含任何游戏文件。**

第一次打开网页时，选择你自己的 `InhureRPG_web.swf`；文件只保存在你自己浏览器的 IndexedDB 里，之后打开网页就能直接玩，也可以"添加到主屏幕"离线玩。

反射镜版在 `mirror/` 页面，选择你自己的 `MiyahoRPG64_web.swf`。两个版本的游戏文件、存档、离线缓存都分开保存，互不影响。

- 存档存在浏览器里（Ruffle 的 SharedObject → localStorage）。左上角 `⋯` 菜单可以导出/导入存档，换浏览器或清缓存前记得导出。
- 网站由 GitHub Actions 部署：`tools/fetch-ruffle.sh` 下载固定版本的 Ruffle 并校验 SHA-256，`site/` 目录发布到 GitHub Pages。

Ruffle 以 MIT / Apache-2.0 许可发布。
