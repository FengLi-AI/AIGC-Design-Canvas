import Cocoa
import Foundation

class LauncherController: NSObject, NSApplicationDelegate {
    var window: NSWindow!
    var statusDot: NSView!
    var statusLabel: NSTextField!
    var detailLabel: NSTextField!
    var startBtn: NSButton!
    var stopBtn: NSButton!
    var openBtn: NSButton!

    var serverProcess: Process?
    var pollTimer: Timer?
    var isBusy = false
    var isRunning = false

    let port = 8000
    let fallbackProjectPath = "/Volumes/LLL/ai产品经理资料/项目/AIGC生产平台/AIGC-Design-Canvas"
    var healthURL: URL { URL(string: "http://127.0.0.1:\(port)/api/v1/health")! }
    var appURL: URL { URL(string: "http://127.0.0.1:\(port)/")! }

    lazy var healthSession: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.connectionProxyDictionary = [:]
        return URLSession(configuration: cfg)
    }()

    var projectRoot: URL {
        // Prefer the folder containing AIGC启动器.app; fallback to original project path if moved to Desktop
        let siblingRoot = Bundle.main.bundleURL.deletingLastPathComponent()
        let siblingBackend = siblingRoot.appendingPathComponent("backend/.venv/bin/python")
        if FileManager.default.fileExists(atPath: siblingBackend.path) {
            return siblingRoot
        }
        return URL(fileURLWithPath: fallbackProjectPath)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupWindow()
        checkHealth()
        pollTimer = Timer.scheduledTimer(withTimeInterval: 2.0, repeats: true) { [weak self] _ in
            guard let self = self, !self.isBusy else { return }
            self.checkHealth()
        }
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    func setupWindow() {
        let rect = NSRect(x: 0, y: 0, width: 340, height: 186)
        window = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable],
            backing: .buffered,
            defer: false
        )
        window.title = "AIGC-Design-Canvas 启动器"
        window.center()
        window.isReleasedWhenClosed = false
        window.backgroundColor = NSColor.white

        let content = NSView(frame: rect)
        window.contentView = content

        // Title
        let titleLabel = NSTextField(labelWithString: "AIGC 内部生产平台（图像）")
        titleLabel.font = NSFont.systemFont(ofSize: 15, weight: .semibold)
        titleLabel.textColor = NSColor(calibratedWhite: 0.08, alpha: 1.0)
        titleLabel.frame = NSRect(x: 24, y: 140, width: 292, height: 22)
        content.addSubview(titleLabel)

        // Status Dot
        statusDot = NSView(frame: NSRect(x: 24, y: 117, width: 9, height: 9))
        statusDot.wantsLayer = true
        statusDot.layer?.cornerRadius = 4.5
        statusDot.layer?.backgroundColor = NSColor.systemGray.cgColor
        content.addSubview(statusDot)

        // Status Text
        statusLabel = NSTextField(labelWithString: "正在检测服务状态...")
        statusLabel.font = NSFont.systemFont(ofSize: 12.5, weight: .medium)
        statusLabel.textColor = NSColor(calibratedWhite: 0.35, alpha: 1.0)
        statusLabel.frame = NSRect(x: 40, y: 112, width: 276, height: 18)
        content.addSubview(statusLabel)

        // Two primary buttons: 启动 / 结束
        startBtn = NSButton(title: "启动", target: self, action: #selector(handleStart))
        startBtn.bezelStyle = .rounded
        startBtn.controlSize = .large
        startBtn.keyEquivalent = "\r"
        startBtn.frame = NSRect(x: 22, y: 56, width: 142, height: 38)
        content.addSubview(startBtn)

        stopBtn = NSButton(title: "结束", target: self, action: #selector(handleStop))
        stopBtn.bezelStyle = .rounded
        stopBtn.controlSize = .large
        stopBtn.frame = NSRect(x: 176, y: 56, width: 142, height: 38)
        content.addSubview(stopBtn)

        // Footer detail + Open Browser link
        detailLabel = NSTextField(labelWithString: "地址：http://127.0.0.1:8000")
        detailLabel.font = NSFont.monospacedSystemFont(ofSize: 11, weight: .regular)
        detailLabel.textColor = NSColor(calibratedWhite: 0.55, alpha: 1.0)
        detailLabel.frame = NSRect(x: 24, y: 20, width: 200, height: 16)
        content.addSubview(detailLabel)

        openBtn = NSButton(title: "打开网页 ↗", target: self, action: #selector(handleOpenBrowser))
        openBtn.isBordered = false
        openBtn.font = NSFont.systemFont(ofSize: 11.5, weight: .medium)
        openBtn.contentTintColor = NSColor(calibratedRed: 0.13, green: 0.49, blue: 0.91, alpha: 1.0)
        openBtn.frame = NSRect(x: 238, y: 17, width: 82, height: 22)
        openBtn.isHidden = true
        content.addSubview(openBtn)

        window.makeKeyAndOrderFront(nil)
    }

    func updateUI(running: Bool, message: String? = nil) {
        DispatchQueue.main.async {
            self.isRunning = running
            if let msg = message {
                self.statusLabel.stringValue = msg
            } else {
                self.statusLabel.stringValue = running ? "运行中 · 端口 \(self.port)" : "已停止"
            }
            self.statusDot.layer?.backgroundColor = running
                ? NSColor(calibratedRed: 0.13, green: 0.49, blue: 0.91, alpha: 1.0).cgColor
                : NSColor(calibratedWhite: 0.72, alpha: 1.0).cgColor
            self.startBtn.isEnabled = !self.isBusy && !running
            self.stopBtn.isEnabled = !self.isBusy && running
            self.openBtn.isHidden = !running
        }
    }

    func checkHealth(completion: ((Bool) -> Void)? = nil) {
        var req = URLRequest(url: healthURL)
        req.timeoutInterval = 1.0
        healthSession.dataTask(with: req) { [weak self] _, resp, err in
            let ok = (err == nil) && ((resp as? HTTPURLResponse)?.statusCode == 200)
            self?.updateUI(running: ok)
            completion?(ok)
        }.resume()
    }

    @objc func handleOpenBrowser() {
        NSWorkspace.shared.open(appURL)
    }

    @objc func handleStart() {
        guard !isBusy else { return }
        isBusy = true
        updateUI(running: false, message: "正在启动本地服务...")

        let backendDir = projectRoot.appendingPathComponent("backend")
        let venvPython = backendDir.appendingPathComponent(".venv/bin/python")
        let logFile = projectRoot.appendingPathComponent("storage/launcher.log")

        if !FileManager.default.fileExists(atPath: venvPython.path) {
            isBusy = false
            updateUI(running: false, message: "未找到后端虚拟环境 (.venv)")
            return
        }

        try? FileManager.default.createDirectory(
            at: projectRoot.appendingPathComponent("storage"),
            withIntermediateDirectories: true
        )
        FileManager.default.createFile(atPath: logFile.path, contents: nil)

        let proc = Process()
        proc.executableURL = venvPython
        proc.arguments = ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "\(port)"]
        proc.currentDirectoryURL = backendDir
        if let fh = FileHandle(forWritingAtPath: logFile.path) {
            proc.standardOutput = fh
            proc.standardError = fh
        }

        do {
            try proc.run()
            self.serverProcess = proc
            waitUntilReady(attemptsLeft: 40)
        } catch {
            isBusy = false
            updateUI(running: false, message: "启动失败：\(error.localizedDescription)")
        }
    }

    func waitUntilReady(attemptsLeft: Int) {
        if attemptsLeft <= 0 {
            isBusy = false
            updateUI(running: false, message: "启动超时，请查看 storage/launcher.log")
            return
        }
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.25) { [weak self] in
            guard let self = self else { return }
            self.checkHealth { ok in
                if ok {
                    self.isBusy = false
                    self.updateUI(running: true, message: "已启动 · 自动打开浏览器")
                    DispatchQueue.main.async {
                        NSWorkspace.shared.open(self.appURL)
                    }
                } else {
                    self.waitUntilReady(attemptsLeft: attemptsLeft - 1)
                }
            }
        }
    }

    @objc func handleStop() {
        guard !isBusy else { return }
        isBusy = true
        updateUI(running: true, message: "正在停止服务...")

        DispatchQueue.global().async { [weak self] in
            guard let self = self else { return }
            if let proc = self.serverProcess, proc.isRunning {
                proc.terminate()
            }
            self.serverProcess = nil

            // Also cleanly stop any uvicorn listening on port 8000 (even if started outside launcher)
            let killProc = Process()
            killProc.executableURL = URL(fileURLWithPath: "/bin/zsh")
            killProc.arguments = ["-c", "pids=$(/usr/sbin/lsof -ti tcp:\(self.port) 2>/dev/null); if [ -n \"$pids\" ]; then kill $pids 2>/dev/null || true; fi"]
            try? killProc.run()
            killProc.waitUntilExit()

            Thread.sleep(forTimeInterval: 0.4)
            self.isBusy = false
            self.checkHealth()
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = LauncherController()
app.delegate = delegate
app.run()
