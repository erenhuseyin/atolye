// Atölye.app: a window around the workshop page. It runs the collector as a child process
// (or joins one that `npm run dev` already runs) and shows its notifications.
import AppKit
import ServiceManagement
import UserNotifications
import WebKit

let appURL = URL(string: "http://127.0.0.1:4321/")!
let devURL = URL(string: "http://127.0.0.1:5173/")!
let notifyPrefix = "@notify "

/// Apps opened from Finder have no shell PATH, so Node is looked up by hand.
func findNode() -> String? {
    let fm = FileManager.default
    var candidates: [String] = []
    if let built = Bundle.main.object(forInfoDictionaryKey: "AtolyeNodePath") as? String {
        candidates.append(built)
    }
    candidates += ["/opt/homebrew/bin/node", "/usr/local/bin/node"]
    let nvm = NSHomeDirectory() + "/.nvm/versions/node"
    let versions = ((try? fm.contentsOfDirectory(atPath: nvm)) ?? [])
        .sorted { $0.compare($1, options: .numeric) == .orderedDescending }
    candidates += versions.map { "\(nvm)/\($0)/bin/node" }
    return candidates.first { fm.isExecutableFile(atPath: $0) }
}

/// Keeps a collector available on port 4321 and reports which page to show.
final class Collector {
    var onPage: ((URL) -> Void)?
    var onProblem: ((String) -> Void)?
    var onNotification: (([String: String]) -> Void)?

