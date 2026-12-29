# 安卓设备验收

使用没有个人笔记的独立测试用户或工作资料，安装同一构建产出的应用与测试 APK。首次同意用例要求测试资料尚未接受本版政策。请保留个人资料中的笔记与安装不动。

## 首次启动

在独立的空白平板模拟器上，按下方命令先运行 `ConsentDeviceTest`。合格条件包括拒绝时同意记录仍为空，全文可离线阅读，首次启动至拒绝期间无 WebView 或 SDK 任务，系统支持 UID 流量计数时发出字节数为 0。测试等待退出的窗口销毁后重新打开，核对三个信息分组以及同意和退出按钮的可见性、尺寸与间距。同意后应出现书架，手写模型尚未初始化。可在设置中重新查看全文与撤回同意。

默认设备验收使用 1200 × 840 逻辑像素、标准字号。另可在进入前用窄屏或大字号手动核对滚动、系统深色和按钮纵向布局。下列命令中的 `-r` 保留原始输出，成功时每组应出现 `INSTRUMENTATION_CODE: -1`。

## 离线构建与设备测试

在工程的 `android` 目录执行以下命令。请用 `adb devices -l` 核对专用测试模拟器的序列号。不要在装有个人资料的设备上运行测试 APK。首次同意测试应在尚未同意过的空测试环境中先执行，随后执行 WebView 启动恢复测试。

~~~powershell
$env:JAVA_HOME = "$env:LOCALAPPDATA\MoXuBuildTools\jdk-21.0.13.1+2"
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
.\gradlew.bat --offline :app:assembleDebug :app:assembleDebugAndroidTest
if ($LASTEXITCODE -ne 0) { throw '构建未成功' }
& $adb devices -l
$serial = Read-Host '输入专用测试模拟器序列号'
if ($serial -notmatch '^emulator-[0-9]+$') { throw '请选择测试模拟器' }
& $adb -s $serial install -r '.\app\build\outputs\apk\debug\app-debug.apk'
if ($LASTEXITCODE -ne 0) { throw '应用安装失败' }
& $adb -s $serial install -r '.\app\build\outputs\apk\androidTest\debug\app-debug-androidTest.apk'
if ($LASTEXITCODE -ne 0) { throw '测试包安装失败' }
& $adb -s $serial shell am instrument -r -w com.moxu.notebook.test/app.moxu.notebook.ConsentDeviceTest
& $adb -s $serial shell am instrument -r -w com.moxu.notebook.test/app.moxu.notebook.WebViewStartupDeviceTest
& $adb -s $serial shell am instrument -r -w com.moxu.notebook.test/app.moxu.notebook.PdfStoreDeviceTest
& $adb -s $serial shell am instrument -r -w com.moxu.notebook.test/app.moxu.notebook.ExportLifecycleDeviceTest
& $adb -s $serial shell am instrument -r -w com.moxu.notebook.test/app.moxu.notebook.DavListingDeviceTest
~~~

- **启动失败与恢复**　测试代码让 WebView 构造过程抛出运行时异常或系统库加载错误。应能退出和手动重试，最终进入正常的 WebView。日志记录异常类别和位置，不能包含测试异常消息。故障注入只在测试 APK 中生效。
- **PDF 与目录授权**　测试提供方模拟可随机读取的片段、一次性管道、管道停滞、标称长度大于剩余空间的文件、内容截断及旧版持久授权。核对新导入只保留私有副本，空间不足时提示容量，失败不会留下已登记文件或未写完的副本。旧版授权仍可用。检查文件夹改选和取消后的读写权限。
- **导出失败**　设备测试先向测试提供方完整写入，再模拟暂存文件被截短或提供方只允许写入局部范围。两者均应失败，截短的暂存文件不能覆盖既有目标。系统文件选择器交接后，另行核对保存失败提示，再重试导出。
- **大目录与中断**　设备测试从本地流读取超过 16 MiB 的 WebDAV 目录，只保留指定目录下的有效提交。检查相对路径、绝对路径、空目录、截断后的失败状态和暂存文件回收。无需配置真实网盘。
- **实际导入与重启**　通过系统选择器导入两页测试 PDF，在第二页写入笔迹并用系统返回键退出。仅替换测试原件后重开，核对原页、页码和笔迹。导出完整备份，只将备份传给另一台空白测试设备，用合并导入检查末页及批注。私有副本与完整备份均需预留空间。

## 录音及系统权限

1. 新建笔记并开始录音。首次出现用途说明，选“暂不录音”应留在编辑器，仍能书写，无麦克风服务和音频附件。
2. 再次开始录音，选“继续申请”并在系统对话中拒绝。应提示缺少权限，仍能写字。之后允许麦克风，在 Android 13 及以上另允许通知。
3. 确认通知“墨序笔记正在录音…”可返回当前笔记。写一笔，锁屏 30 秒再切回。一段录音应能暂停、恢复、结束和播放，点击关联笔迹可定位。结束后通知消失。若系统通知权限被关闭，Android 13 及以上仍可在系统的活动应用面板查看前台服务。
4. 对比录音前、中、结束后的 `adb shell dumpsys activity services com.moxu.notebook`。仅录音会话应有 microphone 类型的 RecordingNoticeService。系统强制停止应用会终止会话，另行记录设备电源管理策略的影响。

## 诊断导出

同意后使用设置中的“导出诊断日志”，选择系统文档目录。检查导出文件没有笔记内容、认证信息和 URL 参数。开源主机检查可运行 `bash tests/native/run.sh` 和 `node --test tests/native-diagnostics.test.mjs tests/audio-ink.test.mjs`，覆盖崩溃因果链、网页脚本位置脱敏、并发写入、最近 200 KiB 截断及录音服务生命周期。提交到应用商店前，应按实际运营主体及反馈渠道核对政策和商店表单。
