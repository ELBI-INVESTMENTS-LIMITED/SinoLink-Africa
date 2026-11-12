import 'dart:async';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../auth/auth_controller.dart';
import 'notifications_repository.dart';

/// Notifications live in Postgres and the app reads them from the API (FR-NOT). While someone is signed in and the app is
/// open, the bell's unread count is refreshed every minute so a new quotation or order update shows up without a pull to
/// refresh. Nothing runs when signed out, and the timer stops with the app.
final unreadRefreshProvider = Provider<void>((ref) {
  Timer? timer;
  void sync(bool signedIn) {
    timer?.cancel();
    timer = signedIn ? Timer.periodic(const Duration(minutes: 1), (_) => ref.invalidate(unreadCountProvider)) : null;
  }

  ref.listen<bool>(authProvider.select((a) => a.role != null), (_, signedIn) => sync(signedIn), fireImmediately: true);
  ref.onDispose(() => timer?.cancel());
});
