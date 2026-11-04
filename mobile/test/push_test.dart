import 'dart:async';
import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/api/token_store.dart';
import 'package:sinolink/core/auth/role.dart';
import 'package:sinolink/core/push/push_service.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/notifications/push_registration.dart';

class _FakePush implements PushService {
  _FakePush({this.allowed = true, this.deviceToken = 'fcm-token-1234567890abcdef'});
  final bool allowed;
  String? deviceToken;
  int permissionAsks = 0;
  final refresh = StreamController<String>.broadcast();
  final foreground = StreamController<void>.broadcast();

  @override
  Future<bool> requestPermission() async {
    permissionAsks++;
    return allowed;
  }

  @override
  Future<String?> token() async => deviceToken;
  @override
  Stream<String> get onTokenRefresh => refresh.stream;
  @override
  Stream<void> get onForeground => foreground.stream;
}

class _Memory extends TokenStore {
  _Memory([this.saved]);
  Tokens? saved;
  @override
  Future<Tokens?> read() async => saved;
  @override
  Future<void> write(Tokens t) async => saved = t;
  @override
  Future<void> clear() async => saved = null;
}

class _Api extends Interceptor {
  final calls = <RequestOptions>[];
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    calls.add(options);
    handler.resolve(Response(requestOptions: options, statusCode: 200, data: <String, dynamic>{}));
  }

  Iterable<RequestOptions> to(String method, String path) => calls.where((c) => c.method == method && c.path == path);
}

class _SignedIn extends AuthController {
  _SignedIn(this._role);
  final Role? _role;
  @override
  AuthState build() => AuthState(role: _role, loading: false);
}

ProviderContainer _container(_FakePush push, _Api api, {Role? role = Role.buyerIndividual}) {
  final c = ProviderContainer(overrides: [
    pushServiceProvider.overrideWithValue(push),
    dioProvider.overrideWithValue(Dio()..interceptors.add(api)),
    authProvider.overrideWith(() => _SignedIn(role)),
  ]);
  addTearDown(c.dispose);
  return c;
}

/// Lets every pending async step finish, however slowly the machine is running.
Future<void> _settle() => pumpEventQueue(times: 200);

void main() {
  group('registering this phone for push (FR-NOT-02)', () {
    test('a signed-in person is asked for permission, then the phone address is sent to the server', () async {
      final push = _FakePush();
      final api = _Api();
      _container(push, api).read(pushRegistrationProvider);
      await _settle();
      expect(push.permissionAsks, 1);
      expect(api.to('POST', '/devices').single.data, {'token': 'fcm-token-1234567890abcdef', 'platform': 'android'});
    });

    test('nothing is sent when the person says no to notifications', () async {
      final api = _Api();
      _container(_FakePush(allowed: false), api).read(pushRegistrationProvider);
      await _settle();
      expect(api.to('POST', '/devices'), isEmpty);
    });

    test('nothing is sent when the phone has no address (no Google services)', () async {
      final api = _Api();
      _container(_FakePush(deviceToken: null), api).read(pushRegistrationProvider);
      await _settle();
      expect(api.to('POST', '/devices'), isEmpty);
    });

    test('nobody signed in means nothing is asked or sent', () async {
      final push = _FakePush();
      final api = _Api();
      _container(push, api, role: null).read(pushRegistrationProvider);
      await _settle();
      expect(push.permissionAsks, 0);
      expect(api.calls, isEmpty);
    });

    test('a new address from Firebase is passed on while signed in', () async {
      final push = _FakePush();
      final api = _Api();
      _container(push, api).read(pushRegistrationProvider);
      await _settle();
      push.refresh.add('fcm-token-REFRESHED-1234567890');
      await _settle();
      expect(api.to('POST', '/devices').map((c) => (c.data as Map)['token']), ['fcm-token-1234567890abcdef', 'fcm-token-REFRESHED-1234567890']);
    });

    test('a failing server call is shrugged off, not thrown', () async {
      final c = ProviderContainer(overrides: [
        pushServiceProvider.overrideWithValue(_FakePush()),
        dioProvider.overrideWithValue(Dio()..interceptors.add(InterceptorsWrapper(onRequest: (o, h) => h.reject(DioException(requestOptions: o, type: DioExceptionType.connectionError))))),
        authProvider.overrideWith(() => _SignedIn(Role.supplier)),
      ]);
      addTearDown(c.dispose);
      c.read(pushRegistrationProvider);
      await _settle();
      expect(c.read(authProvider).role, Role.supplier, reason: 'registration failed quietly and nothing else changed');
    });
  });

  group('signing out', () {
    test('this phone is removed from the account first, then the session is ended', () async {
      final api = _Api();
      final c = ProviderContainer(overrides: [
        pushServiceProvider.overrideWithValue(_FakePush()),
        dioProvider.overrideWithValue(Dio()..interceptors.add(api)),
        tokenStoreProvider.overrideWithValue(_Memory(const Tokens(access: 'a', refresh: 'r', role: 'SUPPLIER'))),
      ]);
      addTearDown(c.dispose);
      await c.read(authProvider.notifier).signOut();
      expect(api.calls.map((r) => '${r.method} ${r.path}'), ['DELETE /devices', 'POST /auth/logout']);
      expect(api.to('DELETE', '/devices').single.data, {'token': 'fcm-token-1234567890abcdef'});
      expect(c.read(authProvider).role, isNull);
    });

    test('a phone with no push address signs out normally', () async {
      final api = _Api();
      final c = ProviderContainer(overrides: [
        pushServiceProvider.overrideWithValue(_FakePush(deviceToken: null)),
        dioProvider.overrideWithValue(Dio()..interceptors.add(api)),
        tokenStoreProvider.overrideWithValue(_Memory(const Tokens(access: 'a', refresh: 'r', role: 'SUPPLIER'))),
      ]);
      addTearDown(c.dispose);
      await c.read(authProvider.notifier).signOut();
      expect(api.calls.map((r) => '${r.method} ${r.path}'), ['POST /auth/logout']);
    });
  });

  test('without Firebase the app simply has push off', () async {
    const off = NoPushService();
    expect(await off.requestPermission(), isFalse);
    expect(await off.token(), isNull);
  });
}