    private var process: Process?
    private var stdinPipe: Pipe? // held open: the collector exits when it closes
    private var buffer = Data()
    private var timer: Timer?
    private var misses = 0
    private var checking = false
    private var stopped = false
    private let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 2
        return URLSession(configuration: config)
    }()

    func start() {
        // No collector is known yet, so the first miss starts ours at once
        misses = 2
        check()
        timer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in self?.check() }
    }

    func stop() {
        stopped = true
        timer?.invalidate()
        try? stdinPipe?.fileHandleForWriting.close()
        process?.terminate()
    }

    private func check() {
        if checking || stopped { return }
        checking = true
        session.dataTask(with: appURL) { [weak self] _, response, _ in
            DispatchQueue.main.async { self?.handle((response as? HTTPURLResponse)?.statusCode) }
        }.resume()
    }

    private func handle(_ status: Int?) {
        checking = false
        if stopped { return }
        if let status {
            misses = 0
            // The development collector has no page of its own, Vite serves it
            onPage?(status == 200 ? appURL : devURL)
            return
        }
        misses += 1
        // `npm run dev` restarts its collector on every edit: do not take the port in that gap
        if process == nil && misses >= 3 { launch() }
    }

    private func launch() {
        guard let node = findNode() else {
            onProblem?("Node.js bulunamadı. Atölye'nin çalışması için Node.js kurulu olmalı.")
            return
        }
        guard let resources = Bundle.main.resourceURL else { return }
        let support = FileManager.default
            .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Atolye", isDirectory: true)
        try? FileManager.default.createDirectory(at: support, withIntermediateDirectories: true)
        let logURL = support.appendingPathComponent("atolye.log")
        FileManager.default.createFile(atPath: logURL.path, contents: nil)

        let p = Process()
        p.executableURL = URL(fileURLWithPath: node)
        p.arguments = [resources.appendingPathComponent("collector.mjs").path]
        p.currentDirectoryURL = support
        var env = ProcessInfo.processInfo.environment
        env["ATOLYE_APP"] = "1"
        env["ATOLYE_WEB_DIR"] = resources.appendingPathComponent("web").path
        env["ATOLYE_SETTINGS"] = support.appendingPathComponent("settings.json").path
        p.environment = env

        let input = Pipe()
        let output = Pipe()
        p.standardInput = input
        p.standardOutput = output
        p.standardError = (try? FileHandle(forWritingTo: logURL)) ?? FileHandle.nullDevice
        buffer.removeAll()
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty {
                handle.readabilityHandler = nil
                return
            }
            DispatchQueue.main.async { self?.consume(data) }
        }
        p.terminationHandler = { [weak self] ended in
            DispatchQueue.main.async {
                guard let self, self.process === ended else { return }
                self.process = nil
                self.stdinPipe = nil
            }
        }
        do {
            try p.run()
            process = p
            stdinPipe = input
        } catch {
            onProblem?("Atölye'nin sunucusu başlatılamadı: \(error.localizedDescription)")
        }
    }

    private func consume(_ data: Data) {
        buffer.append(data)
        while let newline = buffer.firstIndex(of: 0x0A) {
            let line = String(decoding: buffer[buffer.startIndex..<newline], as: UTF8.self)
            buffer.removeSubrange(buffer.startIndex...newline)
            guard line.hasPrefix(notifyPrefix),
                  let json = try? JSONSerialization.jsonObject(
                    with: Data(line.dropFirst(notifyPrefix.count).utf8)) as? [String: String]
            else { continue }
            onNotification?(json)
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate,
    UNUserNotificationCenterDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var loginItem: NSMenuItem!
    private var shownPage: URL?
    private let collector = Collector()

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        buildWindow()

        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.requestAuthorization(options: [.alert, .sound]) { _, _ in }

        collector.onPage = { [weak self] url in self?.show(url) }
        collector.onProblem = { [weak self] text in self?.showProblem(text) }
        collector.onNotification = { payload in
            let content = UNMutableNotificationContent()
            content.title = payload["title"] ?? "Atölye"
            content.subtitle = payload["subtitle"] ?? ""
            content.body = payload["body"] ?? ""
            content.sound = .default
            center.add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
        }
        collector.start()
    }

    func applicationWillTerminate(_ notification: Notification) { collector.stop() }

    // Closing the window keeps the app in the Dock, so notifications go on
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        if !hasVisibleWindows { showWindow() }
        return true
    }

    private func showWindow() {
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func buildWindow() {
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1280, height: 860),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered, defer: false)
        window.title = "Atölye"
        window.minSize = NSSize(width: 900, height: 640)
        window.isReleasedWhenClosed = false
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = NSColor(red: 0.12, green: 0.13, blue: 0.16, alpha: 1)
        window.center()
        window.setFrameAutosaveName("atolye")

        webView = WKWebView(frame: .zero)
        webView.navigationDelegate = self
        webView.underPageBackgroundColor = window.backgroundColor
        window.contentView = webView
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func show(_ url: URL) {
        if shownPage == url { return }
        shownPage = url
        webView.load(URLRequest(url: url))
    }

    private func showProblem(_ text: String) {
        shownPage = nil
        let safe = text.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
        webView.loadHTMLString(
            "<meta charset=utf-8><body style='background:#1e2129;color:#e6e6e6;font:16px -apple-system;"
                + "display:grid;place-items:center;height:90vh'><p>\(safe)</p>",
            baseURL: nil)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        // The next check loads the page again
        shownPage = nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) { completionHandler([.banner, .list, .sound]) }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        DispatchQueue.main.async { self.showWindow() }
        completionHandler()
    }

    // MARK: Menu

    private func buildMenu() {
        let main = NSMenu()
        func submenu(_ title: String) -> NSMenu {
            let item = NSMenuItem()
            let menu = NSMenu(title: title)
            item.submenu = menu
            main.addItem(item)
            return menu
        }

        let app = submenu("Atölye")
        app.addItem(withTitle: "Atölye Hakkında", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        loginItem = app.addItem(withTitle: "Mac Açılınca Başlat", action: #selector(toggleLogin), keyEquivalent: "")
        loginItem.target = self
        refreshLoginItem()
        app.addItem(.separator())
        app.addItem(withTitle: "Atölye'yi Gizle", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "Atölye'den Çık", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        let edit = submenu("Düzen")
        edit.addItem(withTitle: "Kopyala", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Tümünü Seç", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")

        let view = submenu("Görüntü")
        let reload = view.addItem(withTitle: "Yenile", action: #selector(reloadPage), keyEquivalent: "r")
        reload.target = self
        let full = view.addItem(withTitle: "Tam Ekran", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        full.keyEquivalentModifierMask = [.command, .control]

        let win = submenu("Pencere")
        win.addItem(withTitle: "Küçült", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        win.addItem(withTitle: "Kapat", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")

        NSApp.mainMenu = main
        NSApp.windowsMenu = win
    }

    @objc private func reloadPage() {
        if let shownPage { webView.load(URLRequest(url: shownPage)) }
    }

    private func refreshLoginItem() {
        loginItem.state = SMAppService.mainApp.status == .enabled ? .on : .off
    }

    @objc private func toggleLogin() {
        do {
            if SMAppService.mainApp.status == .enabled {
                try SMAppService.mainApp.unregister()
            } else {
                try SMAppService.mainApp.register()
            }
        } catch {
            NSAlert(error: error).runModal()
        }
        if SMAppService.mainApp.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
        refreshLoginItem()
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
