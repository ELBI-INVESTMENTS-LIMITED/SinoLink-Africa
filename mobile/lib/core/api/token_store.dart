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

  Future<void> clear() => _s.deleteAll();
}
