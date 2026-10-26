import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

/// Hides its child from screenshots, screen recording and the recent-apps preview while it is on screen
/// (Android FLAG_SECURE, set through MainActivity). Use it around identity documents, delivery addresses and the
/// delivery code. Where the platform side does not exist (tests, other platforms) it quietly does nothing.
class SecureScreen extends StatefulWidget {
  const SecureScreen({super.key, required this.child});
  final Widget child;

  static const _channel = MethodChannel('africa.sinolink/secure');
  // Secure screens can stack (an order opens a receipt, say). The flag stays on until the last one closes.
  static int _depth = 0;

  static Future<void> _apply(bool on) async {
    try {
      await _channel.invokeMethod<void>('setSecure', {'on': on});
    } on MissingPluginException {
      // no native side here
    } on PlatformException {
      // the window could not be changed; the screen still works
    }
  }

  @override
  State<SecureScreen> createState() => _SecureScreenState();
}

class _SecureScreenState extends State<SecureScreen> {
  @override
  void initState() {
    super.initState();
    if (SecureScreen._depth++ == 0) SecureScreen._apply(true);
  }

  @override
  void dispose() {
    if (--SecureScreen._depth == 0) SecureScreen._apply(false);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
