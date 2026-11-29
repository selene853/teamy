import SwiftUI

/// Dome on top, straight sides, four scallops at the bottom.
struct GhostShape: Shape {
    func path(in r: CGRect) -> Path {
        let radius = r.width / 2
        let k = 0.5523 * radius // cubic approximation of a quarter circle
        let waveH = r.height * 0.08
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.minY + radius))
        p.addCurve(to: CGPoint(x: r.midX, y: r.minY),
                   control1: CGPoint(x: r.minX, y: r.minY + radius - k),
                   control2: CGPoint(x: r.midX - k, y: r.minY))
        p.addCurve(to: CGPoint(x: r.maxX, y: r.minY + radius),
                   control1: CGPoint(x: r.midX + k, y: r.minY),
                   control2: CGPoint(x: r.maxX, y: r.minY + radius - k))
        p.addLine(to: CGPoint(x: r.maxX, y: r.maxY - waveH))
        let scallops = 4
        let segW = r.width / CGFloat(scallops)
        var x = r.maxX
        for _ in 0..<scallops {
            p.addQuadCurve(to: CGPoint(x: x - segW, y: r.maxY - waveH),
                           control: CGPoint(x: x - segW / 2, y: r.maxY + waveH))
            x -= segW
        }
        p.closeSubpath()
        return p
    }
}

struct Smile: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.minY))
        p.addQuadCurve(to: CGPoint(x: r.maxX, y: r.minY), control: CGPoint(x: r.midX, y: r.minY + 2 * r.height))
        return p
    }
}

struct GhostView: View {
    let mood: Mood

    var body: some View {
        // Slow updates while asleep keep CPU use low.
        TimelineView(.periodic(from: .now, by: mood == .sleeping ? 0.2 : 1.0 / 30)) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate
            let fast = mood == .alert || mood == .waving
            let bob = sin(t * (fast ? 3.2 : 1.6)) * (mood == .sleeping ? 2 : 5)
            let shake = mood == .alarmed ? sin(t * 28) * 2.5 : 0
            let blinking = mood != .sleeping && t.truncatingRemainder(dividingBy: 4.3) < 0.14
            ghost(blinking: blinking)
                .offset(x: shake, y: bob)
        }
    }

    private var fill: Color {
        switch mood {
        case .alarmed: return Color(red: 1, green: 0.87, blue: 0.88)
        case .sleeping: return Color(white: 0.93)
        default: return .white
        }
    }

    private var glow: Color {
        switch mood {
        case .alarmed: return Color(red: 0.9, green: 0.28, blue: 0.3).opacity(0.65)
        case .alert: return Color(red: 0.96, green: 0.65, blue: 0.14).opacity(0.6)
        case .waving: return Color(red: 0.24, green: 0.39, blue: 0.87).opacity(0.55)
        case .idle: return Color.black.opacity(0.18)
        case .sleeping: return Color.black.opacity(0.08)
        }
    }

    @ViewBuilder
    private func ghost(blinking: Bool) -> some View {
        ZStack {
            GhostShape().fill(fill).shadow(color: glow, radius: 9)
            GhostShape().stroke(Color.black.opacity(0.08), lineWidth: 1)

            // Eyes
            HStack(spacing: 18) {
                eye(blinking: blinking)
                eye(blinking: blinking)
            }
            .offset(y: -10)

            // Cheeks
            if mood == .alarmed || mood == .waving {
                HStack(spacing: 34) {
                    Circle().fill(Color.pink.opacity(0.35)).frame(width: 10, height: 10)
                    Circle().fill(Color.pink.opacity(0.35)).frame(width: 10, height: 10)
                }
                .offset(y: 4)
            }

            mouth.offset(y: 10)

            if mood == .sleeping {
                Text("z z")
                    .font(.system(size: 13, weight: .bold, design: .rounded))
                    .foregroundColor(.gray)
                    .offset(x: 38, y: -44)
            }
        }
        .opacity(mood == .sleeping ? 0.65 : 1)
    }

    @ViewBuilder
    private func eye(blinking: Bool) -> some View {
        if mood == .sleeping {
            Capsule().fill(Color.black.opacity(0.7)).frame(width: 11, height: 2.5)
        } else {
            Ellipse()
                .fill(Color(white: 0.1))
                .frame(width: mood == .alarmed ? 10 : 9, height: blinking ? 1.5 : (mood == .alarmed ? 15 : 12))
        }
    }

    @ViewBuilder
    private var mouth: some View {
        switch mood {
        case .alarmed:
            Ellipse().fill(Color(white: 0.1)).frame(width: 10, height: 12)
        case .alert:
            Ellipse().fill(Color(white: 0.1)).frame(width: 7, height: 6)
        case .waving:
            Smile().stroke(Color(white: 0.1), style: StrokeStyle(lineWidth: 2, lineCap: .round)).frame(width: 14, height: 5)
        case .idle:
            Smile().stroke(Color(white: 0.1), style: StrokeStyle(lineWidth: 2, lineCap: .round)).frame(width: 9, height: 3)
        case .sleeping:
            EmptyView()
        }
    }
}

struct Bubble: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.system(size: 12, weight: .medium))
            .foregroundColor(Color(white: 0.12))
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(
                RoundedRectangle(cornerRadius: 10)
                    .fill(Color.white)
                    .shadow(color: .black.opacity(0.2), radius: 4, y: 1)
            )
            .frame(maxWidth: 200)
    }
}

struct PetRootView: View {
    @ObservedObject var model: PetModel

    var body: some View {
        VStack(spacing: 8) {
            Spacer(minLength: 0)
            if let text = model.bubble {
                Bubble(text: text)
                    .transition(.opacity.combined(with: .scale(scale: 0.9, anchor: .bottom)))
            }
            GhostView(mood: model.mood)
                .frame(width: 84, height: 96)
        }
        .padding(.bottom, 10)
        .frame(width: PetWindow.size.width, height: PetWindow.size.height)
        .animation(.easeOut(duration: 0.25), value: model.bubble)
    }
}
