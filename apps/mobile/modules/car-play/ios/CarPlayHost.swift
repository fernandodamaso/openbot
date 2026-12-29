import CarPlay
import UIKit
import os

private let carPlayLog = Logger(subsystem: "run.openbot.mobile", category: "CarPlay")

private typealias CarStepCompletion = (Bool, Error?) -> Void

private struct CarStep {
  let name: String
  let run: (CPInterfaceController, @escaping CarStepCompletion) -> Bool
  let applied: (CPInterfaceController) -> Bool
  let finished: (Bool) -> Void
  var retries = 2
}

@MainActor
public final class CarPlayHost: NSObject, CPInterfaceControllerDelegate {
  public static let shared = CarPlayHost()

  private static let rowLimit = 12
  private static let voicePoints: CGFloat = 120
  private static let rowPoints: CGFloat = 44
  private static let activationChecks = 4
  private static let voiceStateLimit = 5
  private static let activationDelay: UInt64 = 700_000_000
  private static let stepRetryDelay: TimeInterval = 0.5
  private static let stepLimit: TimeInterval = 4

  private var interfaceController: CPInterfaceController?
  private var snapshot: CarSnapshot?
  private var screen: CarScreen?
  private var tabBar: CPTabBarTemplate?
  private var agentList: CPListTemplate?
  private var channelList: CPListTemplate?
  private var workflowList: CPListTemplate?
  private var statusList: CPListTemplate?
  private var serverList: CPListTemplate?
  private var voice: CPVoiceControlTemplate?
  private var voicePresented = false
  private var steps: [CarStep] = []
  private var stepNumber = 0
  private var stepRuns = false
  private var activation: Task<Void, Never>?
  private var voiceSession: String?
  private var voiceShape: String?
  private var shownSheet: String?
  private var ownPops: Set<ObjectIdentifier> = []
  private var commandSink: ((String) -> Void)?
  private var stateSink: ((Bool) -> Void)?
  private var waitingCommands: [String] = []
  private var images: [String: UIImage] = [:]

  public var connected: Bool { interfaceController != nil }

  public func listen(commands: ((String) -> Void)?, state: ((Bool) -> Void)?) {
    commandSink = commands
    stateSink = state
    guard let commands else { return }
    let waiting = waitingCommands
    waitingCommands = []
    waiting.forEach(commands)
  }

  func connect(_ controller: CPInterfaceController) {
    resetSteps()
    interfaceController = controller
    controller.delegate = self
    tabBar = nil
    statusList = nil
    serverList = nil
    clearVoice()
    voice = nil
    voiceSession = nil
    voiceShape = nil
    shownSheet = nil
    renderRoot()
    CarPlayLink.shared.set(connected: true)
    stateSink?(true)
  }

  func disconnect() {
    interfaceController?.delegate = nil
    interfaceController = nil
    resetSteps()
    tabBar = nil
    agentList = nil
    channelList = nil
    workflowList = nil
    statusList = nil
    serverList = nil
    clearVoice()
    shownSheet = nil
    screen = nil
    images = [:]
    CarPlaySpeech.shared.stop()
    CarPlayLink.shared.set(connected: false)
    stateSink?(false)
  }

  public func update(snapshotText: String) {
    guard let next = CarJSON.decode(CarSnapshot.self, from: snapshotText), next != snapshot else { return }
    snapshot = next
    renderRoot()
  }

  public func show(screenText: String?) {
    let next = screenText.flatMap { CarJSON.decode(CarScreen.self, from: $0) }
    show(screen: next)
  }

  public func alert(text: String) {
    guard let alert = CarJSON.decode(CarAlert.self, from: text), interfaceController != nil else { return }
    let action = CPAlertAction(title: alert.button, style: .cancel) { [weak self] _ in
      self?.dismissPresented()
    }
    let template = CPAlertTemplate(titleVariants: alert.titles, actions: [action])
    dismissPresented()
    change("show the alert", applied: { $0.presentedTemplate === template }) { controller, done in
      controller.presentTemplate(template, animated: true, completion: done)
      return true
    }
  }

