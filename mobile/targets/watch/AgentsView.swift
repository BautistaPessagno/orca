import SwiftUI

/// Screen 1: "N need you" summary, then one row per agent.
struct AgentsView: View {
  @EnvironmentObject private var store: AgentStore
  @Binding var path: [String]

  var body: some View {
    List {
      if store.hosts.isEmpty {
        SetupHint()
      } else {
        SummaryCard(counts: store.totals) {
          if let first = store.needsYou.first { path.append(first.id) }
        }
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
        ForEach(store.agents) { item in
          NavigationLink(value: item.id) { AgentRow(item: item) }
            .listRowBackground(
              RoundedRectangle(cornerRadius: 22).fill(Theme.card).opacity(item.agent.state == .done ? 0.7 : 1)
            )
        }
        ForEach(store.hosts.filter { store.errors[$0.hostId] != nil }) { host in
          Label(store.errors[host.hostId] ?? "", systemImage: "wifi.exclamationmark")
            .font(.footnote)
            .foregroundStyle(Theme.secondary)
            .listRowBackground(Color.clear)
        }
      }
    }
    .listStyle(.carousel)
    .navigationTitle {
      HStack {
        Text("Orca").foregroundStyle(Theme.accent).fontWeight(.bold)
        Spacer()
        Text(store.headerHostName).font(.footnote).foregroundStyle(Theme.secondary).lineLimit(1)
      }
    }
    .refreshable { await store.refresh() }
  }
}

private struct SummaryCard: View {
  let counts: Counts
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      HStack(spacing: 10) {
        Text("\(counts.needsYou)")
          .font(.system(.title3, design: .rounded).weight(.bold))
          .foregroundStyle(.black)
          .frame(width: 34, height: 34)
          .background(Theme.needsYou, in: Circle())
        VStack(alignment: .leading, spacing: 1) {
          Text(counts.needsYou == 1 ? "Needs you" : "Need you").font(.headline)
          Text("\(counts.working) working · \(counts.done) done")
            .font(.footnote)
            .foregroundStyle(Theme.needsYouSoft)
        }
        Spacer(minLength: 0)
      }
      .padding(.vertical, 10)
      .padding(.horizontal, 12)
      .background(Theme.needsYouFill, in: RoundedRectangle(cornerRadius: 22))
    }
    .buttonStyle(.plain)
    .disabled(counts.needsYou == 0)
    .accessibilityLabel("\(counts.needsYou) agents need you, \(counts.working) working")
  }
}

struct AgentRow: View {
  let item: HostAgent

  private var subtitle: String {
    let agent = item.agent
    switch agent.state {
    case .needsYou:
      return "\(agent.agentLabel) · \(agent.prompt?.title ?? agent.pendingTool.map { "wants to run \($0)" } ?? "needs you")"
    case .working:
      return "\(agent.agentLabel) · working · \(elapsed(since: agent.stateStartedAt))"
    case .done:
      return "\(agent.agentLabel) · done"
    case .idle:
      return agent.agentLabel
    }
  }

  var body: some View {
    HStack(spacing: 10) {
      StatusDot(state: item.agent.state)
      VStack(alignment: .leading, spacing: 1) {
        Text(item.agent.worktreeName).font(.headline).lineLimit(1)
        Text(subtitle)
          .font(.footnote)
          .foregroundStyle(item.agent.state == .needsYou ? Theme.needsYou : Theme.secondary)
          .lineLimit(2)
      }
    }
    .padding(.vertical, 6)
  }
}

private struct SetupHint: View {
  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Image(systemName: "iphone.gen3").font(.title2).foregroundStyle(Theme.accent)
      Text("Open Orca on your iPhone").font(.headline)
      Text("Your phone hands this Watch access to your paired Macs. No new QR code.")
        .font(.footnote)
        .foregroundStyle(Theme.secondary)
    }
    .listRowBackground(Color.clear)
  }
}
