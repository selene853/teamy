import Foundation

/// The parts of `GET /api/state` the ghost cares about. Unknown fields are ignored.
struct APIState: Decodable {
    struct Agent: Decodable { let enabled: Bool }
    struct Resolution: Decodable { let status: String }
    struct Conflict: Decodable {
        let id: String
        let severity: String
        let status: String
        let resolution: Resolution?
    }
    struct Opportunity: Decodable {
        let id: String
        let status: String
    }

    let agent: Agent
    let conflicts: [Conflict]
    let opportunities: [Opportunity]
}

enum Mood: Equatable {
    case idle, alert, alarmed, waving, sleeping
}

struct Summary: Equatable {
    var reachable: Bool
    var enabled: Bool
    /// Open conflicts whose resolution is awaiting approval (same rule as the dashboard's "Awaiting approval").
    var pending: Int
    var highPending: Int
    var openCoop: Int

    static let unreachable = Summary(reachable: false, enabled: false, pending: 0, highPending: 0, openCoop: 0)
}

func summarize(_ s: APIState) -> Summary {
    let waiting = s.conflicts.filter { $0.status != "resolved" && $0.resolution?.status == "awaiting_approval" }
    return Summary(
        reachable: true,
        enabled: s.agent.enabled,
        pending: waiting.count,
        highPending: waiting.filter { $0.severity == "high" }.count,
        openCoop: s.opportunities.filter { $0.status == "open" }.count
    )
}

/// Pure: what the ghost should look like and say for a given state.
func decide(_ s: Summary, waving: Bool, snoozed: Bool) -> (mood: Mood, message: String?) {
    if !s.reachable { return (.sleeping, "I can't reach Teamy. Is the server running?") }
    if !s.enabled { return (.sleeping, "The agent is paused. Zzz…") }
    if snoozed { return (.idle, nil) }
    if s.highPending > 0 {
        return (.alarmed, s.highPending == 1
            ? "A high-severity conflict needs you!"
            : "\(s.highPending) high-severity conflicts need you!")
    }
    if waving { return (.waving, "New cooperation idea! Two teammates could work together.") }
    if s.pending > 0 {
        return (.alert, s.pending == 1 ? "1 conflict needs your approval." : "\(s.pending) conflicts need your approval.")
    }
    return (.idle, nil)
}
