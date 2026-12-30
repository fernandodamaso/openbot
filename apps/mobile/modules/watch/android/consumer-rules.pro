-keepclassmembers class org.webrtc.audio.JavaAudioDeviceModule {
  org.webrtc.audio.WebRtcAudioRecord audioInput;
  org.webrtc.audio.WebRtcAudioTrack audioOutput;
}
-keepclassmembers class org.webrtc.audio.WebRtcAudioRecord {
  android.media.AudioRecord audioRecord;
}
-keepclassmembers class org.webrtc.audio.WebRtcAudioTrack {
  android.media.AudioTrack audioTrack;
}
