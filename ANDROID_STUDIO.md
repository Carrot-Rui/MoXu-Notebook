# 墨序笔记 Android Studio 开发手册

工程基于 ChatGPT Sites 第 27 版（`7a926a3`）。仓库已有可直接打开的 Android 工程。`dist` 是网页源码目录，Gradle 的 `copyNotebookAssets` 会把页面、脚本、PDF.js、Worker 和字体打入 APK 的 `assets/web`。Android 通过本地 WebView 运行，笔记使用本机 IndexedDB 和应用文件存储。无需另建空工程、安装 Capacitor 或启动网络服务。

## 1. 打开与配置

克隆仓库或完整解压源码包。下文的项目根目录指同时包含 `android`、`dist`、`tests` 和 `start.py` 的文件夹。仓库不含本机 SDK、Gradle 缓存、签名密钥或个人笔记。

1. 启动 Android Studio。在欢迎页点击 **打开（Open）**，或用 **文件 → 打开**，选择项目根目录下的 `android` 文件夹。工程名为 `MoxuNotebook`，应用模块为 `app`。保留相邻的 `dist` 目录，单独复制 `android` 会丢失网页源码。
2. 进入 **工具 → SDK Manager**，确认安装 **Android SDK Platform 35**、**Android SDK Platform-Tools**、**Android SDK Build-Tools 34.0.0**。看不到具体版本时勾选 **Show Package Details**。模拟器另需 **Android Emulator** 和 x86_64 系统镜像。安装 API 37 的模拟器后仍需保留编译用的 Platform 35。
3. 进入 **文件 → 设置 → 构建、执行、部署 → 构建工具 → Gradle**，选择项目 Wrapper 和本机的 Gradle JDK（可用 JDK 17 或 21）。请在 SDK Manager 中确认 Android SDK 的安装位置。
4. 点击 **Sync Project with Gradle Files**，在 **Build** 窗口查看结果。首次同步需要获取 Gradle、Google Maven 和 Maven Central 的依赖。依赖下载完整后，可以使用下方离线命令。

## 2. 启动与日常开发

- **界面文件**　书架样式在 `dist/library.css`，弹窗和工具栏在 `dist/surfaces.css`，交互动效在 `dist/ui.js`。原生欢迎页由 `android/src/app/moxu/notebook/ConsentScreen.kt` 和 `android/res` 下的欢迎页资源组成。首次同意之前仅使用 Android 框架控件和本机资源。
- **模拟器**　进入 **工具 → Device Manager**，创建或启动 x86_64 虚拟设备。选中设备和运行配置 **app**，点击绿色运行按钮。首次验收请使用空的测试设备。
- **小米平板**　解锁后连接数据线，开启开发者选项、USB 调试和 USB 安装。首次连接时核对电脑后接受调试授权。在 Studio 顶栏选中平板再运行。遇到 `INSTALL_FAILED_USER_RESTRICTED` 时检查 USB 安装开关与平板上的安装确认。
- **网页改动**　编辑 `dist` 内的 HTML、CSS、JavaScript，再次运行 **app** 即可打包。如需浏览器快速预览，在项目根目录执行 `python start.py` 并打开 `http://127.0.0.1:8765`。浏览器与 Android 各有独立的资料库。
- **原生改动**　从 `android/src/app/moxu/notebook/` 下的 `MainActivity.kt` 查看选择器和系统返回处理，`NotebookActivity.java` 处理 WebView 启动与桥接，`NativePdfStore.kt` 处理 PDF 本地副本，`DocumentExport.java` 检查导出长度。使用 Studio 的 **Logcat** 按 `com.moxu.notebook` 筛选日志。调试版 WebView 可在桌面 Chrome 的 `chrome://inspect/#devices` 中查看。
- **版本与数据**　调试版应用 ID 为 `com.moxu.notebook`，全新安装从空书架开始。相同签名的覆盖安装保留应用数据。正式构建配置为 `app.moxu.notebook.v26`，两者资料库独立。不要为解决签名不匹配而卸载有笔记的应用。

## 3. 离线打包与覆盖安装

在项目根目录打开 PowerShell，确认环境变量 `JAVA_HOME` 指向本机 JDK。若首次安装依赖或更换 Gradle 版本，请先在可用网络下完成同步。

```powershell
Set-Location -LiteralPath '.\android'
# 如果 SDK 安装在其他位置，请设置 ANDROID_HOME。
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk" }
$adb = Join-Path $env:ANDROID_HOME "platform-tools\adb.exe"
.\gradlew.bat --offline --console=plain :app:assembleDebug
if ($LASTEXITCODE -ne 0) { throw '打包未完成，请检查上方构建日志' }
$apk = '.\app\build\outputs\apk\debug\app-debug.apk'
Get-FileHash -Algorithm SHA256 -LiteralPath $apk
& $adb devices -l
```

只有一台 USB 真机且状态为 `device` 时执行以下命令。`-d` 只选 USB 设备。若有多台真机，请将下面所有的 `-d` 都替换成 `-s 实际设备序列号`。模拟器可用 `-s emulator-实际端口`。

```powershell
& $adb -d install -r $apk
if ($LASTEXITCODE -ne 0) { throw '安装失败，请保留原应用并核对设备授权与签名' }
& $adb -d shell am start -W -n com.moxu.notebook/app.moxu.notebook.NotebookActivity
& $adb -d shell dumpsys package com.moxu.notebook | Select-String 'versionCode=|versionName=|lastUpdateTime='
```

