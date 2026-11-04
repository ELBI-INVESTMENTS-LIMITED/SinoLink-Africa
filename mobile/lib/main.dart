import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'app.dart';
import 'core/push/push_service.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Firebase reads the google-services.json of the flavour being run. If it cannot start (no Google services on the
  // phone, say) the app carries on without push rather than failing to open.
  var push = const NoPushService() as PushService;
  try {
    await Firebase.initializeApp();
    push = FirebasePushService();
  } catch (_) {
    // push stays off
  }
  runApp(ProviderScope(overrides: [pushServiceProvider.overrideWithValue(push)], child: const SinoLinkApp()));
}
