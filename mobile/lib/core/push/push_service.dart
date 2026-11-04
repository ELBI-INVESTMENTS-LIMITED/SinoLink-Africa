import 'dart:async';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// The phone's side of push notifications (FR-NOT-02). Kept behind an interface so the app and its tests never need
/// Firebase unless it was started: [main] swaps in [FirebasePushService] once Firebase is ready.
abstract class PushService {
  /// Asks the person for permission to show notifications (Android 13 and later). True when allowed.
  Future<bool> requestPermission();

  /// This phone's address for push, or null when there is none (no Google services, or not allowed).
  Future<String?> token();

  /// A new address is issued now and then; the server must be told.
  Stream<String> get onTokenRefresh;

  /// A notification arrived while the app is open, so the bell can refresh.
  Stream<void> get onForeground;
}

/// Used when Firebase is not available (tests, phones without Google services): push is simply off.
class NoPushService implements PushService {
  const NoPushService();
  @override
  Future<bool> requestPermission() async => false;
  @override
  Future<String?> token() async => null;
  @override
  Stream<String> get onTokenRefresh => const Stream.empty();
  @override
  Stream<void> get onForeground => const Stream.empty();
}

class FirebasePushService implements PushService {
  FirebasePushService([FirebaseMessaging? messaging]) : _fm = messaging ?? FirebaseMessaging.instance;
  final FirebaseMessaging _fm;

  @override
  Future<bool> requestPermission() async {
    final s = await _fm.requestPermission();
    return s.authorizationStatus == AuthorizationStatus.authorized || s.authorizationStatus == AuthorizationStatus.provisional;
  }

  // firebase_messaging marks getToken/onTokenRefresh deprecated in favour of register()/onRegistered, but those hand out
  // Firebase Installation IDs for direct-send. The backend uses the standard FCM HTTP v1 messages endpoint, which expects
  // the classic registration token, so these are the right calls until the backend moves to direct-send.
  @override
  // ignore: deprecated_member_use
  Future<String?> token() => _fm.getToken();

  @override
  // ignore: deprecated_member_use
  Stream<String> get onTokenRefresh => _fm.onTokenRefresh;

  @override
  Stream<void> get onForeground => FirebaseMessaging.onMessage.map((_) {});
}

final pushServiceProvider = Provider<PushService>((ref) => const NoPushService());
