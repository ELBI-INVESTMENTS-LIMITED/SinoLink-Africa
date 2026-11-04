import 'dart:async';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/role.dart';
import '../../core/push/push_service.dart';
import '../auth/auth_controller.dart';
import 'notifications_repository.dart';

/// Tells the server this phone's push address whenever someone signs in, and again when Firebase issues a new one
/// (FR-NOT-02). Watched once from the app root. Anything that goes wrong is ignored: push is a convenience, and the
/// in-app notification centre still has everything.
final pushRegistrationProvider = Provider<void>((ref) {
  final push = ref.watch(pushServiceProvider);
  final subscriptions = <StreamSubscription<dynamic>>[];

  Future<void> send(String token) async {
    try {
      await ref.read(dioProvider).post('/devices', data: {'token': token, 'platform': 'android'});
    } catch (_) {
      // The next sign-in or token refresh tries again.
    }
  }

  Future<void> start() async {
    try {
      if (!await push.requestPermission()) return;
      final token = await push.token();
      if (token != null) await send(token);
    } catch (_) {
      // No Google services on this phone, or the person said no.
    }
  }

  ref.listen<Role?>(authProvider.select((a) => a.role), (prev, role) {
    if (role != null && role != prev) unawaited(start());
  }, fireImmediately: true);

  subscriptions
    ..add(push.onTokenRefresh.listen((t) {
      if (ref.read(authProvider).role != null) unawaited(send(t));
    }))
    ..add(push.onForeground.listen((_) => ref.invalidate(unreadCountProvider)));

  ref.onDispose(() {
    for (final s in subscriptions) {
      unawaited(s.cancel());
    }
  });
});