  private func change(
    _ name: String,
    applied: @escaping (CPInterfaceController) -> Bool = { _ in false },
    finished: @escaping (Bool) -> Void = { _ in },
    run: @escaping (CPInterfaceController, @escaping CarStepCompletion) -> Bool
  ) {
    guard interfaceController != nil else { return }
    steps.append(CarStep(name: name, run: run, applied: applied, finished: finished))
    runNextStep()
  }

  private func resetSteps() {
    steps = []
    stepNumber += 1
    stepRuns = false
  }

  private func runNextStep() {
    while !stepRuns, let controller = interfaceController, !steps.isEmpty {
      let step = steps.removeFirst()
      if step.applied(controller) {
        step.finished(true)
        continue
      }
      stepNumber += 1
      let number = stepNumber
      stepRuns = true
      let started = step.run(controller) { [weak self] done, error in
        self?.finish(step, number: number, done: done, reason: error?.localizedDescription ?? "no reason")
      }
      guard started else {
        stepRuns = false
        continue
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + Self.stepLimit) { [weak self] in
        self?.finish(step, number: number, done: false, reason: "no answer")
      }
    }
  }

  private func finish(_ step: CarStep, number: Int, done: Bool, reason: String) {
    guard stepRuns, number == stepNumber else { return }
    if done || interfaceController.map(step.applied) == true {
      stepRuns = false
      step.finished(true)
      runNextStep()
      return
    }
    carPlayLog.error("CarPlay did not \(step.name, privacy: .public): \(reason, privacy: .public)")
    guard step.retries > 0 else {
      stepRuns = false
      step.finished(false)
      runNextStep()
      return
    }
    stepNumber += 1
    let retry = stepNumber
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.stepRetryDelay) { [weak self] in
      guard let self, self.stepRuns, self.stepNumber == retry else { return }
      var next = step
      next.retries -= 1
      self.steps.insert(next, at: 0)
      self.stepRuns = false
      self.runNextStep()
    }
  }

  private func send(_ command: [String: String]) {
    let text = CarJSON.encode(command)
    if let commandSink {
      commandSink(text)
    } else {
      waitingCommands.append(text)
    }
  }

  private func renderRoot() {
    guard let controller = interfaceController else { return }
    guard let snapshot, snapshot.state == "ready" else {
      renderStatus(controller)
      return
    }
    statusList = nil
    if let tabBar, let agentList, let channelList, let workflowList {
      fill(agentList: agentList, channelList: channelList, workflowList: workflowList, from: snapshot)
      tabBar.updateTemplates([agentList, channelList, workflowList])
      fillServers(snapshot)
      return
    }
    let agents = CPListTemplate(title: snapshot.labels.agents, sections: [])
    let channels = CPListTemplate(title: snapshot.labels.channels, sections: [])
    let workflows = CPListTemplate(title: snapshot.labels.workflows, sections: [])
    agents.tabImage = UIImage(systemName: "person.2.fill")
    channels.tabImage = UIImage(systemName: "bubble.left.and.bubble.right.fill")
    workflows.tabImage = UIImage(systemName: "bolt.fill")
    fill(agentList: agents, channelList: channels, workflowList: workflows, from: snapshot)
    let bar = CPTabBarTemplate(templates: [agents, channels, workflows])
    agentList = agents
    channelList = channels
    workflowList = workflows
    tabBar = bar
    serverList = nil
    clearVoice()
    showRoot("show the tabs", bar, wanted: { [weak self] in self?.tabBar === bar }) { [weak self] in self?.tabBar = nil }
    if let screen { show(screen: screen) }
  }

  private func renderStatus(_ controller: CPInterfaceController) {
    tabBar = nil
    agentList = nil
    channelList = nil
    workflowList = nil
    let list = statusList ?? CPListTemplate(title: nil, sections: [])
    if let snapshot {
      list.emptyViewTitleVariants = snapshot.labels.emptyTitle
      list.emptyViewSubtitleVariants = snapshot.labels.emptyDetail
    }
    if #available(iOS 18.4, *) {
      list.showsSpinnerWhileEmpty = snapshot == nil
    }
    guard statusList == nil else { return }
    statusList = list
    serverList = nil
    clearVoice()
    showRoot("show the status", list, wanted: { [weak self] in self?.statusList === list }) { [weak self] in
      self?.statusList = nil
    }
  }

  private func showRoot(
    _ name: String, _ template: CPTemplate, wanted: @escaping () -> Bool, failed: @escaping () -> Void
  ) {
    change(
      name,
      applied: { $0.templates.contains { $0 === template } },
      finished: { done in if !done, wanted() { failed() } }
    ) { controller, done in
      guard wanted() else { return false }
      controller.setRootTemplate(template, animated: false, completion: done)
      return true
    }
  }

  private func fill(agentList: CPListTemplate, channelList: CPListTemplate, workflowList: CPListTemplate, from snapshot: CarSnapshot) {
    agentList.tabTitle = snapshot.labels.agents
    channelList.tabTitle = snapshot.labels.channels
    workflowList.tabTitle = snapshot.labels.workflows
    agentList.showsTabBadge = snapshot.badges.agents
    channelList.showsTabBadge = snapshot.badges.channels
    let limit = min(Self.rowLimit, CPListTemplate.maximumItemCount)
    var left = limit
    var agentSections: [CPListSection] = []
    if let server = snapshot.server {
      agentSections.append(CPListSection(items: [serverItem(server)]))
      left -= 1
    }
    agentSections += snapshot.agentSections.compactMap { section -> CPListSection? in
      let rows = Array(section.rows.prefix(max(0, left)))
      left -= rows.count
      guard !rows.isEmpty else { return nil }
      return CPListSection(items: rows.map(item), header: section.header, sectionIndexTitle: nil)
    }
    agentList.updateSections(agentSections)
    agentList.emptyViewTitleVariants = snapshot.labels.emptyTitle
    agentList.emptyViewSubtitleVariants = snapshot.labels.emptyDetail
    channelList.updateSections(section(snapshot.channels, header: snapshot.scope, limit: limit))
    channelList.emptyViewTitleVariants = snapshot.labels.channelsEmpty
    workflowList.updateSections(section(snapshot.workflows, header: snapshot.scope, limit: limit))
    workflowList.emptyViewTitleVariants = snapshot.labels.workflowsEmpty
    workflowList.emptyViewSubtitleVariants = snapshot.labels.workflowsDetail
  }

  private func section(_ rows: [CarRow], header: String?, limit: Int) -> [CPListSection] {
    let shown = rows.prefix(limit)
    return shown.isEmpty ? [] : [CPListSection(items: shown.map(item), header: header, sectionIndexTitle: nil)]
  }

  private func serverItem(_ row: CarRow) -> CPListItem {
    let item = CPListItem(
      text: row.title,
      detailText: row.detail,
      image: picture(row.picture, symbol: row.symbol, points: Self.rowPoints),
      accessoryImage: nil,
      accessoryType: .disclosureIndicator
    )
    item.handler = { [weak self] _, completion in
      self?.pushServers()
      completion()
    }
    return item
  }

  private func pushServers() {
    guard let controller = interfaceController, let snapshot else { return }
    if let shown = serverList, controller.templates.contains(where: { $0 === shown }) { return }
    let list = CPListTemplate(title: snapshot.labels.servers, sections: [])
    serverList = list
    fillServers(snapshot)
    change(
      "open the servers",
      applied: { $0.templates.contains { $0 === list } },
      finished: { [weak self] done in if !done, self?.serverList === list { self?.serverList = nil } }
    ) { [weak self] controller, done in
      guard self?.serverList === list else { return false }
      controller.pushTemplate(list, animated: true, completion: done)
      return true
    }
  }

  private func fillServers(_ snapshot: CarSnapshot) {
    guard let serverList else { return }
    let rows = snapshot.servers.prefix(min(Self.rowLimit, CPListTemplate.maximumItemCount)).map { row -> CPListItem in
      let item = CPListItem(
        text: row.title,
        detailText: row.detail,
        image: picture(row.picture, symbol: row.symbol, points: Self.rowPoints),
        accessoryImage: nil,
        accessoryType: .none
      )
      let command = row.command
      item.handler = { [weak self] _, completion in
        self?.send(["type": "row", "command": command])
        self?.closeServers()
        completion()
      }
      return item
    }
    serverList.updateSections(rows.isEmpty ? [] : [CPListSection(items: Array(rows))])
  }

  private func closeServers() {
    guard let list = serverList else { return }
    serverList = nil
    change("close the servers") { controller, done in
      guard controller.topTemplate === list else { return false }
      controller.popTemplate(animated: true, completion: done)
      return true
    }
  }

  private func item(_ row: CarRow) -> CPListItem {
    let marker = row.speaking ? "speaker.wave.2.fill" : row.unread ? "circle.fill" : nil
    let item = CPListItem(
      text: row.title,
      detailText: row.detail,
      image: picture(row.picture, symbol: row.symbol, points: Self.rowPoints),
      accessoryImage: marker.flatMap { UIImage(systemName: $0) },
      accessoryType: marker == nil ? .disclosureIndicator : .none
    )
    let command = row.command
    item.handler = { [weak self] _, completion in
      self?.send(["type": "row", "command": command])
      completion()
    }
    return item
  }

  private func picture(_ uri: String?, symbol: String?, points: CGFloat) -> UIImage? {
    if let uri, let image = fileImage(uri, points: points) { return image }
    guard let symbol else { return nil }
    return UIImage(systemName: symbol)
  }

  private func fileImage(_ uri: String, points: CGFloat) -> UIImage? {
    let key = "\(uri)#\(points)"
    if let cached = images[key] { return cached }
    let path = URL(string: uri)?.path ?? uri
    guard let data = FileManager.default.contents(atPath: path), let source = UIImage(data: data) else { return nil }
    let pixels = max(source.size.width, source.size.height)
    let image = UIImage(data: data, scale: max(1, pixels / points)) ?? source
    images[key] = image
    return image
  }

  private func show(screen next: CarScreen?) {
    screen = next
    guard interfaceController != nil else { return }
    guard let next else {
      dismissSheet()
      popVoice()
      return
    }
    let shape = voiceShapeOf(next)
    if voice == nil || voiceSession != next.session || voiceShape != shape {
      pushVoice(next, shape: shape)
    }
    applyVoice(next)
    applySheet(next)
  }

  private func voiceShapeOf(_ screen: CarScreen) -> String {
    screen.states
      .map { state in
        let buttons = state.buttons.map { [$0.id, $0.title, $0.symbol, $0.enabled ? "1" : "0"].joined(separator: "\u{1C}") }
        return [
          state.id,
          state.titles.joined(separator: "\u{1F}"),
          state.picture ?? "",
          state.symbol ?? "",
          state.repeats ? "1" : "0",
          buttons.joined(separator: "\u{1F}"),
        ].joined(separator: "\u{1E}")
      }
      .sorted()
      .joined(separator: "\u{1D}")
  }

  private func clearVoice() {
    activation?.cancel()
    activation = nil
    voice = nil
    voicePresented = false
    voiceSession = nil
    voiceShape = nil
  }

  private func voiceState(_ state: CarVoiceState, session: String) -> CPVoiceControlState {
    let voiceState = CPVoiceControlState(
      identifier: state.id,
      titleVariants: state.titles,
      image: picture(state.picture, symbol: state.symbol, points: Self.voicePoints),
      repeats: state.repeats
    )
    if #available(iOS 26.4, *) {
      let limit = CPVoiceControlState.maximumActionButtonCount
      voiceState.actionButtons = state.buttons.prefix(limit).map { definition -> CPButton in
        let id = definition.id
        let image = UIImage(systemName: definition.symbol) ?? UIImage(systemName: "circle") ?? UIImage()
        let button = CPButton(image: image) { [weak self] _ in
          self?.send(["type": "button", "session": session, "button": id])
        }
        button.title = definition.title
        button.isEnabled = definition.enabled
        return button
      }
    }
    return voiceState
  }

  private func pushVoice(_ screen: CarScreen, shape: String) {
    let ordered = screen.states.filter { $0.id == screen.active } + screen.states.filter { $0.id != screen.active }
    let states = ordered.prefix(Self.voiceStateLimit).map { voiceState($0, session: screen.session) }
    let template = CPVoiceControlTemplate(voiceControlStates: Array(states))
    let previous = voice
    let previousSession = voiceSession
    clearVoice()
    voice = template
    voiceSession = screen.session
    voiceShape = shape
    if let previous {
      dismissPresented()
      closeVoice("replace the voice screen", previous) { controller, done in
        controller.popTemplate(animated: false, completion: done)
      }
    }
    let animated = previous == nil || previousSession != screen.session
    change(
      "open the voice screen",
      applied: { $0.templates.contains { $0 === template } },
      finished: { [weak self] done in
        guard let self, self.voice === template else { return }
        guard done else {
          self.clearVoice()
          return
        }
        self.voicePresented = true
        if let current = self.screen { self.applyVoice(current) }
      }
    ) { [weak self] controller, done in
      guard self?.voice === template else { return false }
      controller.pushTemplate(template, animated: animated, completion: done)
      return true
    }
  }

  private func closeVoice(
    _ name: String, _ template: CPTemplate,
    pop: @escaping (CPInterfaceController, @escaping CarStepCompletion) -> Void
  ) {
    let id = ObjectIdentifier(template)
    change(name, finished: { [weak self] done in if !done { self?.ownPops.remove(id) } }) { [weak self] controller, done in
      guard controller.templates.contains(where: { $0 === template }) else { return false }
      self?.ownPops.insert(id)
      pop(controller, done)
      return true
    }
  }

  private func applyVoice(_ screen: CarScreen) {
    guard let voice, voicePresented else { return }
    if voice.activeStateIdentifier != screen.active {
      voice.activateVoiceControlState(withIdentifier: screen.active)
    }
    activation?.cancel()
    activation = Task { [weak self] in
      for _ in 0..<Self.activationChecks {
        try? await Task.sleep(nanoseconds: Self.activationDelay)
        guard !Task.isCancelled, let self, let current = self.voice, current === voice, let wanted = self.screen?.active else { return }
        if current.activeStateIdentifier == wanted { return }
        current.activateVoiceControlState(withIdentifier: wanted)
      }
    }
  }

  private func applySheet(_ screen: CarScreen) {
    guard let sheet = screen.sheet else {
      dismissSheet()
      return
    }
    guard shownSheet != sheet.id else { return }
    let session = screen.session
    let actions = sheet.options.map { option in
      CPAlertAction(title: option.title, style: option.cancel ? .cancel : .default) { [weak self] _ in
        guard let self else { return }
        self.dismissPresented(animated: true)
        self.send(["type": "sheet", "session": session, "sheet": sheet.id, "option": option.id])
      }
    }
    let template = CPActionSheetTemplate(title: sheet.title, message: sheet.message, actions: actions)
    dismissPresented()
    shownSheet = sheet.id
    change(
      "show the answers",
      applied: { $0.presentedTemplate === template },
      finished: { [weak self] done in if !done, self?.shownSheet == sheet.id { self?.shownSheet = nil } }
    ) { [weak self] controller, done in
      guard self?.shownSheet == sheet.id else { return false }
      controller.presentTemplate(template, animated: true, completion: done)
      return true
    }
  }

  private func dismissSheet() {
    guard shownSheet != nil else { return }
    dismissPresented(animated: true)
  }

  private func dismissPresented(animated: Bool = false) {
    shownSheet = nil
    change("close the open template") { controller, done in
      guard controller.presentedTemplate != nil else { return false }
      controller.dismissTemplate(animated: animated, completion: done)
      return true
    }
  }

  private func popVoice() {
    guard let voice else { return }
    clearVoice()
    closeVoice("close the voice screen", voice) { controller, done in
      controller.popToRootTemplate(animated: true, completion: done)
    }
  }

  public func templateDidDisappear(_ template: CPTemplate, animated: Bool) {
    if template === serverList, interfaceController?.templates.contains(where: { $0 === template }) != true {
      serverList = nil
      return
    }
    guard template is CPVoiceControlTemplate else { return }
    if ownPops.remove(ObjectIdentifier(template)) != nil { return }
    if interfaceController?.templates.contains(where: { $0 === template }) == true { return }
    guard template === voice, let session = voiceSession else { return }
    clearVoice()
    screen = nil
    dismissSheet()
    send(["type": "back", "session": session])
  }
}
