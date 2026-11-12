import 'package:flutter_secure_storage/flutter_secure_storage.dart';

class Tokens {
  const Tokens({required this.access, required this.refresh, required this.role});
  final String access;
  final String refresh;
  final String role;
}

class TokenStore {
  TokenStore([FlutterSecureStorage? storage]) : _s = storage ?? const FlutterSecureStorage();
  final FlutterSecureStorage _s;

  Future<Tokens?> read() async {
    final a = await _s.read(key: 'access');
    final r = await _s.read(key: 'refresh');
    final role = await _s.read(key: 'role');
    if (a == null || r == null || role == null) return null;
    return Tokens(access: a, refresh: r, role: role);
  }

  Future<void> write(Tokens t) async {
    await _s.write(key: 'access', value: t.access);
    await _s.write(key: 'refresh', value: t.refresh);
    await _s.write(key: 'role', value: t.role);
  }

  /// Signing out removes the session but keeps the language the person chose on the welcome screen.
  Future<void> clear() async {
    for (final k in ['access', 'refresh', 'role']) {
      await _s.delete(key: k);
    }
  }

  Future<String?> readLocale() => _s.read(key: 'ui_locale');

  Future<void> writeLocale(String code) => _s.write(key: 'ui_locale', value: code);
}
