import AppKit
import SwiftUI

enum PetWindow {
    static let size = NSSize(width: 220, height: 220)
    private static let originKey = "ghostOrigin"

    /// A borderless, see-through panel that floats above other windows on every Space.
    @MainActor
    static func make(content: NSView) -> NSPanel {
        let panel = NSPanel(
            contentRect: NSRect(origin: savedOrigin() ?? defaultOrigin(), size: size),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.level = .floating
        panel.hidesOnDeactivate = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        panel.contentView = content
        return panel
    }

    static func save(origin: NSPoint) {
        UserDefaults.standard.set(NSStringFromPoint(origin), forKey: originKey)
    }

    @MainActor
    private static func savedOrigin() -> NSPoint? {
        guard let s = UserDefaults.standard.string(forKey: originKey) else { return nil }
        let p = NSPointFromString(s)
        let center = NSPoint(x: p.x + size.width / 2, y: p.y + size.height / 2)
        // Ignore a saved spot that is no longer on any screen (e.g. a display was unplugged).
        return NSScreen.screens.contains { $0.visibleFrame.contains(center) } ? p : nil
    }

    @MainActor
    private static func defaultOrigin() -> NSPoint {
        let frame = (NSScreen.main ?? NSScreen.screens.first)?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 800)
        return NSPoint(x: frame.maxX - size.width - 24, y: frame.minY + 16)
    }
}

/// Hosts the SwiftUI ghost and handles dragging, clicking, right-clicking and hovering.
final class PetHostingView: NSHostingView<PetRootView> {
    var onClick: (() -> Void)?
    var onMenu: ((NSEvent, NSView) -> Void)?
    var onHover: (() -> Void)?
    var onMoved: ((NSPoint) -> Void)?

    private var dragStart: NSPoint?
    private var originStart: NSPoint?
    private var moved = false
    private var hoverArea: NSTrackingArea?

    required init(rootView: PetRootView) {
        super.init(rootView: rootView)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func mouseDown(with event: NSEvent) {
        dragStart = NSEvent.mouseLocation
        originStart = window?.frame.origin
        moved = false
    }

    override func mouseDragged(with event: NSEvent) {
        guard let start = dragStart, let origin = originStart, let window else { return }
        let p = NSEvent.mouseLocation
        let dx = p.x - start.x
        let dy = p.y - start.y
        // A few pixels of wobble still counts as a click.
        if !moved && hypot(dx, dy) < 3 { return }
        moved = true
        window.setFrameOrigin(NSPoint(x: origin.x + dx, y: origin.y + dy))
    }

    override func mouseUp(with event: NSEvent) {
        defer { dragStart = nil }
        guard dragStart != nil else { return }
        if moved, let window {
            onMoved?(window.frame.origin)
        } else {
            onClick?()
        }
    }

    override func rightMouseDown(with event: NSEvent) {
        onMenu?(event, self)
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let hoverArea { removeTrackingArea(hoverArea) }
        let area = NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self)
        addTrackingArea(area)
        hoverArea = area
    }

    override func mouseEntered(with event: NSEvent) {
        onHover?()
    }
}
