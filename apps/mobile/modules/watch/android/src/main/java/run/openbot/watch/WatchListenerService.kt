package run.openbot.watch

import com.google.android.gms.tasks.Task
import com.google.android.gms.wearable.CapabilityInfo
import com.google.android.gms.wearable.ChannelClient
import com.google.android.gms.wearable.WearableListenerService

class WatchListenerService : WearableListenerService() {
  override fun onRequest(nodeId: String, path: String, request: ByteArray): Task<ByteArray> =
    if (path == WatchVoiceLink.HOLD_PATH) WatchVoiceLink.hold() else WatchLink.receive(this, path, request)

  override fun onChannelOpened(channel: ChannelClient.Channel) {
    WatchVoiceLink.opened(this, channel)
  }

  override fun onChannelClosed(channel: ChannelClient.Channel, closeReason: Int, appSpecificErrorCode: Int) {
    WatchVoiceLink.closed(channel)
  }

  override fun onCapabilityChanged(info: CapabilityInfo) {
    WatchLink.activate(this)
    WatchLink.refresh()
  }
}
