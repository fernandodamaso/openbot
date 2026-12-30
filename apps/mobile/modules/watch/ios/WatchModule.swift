import ExpoModulesCore

private let commandEvent = "onWatchCommand"
private let stateEvent = "onWatchState"
private let voiceEvent = "onWatchVoice"
private let voiceClosedEvent = "onWatchVoiceClosed"
private let liveMessageEvent = "onWatchLiveMessage"
private let liveStateEvent = "onWatchLiveState"

public class WatchModule: Module {
  private var live: WatchLivePeer?

  private func makeLivePeer() -> WatchLivePeer {
    WatchLivePeer(
      onMessage: { [weak self] data in self?.sendEvent(liveMessageEvent, ["data": data]) },
      onState: { [weak self] state in self?.sendEvent(liveStateEvent, ["state": state]) }
    )
  }

  private func closeLive() {
    live?.close()
    live = nil
  }

  public func definition() -> ModuleDefinition {
    Name("OpenBotWatch")

    Events(commandEvent, stateEvent, voiceEvent, voiceClosedEvent, liveMessageEvent, liveStateEvent)

    Constant("supported") { () -> Bool in
      WatchLink.shared.supported
    }

    Constant("voiceSupported") { () -> Bool in
      WatchLink.shared.supported
    }

    Function("state") { () -> [String: Bool] in
      WatchLink.shared.state()
    }

    Function("updateContext") { (payload: String) in
      WatchLink.shared.update(payload: payload)
    }

    Function("respond") { (id: String, result: String) in
      WatchLink.shared.respond(id: id, result: result)
    }

    Function("sendVoice") { (message: String) in
      WatchVoiceLink.shared.send(message: message)
    }

    Function("closeVoice") {
      WatchVoiceLink.shared.close()
    }

    AsyncFunction("liveOffer") { (promise: Promise) in
      self.closeLive()
      let peer = self.makeLivePeer()
      self.live = peer
      peer.offer { result in
        switch result {
        case .success(let sdp): promise.resolve(sdp)
        case .failure: promise.reject("ERR_WATCH_LIVE", "The live voice of the watch could not start.")
        }
      }
    }.runOnQueue(.main)

    AsyncFunction("liveAnswer") { (sdp: String, promise: Promise) in
      guard let live = self.live else {
        promise.reject("ERR_WATCH_LIVE", "The live voice of the watch ended.")
        return
      }
      live.answer(sdp) { error in
        if error == nil {
          promise.resolve(nil)
        } else {
          promise.reject("ERR_WATCH_LIVE", "The live voice of the watch got an invalid answer.")
        }
      }
    }.runOnQueue(.main)

    Function("liveMicrophone") { (enabled: Bool) in
      self.live?.setMicrophone(enabled)
    }

    Function("liveAudible") { (enabled: Bool) in
      self.live?.setAudible(enabled)
    }

    Function("liveLevels") { () -> [String: Double] in
      let levels = self.live?.levels
      return ["microphone": levels?.microphone ?? 0, "reply": levels?.reply ?? 0]
    }

    Function("liveClose") {
      self.closeLive()
    }

    OnStartObserving(voiceEvent) { [weak self] in
      WatchVoiceLink.shared.onMessage { message in self?.sendEvent(voiceEvent, ["message": message]) }
    }

    OnStopObserving(voiceEvent) {
      WatchVoiceLink.shared.onMessage(nil)
    }

    OnStartObserving(voiceClosedEvent) { [weak self] in
      WatchVoiceLink.shared.onClosed { self?.sendEvent(voiceClosedEvent, [:]) }
    }

    OnStopObserving(voiceClosedEvent) {
      WatchVoiceLink.shared.onClosed(nil)
    }

    OnDestroy {
      self.closeLive()
      WatchVoiceLink.shared.close()
    }

    OnStartObserving { [weak self] in
      WatchLink.shared.activate()
      WatchLink.shared.listen(
        commands: { id, command in
          self?.sendEvent(commandEvent, ["id": id, "command": command])
        },
        state: {
          self?.sendEvent(stateEvent, WatchLink.shared.state())
        }
      )
    }

    OnStopObserving {
      WatchLink.shared.listen(commands: nil, state: nil)
    }
  }
}

public class WatchAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    WatchLink.shared.activate()
    return true
  }
}
