import SwiftUI

/// The sheet a counted set opens. Nothing is sent until Log set: the count is shown with a
/// confidence word, and the lifter can adjust it, attribute it to another supported exercise,
/// discard it, or stop counting for the rest of the workout.
struct RepReviewView: View {
    @EnvironmentObject var store: SessionStore
    let review: RepReview
    @State private var count: Int
    @State private var choosing = false

    init(review: RepReview) {
        self.review = review
        _count = State(initialValue: review.count)
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 8) {
                Text("Review")
                    .font(.system(.headline, design: .rounded))
                Text(verbatim: review.entryName)
                    .font(.system(.caption, design: .rounded))
                    .foregroundStyle(Theme.label2)
                    .lineLimit(2)
                    .multilineTextAlignment(.center)
                Text(verbatim: "\(count)")
                    .font(.system(size: 54, weight: .bold, design: .rounded).monospacedDigit())
                    .foregroundStyle(store.accent)
                    .accessibilityLabel(Text("Reps"))
                    .accessibilityValue(Text(verbatim: "\(count)"))
                Text(confidence)
                    .font(.system(.caption2, design: .rounded))
                    .foregroundStyle(Theme.label2)
                Stepper(value: $count, in: 0...200) {
                    Text("Reps")
                        .font(.system(.caption, design: .rounded))
                }
                Button {
                    store.logAutoReps(count: count)
                } label: {
                    Label { Text("Log set") } icon: { Image(systemName: "checkmark") }
                }
                .buttonStyle(PrimaryButtonStyle())
                Button {
                    choosing = true
                } label: {
                    Label { Text("Change exercise") } icon: { Image(systemName: "arrow.left.arrow.right") }
                }
                .buttonStyle(RowButtonStyle())
                .disabled(store.autoExerciseChoices.isEmpty)
                Button(role: .destructive) {
                    store.discardAutoReps()
                } label: {
                    Text("Discard")
                }
                .buttonStyle(RowButtonStyle(tint: Theme.red))
                Button(role: .destructive) {
                    store.stopAutoReps()
                } label: {
                    Text("Stop auto")
                }
                .buttonStyle(RowButtonStyle(tint: Theme.red))
            }
            .padding(.horizontal, 4)
        }
        .confirmationDialog(Text("Change exercise"), isPresented: $choosing, titleVisibility: .visible) {
            ForEach(store.autoExerciseChoices) { choice in
                Button(choice.name) { store.changeAutoExercise(to: choice.id, count: count) }
            }
            Button("Cancel", role: .cancel) {}
        }
    }

    private var confidence: String {
        // The app's language follows the phone, not necessarily the watch's system language.
        switch review.confidence {
        case .good: return store.L("Good")
        case .check: return store.L("Check")
        case .unsure: return store.L("Unsure")
        }
    }
}
