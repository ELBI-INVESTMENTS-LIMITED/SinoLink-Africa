import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/api/api_client.dart';
import '../../core/api/token_store.dart';
import '../../core/auth/flavor.dart';
import '../../core/auth/role.dart';

final tokenStoreProvider = Provider((_) => TokenStore());

final dioProvider = Provider<Dio>((ref) {
  return buildDio(
    ref.watch(tokenStoreProvider),
    onSessionExpired: () => ref.read(authProvider.notifier).signedOut(),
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
    final t = await ref.read(tokenStoreProvider).read();
    state = AuthState(role: Role.parse(t?.role), loading: false);
  }

  /// Throws if credentials are wrong or the account is not a mobile-app role.
  Future<void> signIn(String identifier, String password) async {
    final store = ref.read(tokenStoreProvider);
    final res = await ref.read(dioProvider).post('/auth/login', data: {
      'identifier': identifier,
      'password': password,
      'device': 'mobile',
    });
    final role = Role.parse(res.data['role'] as String?);
    if (role == null) throw StateError('unsupported role');
    if (!roleAllowedInFlavor(role, currentFlavor)) {
      // Signing in worked on the server, so end that session rather than leave it open, and keep nothing locally.
      try {
        await ref.read(dioProvider).post('/auth/logout', options: Options(headers: {'Authorization': 'Bearer ${res.data['accessToken']}'}));
      } on DioException {
        // the session expires on its own; the account is still kept out of this app
      }
      throw WrongAppException(currentFlavor!);
    }
    await store.write(Tokens(
      access: res.data['accessToken'] as String,
      refresh: res.data['refreshToken'] as String,
      role: res.data['role'] as String,
    ));
    state = AuthState(role: role, loading: false, epoch: state.epoch + 1);
  }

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
    state = AuthState(loading: false, epoch: state.epoch + 1);
  }
}

final authProvider = NotifierProvider<AuthController, AuthState>(AuthController.new);
