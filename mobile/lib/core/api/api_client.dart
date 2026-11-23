import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'token_store.dart';

/// 10.0.2.2 is the host machine from the Android emulator.
/// Override with: flutter run --dart-define=API_BASE_URL=https://api.example.com/api/v1
const apiBaseUrl = String.fromEnvironment('API_BASE_URL', defaultValue: 'http://10.0.2.2:3000/api/v1');

/// A release build must talk to the API over TLS only (MASVS-NETWORK-1). Debug builds may use plain http so the
/// Android emulator can reach a local server. Returns the URL unchanged, or throws so a misconfigured release fails
/// at start-up instead of sending tokens in the clear.
String requireSecureBaseUrl(String url, {required bool release}) {
  final uri = Uri.tryParse(url);
  if (uri == null || !uri.hasAuthority) throw StateError('API_BASE_URL is not a valid URL');
  if (release && uri.scheme != 'https') throw StateError('Release builds require an https API_BASE_URL');
  return url;
}

/// Dio client that attaches the access token and transparently rotates the refresh token on 401.
/// True when the failure is the network, not the server: no answer at all (NFR-USA-02).
bool isOffline(DioException e) =>
    e.response == null && (e.type == DioExceptionType.connectionError || e.type == DioExceptionType.connectionTimeout || e.type == DioExceptionType.sendTimeout || e.type == DioExceptionType.receiveTimeout);

Dio buildDio(TokenStore store, {void Function()? onSessionExpired, void Function(bool online)? onConnection}) {
  final baseUrl = requireSecureBaseUrl(apiBaseUrl, release: kReleaseMode);
  final dio = Dio(BaseOptions(
    baseUrl: baseUrl,
    connectTimeout: const Duration(seconds: 15),
    receiveTimeout: const Duration(seconds: 30),
  ));
  final refreshDio = Dio(BaseOptions(baseUrl: baseUrl));
  Future<bool>? refreshing;

  Future<bool> refresh() async {
    final t = await store.read();
    if (t == null) return false;
    try {
      final r = await refreshDio.post('/auth/refresh', data: {'refreshToken': t.refresh});
      await store.write(Tokens(
        access: r.data['accessToken'] as String,
        refresh: r.data['refreshToken'] as String,
        role: r.data['role'] as String,
      ));
      return true;
    } on DioException {
      return false;
    }
  }

  dio.interceptors.add(InterceptorsWrapper(
    onRequest: (o, h) async {
      final t = await store.read();
      if (t != null) o.headers['Authorization'] = 'Bearer ${t.access}';
      h.next(o);
    },
    onResponse: (r, h) {
      onConnection?.call(true);
      h.next(r);
    },
    onError: (e, h) async {
      final req = e.requestOptions;
      if (isOffline(e)) {
        onConnection?.call(false);
      } else if (e.response != null) {
        onConnection?.call(true);
      }
      if (e.response?.statusCode == 401 && req.extra['retried'] != true && !req.path.startsWith('/auth/')) {
        refreshing ??= refresh().whenComplete(() => refreshing = null);
        if (await refreshing!) {
          req.extra['retried'] = true;
          try {
            return h.resolve(await dio.fetch(req));
          } on DioException catch (e2) {
            return h.next(e2);
          }
        }
        await store.clear();
        onSessionExpired?.call();
      }
      h.next(e);
    },
  ));
  return dio;
}

/// The stable machine-readable code from the API's error envelope, if the response had one.
String? errorCode(DioException e) {
  final data = e.response?.data;
  if (data is Map && data['error'] is Map) return (data['error'] as Map)['code'] as String?;
  return null;
}
