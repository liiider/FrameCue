# 取个景 FrameCue 0.4.0 安装与部署

## 在这台电脑试用

将发布包解压到一个新目录。电脑安装 Node.js 24 后，在解压目录打开 PowerShell。运行应用无需安装 npm 依赖。

```powershell
$env:FRAMECUE_HOST = '127.0.0.1'
$env:FRAMECUE_PORT = '5173'
npm.cmd start
```

用浏览器打开 [本机首页](http://localhost:5173/)。保持终端打开。按 Ctrl+C 停止服务。不要直接双击 `dist/index.html`，应用需要同源的 HTTP 服务。

1. 进入「参考」，首次连接后应看到「在线 · 3000 张」。先选「夜景」，再选「霓虹街头」。打开一张照片，查看站位、镜头、测光与署名。回到图库点「离线可用」确认这张照片已经留在本机。点「显示全部」回到在线图库。自己导入的照片也会计入总数。
2. 在「取景」里选一张街景、花朵或餐桌照片。构图先出现，稍后会在下方列出相近参考。点一张进入详情，再点「按这张跟拍」，原片可以直接用来对照。点击上方建议构图则可直接调整和保存。
3. 在「作品 → 使用说明」检查离线状态。首次基础资源约 38.4 MB，包含 66 张参考和约 22.1 MB 的识图模型。扩展索引另需约 8.42 MB。建议第一次使用时接入 Wi-Fi。准备好以后，关闭页面，断网重开，试一次导入、匹配与存入作品。
4. 重要成片请分享或下载 JPEG。参考图、作品、扫描记录、拍摄计划仅存于当前设备的浏览器存储，清理网站数据、更换地址、端口或浏览器后，原有数据可能无法访问。

## 手机与可信 HTTPS

临时局域网测试可把 `FRAMECUE_HOST` 设为 `0.0.0.0`，在受信任的同一 Wi-Fi 下从手机打开电脑的局域网地址。该设置会监听所有网络接口。普通局域网 HTTP 可试用系统相机或相册选片。网页内实时相机、浏览器定位和离线启动要用手机信任的 HTTPS 地址。

长期使用请固定一个 HTTPS 域名，在根路径运行。通过 HTTPS 反向代理把整站转发到 Node 的回环地址，或同时设置 `FRAMECUE_TLS_CERT` 和 `FRAMECUE_TLS_KEY`，值为证书和私钥的本机路径。私钥放在 Web 根目录和发布包之外。不要在日志中保存地点查询字符串。开启请求限流，代理后的 Node 只看得到直接连接地址。

在 iPhone Safari 里打开该 HTTPS 地址，选择分享菜单的「添加到主屏幕」。从主屏幕打开一次，在该窗口内确认「离线资源已就绪」。再检查相机授权与拒绝、切到后台后恢复、横竖屏切换、系统分享和离线冷启动。[Apple 的安装说明](https://support.apple.com/zh-cn/guide/iphone/iphea86e5236/27/ios/27)

## 图库更新

站点打包了全部图片。**用户设备只需下载基础资源、索引和实际用到的照片。** 服务端要能从同源地址提供下表中的内容。不要把整份发布包交给手机下载。

| 请求 | 用途 | 缓存策略 |
| --- | --- | --- |
| `/catalog/current.json` | 当前版本、模型摘要和分片清单 | `no-store`，反向代理也应跳过缓存 |
| `/catalog/batches/<sha256>.bin` | 检索向量、题材、拍法和署名 | 只对成功响应长期缓存 |
| `/catalog/preview/<sha256>.jpg` | 列表缩略图 | 只对成功响应长期缓存 |
| `/catalog/media/<sha256>.jpg` | 匹配、详情和跟拍用图 | 只对成功响应长期缓存 |

应用启动、恢复联网、回到前台和页面持续使用期间会检查更新。仅切换到已完整校验的新版本。关闭所有页面后，等下次打开再检查。连接异常时，打开「参考」使用右侧刷新按钮可立即重试。缩略图不计入可离线跟拍的照片。

单独更新图库时，先上传新增的图片、缩略图和索引分片，验证可读，再原子替换清单。保留旧版引用的资源，照顾仍在打开的页面。客户端拒绝版本号回退。要恢复先前照片，使用之前审核过的记录重新发布更高版本。不要手动修改同一版本的清单或复用已有哈希文件名。

## 上线与回退

- 发布目录提供两种入口。Node 使用 `server/serve.mjs`。Cloudflare Workers 使用目录内的 `wrangler.json` 和 `server/worker.mjs`，静态资源目录为 `dist/`，绑定名为 `ASSETS`。部署前在目标账号确认域名、套餐和资源限制。参考 [Workers 静态资源绑定](https://developers.cloudflare.com/workers/static-assets/binding/)。
- 保持 `/`、`/sw.js`、`/scene-index.json`、`/model/mobile.bin`、`/media/`、`/catalog/` 和 `/api/` 同源。关闭对静态资源的自动改写与图片转码。缺失文件应返回 404，避免把 HTML 返回给脚本、模型或图片请求。完整性校验要求收到的内容与打包时一致。
- 预报和地点查询由 `/api/weather` 与 `/api/places` 转发给 Open-Meteo，只传拍摄地或地名。更新天气、搜索新地点需要联网。公开部署前核对 [Open-Meteo 使用条件](https://open-meteo.com/en/terms) 和流量额度。内置限流为单个进程或 Worker 实例中每个来源地址每分钟最多 60 次，分布式部署需在入口统一限流。
- 发布前按 `checksums.json` 核对文件。更新应用程序时，先让用户保存正在编辑的作品，再关闭同源页面及主屏幕应用，重新打开。已在拍摄的旧页面会保留当前程序版本。若要回退应用，切回兼容的程序版本并保留可用的图库清单与资源。不要清除用户的网站数据。
- 核对 `/device-check`、`/.openai/hosting.json`、`/server/index.js`、`/catalog/editions/` 均不对外提供。发布包不包含调试报告、自检服务、测试照片、历史索引、托管凭据和包管理器缓存。
- 参考图片详情保留摄影作者、来源和许可。模型的变更说明与许可见 `dist/model/NOTICE.txt` 和 `dist/model/LICENSE.txt`。

### 在发布目录校验文件

```powershell
$manifest = Get-Content .\checksums.json -Encoding utf8 -Raw | ConvertFrom-Json
foreach ($file in $manifest.PSObject.Properties) {
  $actual = (Get-FileHash -LiteralPath $file.Name -Algorithm SHA256 -ErrorAction Stop).Hash
  if ($actual -ne $file.Value) { throw "校验失败 $($file.Name)" }
}
Write-Output '全部文件校验通过'
```
