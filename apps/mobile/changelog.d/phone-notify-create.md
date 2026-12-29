### Fixed

- **Android asks you for notifications**: on Android 13 and later, the app now asks one time if it can send notifications. Before, it never asked, so notifications stayed off until you turned them on in the system settings.
- **A new agent on the phone starts on an AI that can run**: when the default AI of the server is signed out or off, the app says so and uses a different AI that is ready. When no AI is ready, the app takes you to the AI providers or to a free model, and keeps the text that you typed.
- When you add an agent while the server still connects, the app now waits for the connection. Before, it showed an error.
- **Android notifications continue after you leave the app**: when Android closed the app screen, for example after you pressed Back, the app deleted its notification keys. New messages then showed no notification until you opened the app again.
