import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/api/api_client.dart';
import '../../core/offline_queue.dart';
import '../../core/api/token_store.dart';
import '../../core/auth/role.dart';

final tokenStoreProvider = Provider((_) => TokenStore());


final offlineQueueProvider = Provider<OfflineQueue>((ref) => OfflineQueue(SecureQueueStore()));

/// False while the last request failed because the phone could not reach the server (NFR-USA-02).
final onlineProvider = StateProvider<bool>((ref) => true);

final dioProvider = Provider<Dio>((ref) {
  return buildDio(
    ref.watch(tokenStoreProvider),
    onSessionExpired: () => ref.read(authProvider.notifier).signedOut(),
    onConnection: (online) {
      if (ref.read(onlineProvider) != online) Future.microtask(() => ref.read(onlineProvider.notifier).state = online);
    },
  );
});

/// null role = signed out. `loading` is true while restoring a saved session at startup.
class AuthState {
  const AuthState({this.role, this.loading = true, this.epoch = 0});
  final Role? role;
  final bool loading;

  /// Changes on every sign-in and sign-out. Per-user providers watch it so one account never sees another's cached data.
  final int epoch;
}

class AuthController extends Notifier<AuthState> {
  @override
  AuthState build() {
    _restore();
    return const AuthState();
  }

  Future<void> _restore() async {
    final store = ref.read(tokenStoreProvider);
    // Signed in without "Remember me": the session ends when the app is closed, so a restart starts signed out.
    if (await store.sessionOnly()) {
      await store.clear();
      await ref.read(offlineQueueProvider).clear();
      state = const AuthState(loading: false);
      return;
    }
    final t = await store.read();
    state = AuthState(role: Role.parse(t?.role), loading: false);
  }

  /// Throws if credentials are wrong, the account is not verified yet, or it is not a mobile-app role (admins).
  Future<void> signIn(String identifier, String password, {bool remember = true}) async {
    final store = ref.read(tokenStoreProvider);
    final res = await ref.read(dioProvider).post('/auth/login', data: {
      'identifier': identifier,
      'password': password,
      'device': 'mobile',
    });
    final role = Role.parse(res.data['role'] as String?);
    if (role == null) throw StateError('unsupported role');
    await store.write(Tokens(
      access: res.data['accessToken'] as String,
      refresh: res.data['refreshToken'] as String,
      role: res.data['role'] as String,
    ));
    try {
      await store.setRemember(remember, identifier);
    } catch (_) {
      // The preference could not be saved; the person is still signed in.
    }
    state = AuthState(role: role, loading: false, epoch: state.epoch + 1);
  }

  /// The server changed this account's role (a buyer switching between individual and business). The server already
  /// reads the live role on every request; this makes the app choose the matching screens straight away.
  Future<void> roleChanged(Role role) async {
    final store = ref.read(tokenStoreProvider);
    final t = await store.read();
    if (t != null) await store.write(Tokens(access: t.access, refresh: t.refresh, role: role.wire));
    state = AuthState(role: role, loading: false, epoch: state.epoch + 1);
  }

  /// Creates the account; the server sends a 6-digit code to [identifier] (an email address or a phone number in E.164).
  /// Throws a DioException: 409 when the account exists, 400 when the details are not accepted.
  Future<void> register({required String identifier, required String password, required Role role}) async {
    await ref.read(dioProvider).post('/auth/register', data: {
      if (identifier.contains('@')) 'email': identifier else 'phone': identifier,
      'password': password,
      'role': role.wire,
      'acceptTerms': true,
      'device': 'mobile',
    });
  }

  /// Asks for a fresh code. Returns how many seconds to wait before asking again.
  Future<int> resendCode(String identifier) async {
    final r = await ref.read(dioProvider).post('/auth/resend-otp', data: {'identifier': identifier});
    return (r.data['retryAfterSeconds'] as num?)?.toInt() ?? 60;
  }

  /// Confirms the code. Throws a DioException (400) when it is wrong or expired.
  Future<void> verifyCode(String identifier, String code) async {
    await ref.read(dioProvider).post('/auth/verify-otp', data: {'identifier': identifier, 'code': code});
  }

  /// Sends a reset code to the contact. The server answers the same whether or not an account exists.
  Future<void> forgotPassword(String identifier) => ref.read(dioProvider).post('/auth/forgot-password', data: {'identifier': identifier});

  /// Sets a new password with the code that was sent. Throws a DioException (400 wrong or expired code, 429 too many tries).
  Future<void> resetPassword({required String identifier, required String code, required String newPassword}) =>
      ref.read(dioProvider).post('/auth/reset-password', data: {'identifier': identifier, 'code': code, 'newPassword': newPassword});

  Future<void> signOut() async {
    try {
      await ref.read(dioProvider).post('/auth/logout');
    } on DioException {
      // Local sign-out proceeds even if the server is unreachable.
    }
    await signedOut();
  }

  Future<void> signedOut() async {
    await ref.read(tokenStoreProvider).clear();
    await ref.read(offlineQueueProvider).clear();
    state = AuthState(loading: false, epoch: state.epoch + 1);
  }
}

final authProvider = NotifierProvider<AuthController, AuthState>(AuthController.new);
