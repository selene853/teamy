import AppKit

/// Teamy Ghost: a desktop pet that reflects the Teamy dashboard.
///
///   swift run --package-path pet -c release            run the ghost
///   swift run --package-path pet -c release TeamyGhost --status   print what it would show, then exit
///
/// Environment: TEAMY_API (default http://localhost:8787), TEAMY_UI (default http://localhost:5173).

func envURL(_ key: String, _ fallback: String) -> URL {
    let raw = ProcessInfo.processInfo.environment[key] ?? fallback
    guard let url = URL(string: raw), url.scheme == "http" || url.scheme == "https" else {
        FileHandle.standardError.write("\(key) must be an http(s) URL. Using \(fallback).\n".data(using: .utf8)!)
        return URL(string: fallback)!
    }
    return url
}

let apiURL = envURL("TEAMY_API", "http://localhost:8787")
let uiURL = envURL("TEAMY_UI", "http://localhost:5173")

/// Keeps menu-item closures alive while the menu is open.
final class MenuAction: NSObject {
    let run: () -> Void
    init(_ run: @escaping () -> Void) { self.run = run }
    @objc func fire() { run() }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var panel: NSPanel?
    private var model: PetModel!
    private var menuActions: [MenuAction] = []

    func applicationDidFinishLaunching(_ notification: Notification) {
        model = PetModel(apiURL: apiURL, uiURL: uiURL)
        let host = PetHostingView(rootView: PetRootView(model: model))
        host.sizingOptions = []
        host.onClick = { [weak self] in self?.openDashboard() }
        host.onHover = { [weak self] in self?.model.peek() }
        host.onMoved = { PetWindow.save(origin: $0) }
        host.onMenu = { [weak self] event, view in self?.showMenu(event, in: view) }

        let panel = PetWindow.make(content: host)
        panel.orderFrontRegardless()
        self.panel = panel
        model.start()
    }

    private func openDashboard() {
        NSWorkspace.shared.open(model.dashboardURL)
    }

    private func showMenu(_ event: NSEvent, in view: NSView) {
        let menu = NSMenu()
        menuActions.removeAll()
        func add(_ title: String, _ action: @escaping () -> Void) {
            let a = MenuAction(action)
            menuActions.append(a)
            let item = NSMenuItem(title: title, action: #selector(MenuAction.fire), keyEquivalent: "")
            item.target = a
            menu.addItem(item)
        }
        add("Open dashboard") { [weak self] in self?.openDashboard() }
        add("Check now") { [weak self] in Task { await self?.model.poll() } }
        add(model.snoozed ? "Wake up" : "Snooze for 1 hour") { [weak self] in self?.model.toggleSnooze() }
        menu.addItem(.separator())
        add("Quit Teamy Ghost") { NSApp.terminate(nil) }
        NSMenu.popUpContextMenu(menu, with: event, for: view)
    }
}

if CommandLine.arguments.contains("--status") {
    // Headless check: one poll, print the result, exit.
    Task { @MainActor in
        let model = PetModel(apiURL: apiURL, uiURL: uiURL)
        await model.poll()
        print("mood: \(model.mood)")
        print("says: \(model.statusText)")
        print("click opens: \(model.dashboardURL.absoluteString)")
        exit(0)
    }
    RunLoop.main.run()
} else {
    // Top-level code runs on the main thread; make that explicit for the compiler.
    MainActor.assumeIsolated {
        let app = NSApplication.shared
        let delegate = AppDelegate()
        app.delegate = delegate
        app.setActivationPolicy(.accessory) // no Dock icon, no menu bar
        app.run()
    }
}