调试 APK 在 `android\app\build\outputs\apk\debug\app-debug.apk`。也可以将其复制到平板，在系统文件管理器中打开并确认更新。最低 Android 8.0（API 26），调试版包含 `arm64-v8a` 和 `x86_64`。当前调试包为 1.4.0（11）。从 1.3.1（10）升级时，先导出一份完整备份，再确认包名和签名证书一致并覆盖安装。签名不同请保留现有安装和数据，使用与原包匹配的密钥重新构建。

其他电脑默认会使用各自的调试密钥。若安装时报 `INSTALL_FAILED_UPDATE_INCOMPATIBLE`，请保留原应用，在原签名环境中重新构建，或使用由同一密钥签名的调试包。源码包中没有密钥。正式构建使用不同的应用 ID，仅配置了 arm64，仍需要单独签名与迁移验证。

## 4. PDF、备份和恢复

- **新导入**　点 **新建 → 导入 PDF**，从系统文件选择器选取 PDF。应用会在私有目录保存一份独立副本，约占原文件大小的空间，另需留出笔迹、缩略图和备份空间。若容量不足，应用会提示释放空间后重试。只有导入成功并重开验证后，再考虑整理原文件。
- **导入中断**　应用先暂存文件并读取页面。未通过校验的内容不会出现在书架。若文件提供方的管道连续约 60 秒没有新数据，应用会提示读取超时。正在传送的大文件可继续处理。导入完成前请保留原件。此时在根书架按返回键会提示等待。
- **旧笔记**　此次更新没有批量迁移旧文件。旧版通过系统授权读取的 PDF 仍依赖原件和授权。请保留原件，确认旧 PDF 均能打开，再导出完整备份。重新导入原 PDF 会创建新文档，旧批注不会自动转移。
- **换机或重装**　点 **设置 → 导出完整备份**，在系统选择器中将 JSON 文件存到应用之外。也可以通过 **设置 → 本机镜像与恢复 → 选择导出目录 → 导出到已授权目录** 进行导出。大文件会在应用内暂存，目标目录也需要足够空间。独立副本和私有镜像可能随清除数据或卸载而删除。
- **进度与取消**　生成或暂存期间可点 **取消导出** 或按系统返回。按钮切换到 **隐藏进度** 后，写入已交给系统，关闭进度框不会中止写入。等到保存成功提示，再核对目标文件并在测试资料库中试恢复。
- **恢复**　选择 **设置 → 恢复备份**，先核对文件名、页数、项目数。**合并导入** 保留现有资料，同一项目可生成副本。**覆盖恢复** 及 **从本机镜像恢复** 会替换本机资料，操作前请另存完整备份。若确认期间资料已发生变化，需重新检查再恢复。
- **增量包**　从 **网盘与备份** 导出的增量包，请在接收设备上按顺序导入。遇到缺少前置变更的提示，先补齐相应的旧包，再重试当前包。换机时优先使用完整备份。
- **永久删除**　回收站中确认永久删除会移除所选文件及仅由它使用的附件。已导出的旧备份仍可能包含该文件。其他笔记共用的附件会保留。

## 5. 离线验收与回归

1. 在空白测试设备开启飞行模式并关闭 Wi-Fi。首次打开，阅读隐私说明并同意，确认书架为空。已有笔记的平板只做覆盖升级，保留原笔记和设置。
2. 新建「验收」前缀的手写笔记。落笔、抬笔后立即按系统返回，强制停止再打开，确认笔迹仍在。用真笔补测笔压、掌托、双指缩放和长时间书写。
3. 从下载目录导入一份两页测试 PDF 并批注。确认成功后仅移动测试用的原件，强制停止并重开，检查原页和笔迹。对升级前的旧 PDF 保持原文件及授权不变。
4. 导出一份完整备份，中途取消，确认笔记仍在。再导出并保存到系统文件夹。把备份单独传到另一台空白测试设备并合并导入，核对末页、笔迹及 PDF 内容。
5. 在项目根目录运行 `node --test tests/*.test.mjs`，音频检查需要可用的 FFmpeg 和 ffprobe。另在 `android` 目录运行 `.\gradlew.bat --offline :app:assembleDebug :app:assembleDebugAndroidTest :app:lintDebug`。设备测试步骤见 [Android 设备验收](tests/android-privacy-device.md)。
6. 若 WebView 组件暂时无法创建，可点 **重试** 或 **退出**。若本地页面脚本加载失败，可点页面的 **重试** 或连按两次返回退出。保留应用和数据，排查 WebView 版本与 Logcat，勿把清空数据作为排错的第一步。

## 构建与验收环境

工程使用 Gradle 8.9、Android Gradle Plugin 8.7.3、Kotlin 2.1.21、SDK Platform 35 和 Build-Tools 34.0.0。开发环境用 Microsoft JDK 21.0.13.1+2 验证过调试构建。

- **2026-12-09**　Xiaomi Pad 6 Pro 和 API 37 模拟器已安装当日调试包，完成离线手写、PDF 与覆盖安装验收。
- **2026-12-19**　本轮调试包在两个 API 37 测试环境完成离线安装、保存、原件替换、跨设备备份恢复与防误触检查。
