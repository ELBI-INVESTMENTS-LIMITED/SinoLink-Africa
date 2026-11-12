import 'dart:ui' show Locale;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../features/auth/auth_controller.dart';

/// The language picked on the welcome screen, kept on the device so it applies before anyone has signed in (design PA-01).
/// Null means follow the phone. After sign-in a provider's own saved preference takes over.
class UiLocale extends Notifier<Locale?> {
  @override
  Locale? build() {
    _load();
    return null;
  }

  Future<void> _load() async {
    try {
      final code = await ref.read(tokenStoreProvider).readLocale();
      if (code != null && ['en', 'zh'].contains(code)) state = Locale(code);
    } catch (_) {
      // No stored choice (or no secure storage, as in tests): follow the phone.
    }
  }

  Future<void> choose(Locale locale) async {
    state = locale;
    try {
      await ref.read(tokenStoreProvider).writeLocale(locale.languageCode);
    } catch (_) {
      // The choice still applies for this run.
    }
  }
}

final uiLocaleProvider = NotifierProvider<UiLocale, Locale?>(UiLocale.new);
