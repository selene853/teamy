import Foundation

/// Polls the Teamy API and turns the result into a mood and a speech bubble.
@MainActor
final class PetModel: ObservableObject {
    @Published private(set) var mood: Mood = .sleeping
    @Published private(set) var bubble: String?
    @Published private(set) var snoozed = false

    let apiURL: URL
    let uiURL: URL
    static let pollSeconds: TimeInterval = 30

    private var summary = Summary.unreachable
    private var knownCoop: Set<String>?
    private var waveUntil: Date?
    private var snoozedUntil: Date?
    private var lastMessage: String?
    private var bubbleTask: Task<Void, Never>?
    private var timer: Timer?

    init(apiURL: URL, uiURL: URL) {
        self.apiURL = apiURL
        self.uiURL = uiURL
    }

    func start() {
        Task { await poll() }
        timer = Timer.scheduledTimer(withTimeInterval: Self.pollSeconds, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.poll() }
        }
    }

    func poll() async {
        var req = URLRequest(url: apiURL.appendingPathComponent("api/state"))
        req.timeoutInterval = 5
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard (resp as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
            let state = try JSONDecoder().decode(APIState.self, from: data)
            apply(summarize(state), coopIDs: Set(state.opportunities.filter { $0.status == "open" }.map(\.id)))
        } catch {
            apply(.unreachable, coopIDs: nil)
        }
    }

    // MARK: - User actions

    /// Hovering shows the current status even when nothing changed.
    func peek() {
        show(statusText, for: 5)
    }

    func toggleSnooze() {
        if snoozedUntil == nil {
            snoozedUntil = Date().addingTimeInterval(3600)
            show("Snoozing for an hour. Right-click to wake me.", for: 4)
        } else {
            snoozedUntil = nil
            lastMessage = nil // re-announce whatever needs attention
        }
        refresh()
    }

    /// Where a click should take the user.
    var dashboardURL: URL {
        var c = URLComponents(url: uiURL, resolvingAgainstBaseURL: false) ?? URLComponents()
        if c.path.isEmpty { c.path = "/" }
        switch mood {
        case .alarmed, .alert:
            c.queryItems = [URLQueryItem(name: "view", value: "inbox"), URLQueryItem(name: "select", value: "first")]
        case .waving:
            c.queryItems = [URLQueryItem(name: "view", value: "cooperation"), URLQueryItem(name: "select", value: "first")]
        case .idle, .sleeping:
            c.queryItems = [URLQueryItem(name: "view", value: "inbox")]
        }
        return c.url ?? uiURL
    }

    var statusText: String {
        if let until = snoozedUntil {
            return "Snoozing until \(until.formatted(date: .omitted, time: .shortened))."
        }
        if let m = decide(summary, waving: isWaving, snoozed: false).message { return m }
        return summary.openCoop > 0
            ? "All clear. \(summary.openCoop) cooperation idea\(summary.openCoop == 1 ? "" : "s") to look at."
            : "All clear. Nothing needs you."
    }

    // MARK: - Internals

    private var isWaving: Bool { waveUntil.map { $0 > Date() } ?? false }

    private func apply(_ s: Summary, coopIDs: Set<String>?) {
        if let ids = coopIDs {
            // The first poll only sets a baseline, so startup doesn't count as "new".
            if let known = knownCoop, !ids.subtracting(known).isEmpty {
                waveUntil = Date().addingTimeInterval(12)
                Task { [weak self] in
                    try? await Task.sleep(nanoseconds: 12_500_000_000)
                    self?.refresh()
                }
            }
            knownCoop = ids
        }
        summary = s
        refresh()
    }

    private func refresh() {
        if let until = snoozedUntil, until <= Date() { snoozedUntil = nil }
        snoozed = snoozedUntil != nil
        let d = decide(summary, waving: isWaving, snoozed: snoozed)
        mood = d.mood
        if d.message != lastMessage {
            lastMessage = d.message
            if let m = d.message { show(m, for: 10) }
        }
    }

    private func show(_ text: String, for seconds: Double) {
        bubble = text
        bubbleTask?.cancel()
        bubbleTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
            if !Task.isCancelled { self?.bubble = nil }
        }
    }
}
