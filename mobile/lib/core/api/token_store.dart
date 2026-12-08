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

  /// "Remember me" on the login screen. Ticked: the session survives closing the app and the email or phone is offered
  /// again next time. Unticked: the session is dropped the next time the app starts, which suits a shared phone.
  Future<void> setRemember(bool remember, String identifier) async {
    if (remember) {
      await _s.delete(key: 'session_only');
      await _s.write(key: 'last_login', value: identifier);
    } else {
      await _s.write(key: 'session_only', value: '1');
      await _s.delete(key: 'last_login');
    }
  }

  /// True when the person signed in without "Remember me", so the session should not outlive the app.
  Future<bool> sessionOnly() async {
    try {
      return await _s.read(key: 'session_only') == '1';
    } catch (_) {
      return false; // storage unavailable: behave as before, keep the saved session
    }
  }

  Future<String?> readLastLogin() => _s.read(key: 'last_login');

  /// Signing out removes the session but keeps the language the person chose on the welcome screen, and the email or
  /// phone they asked to be remembered.
  Future<void> clear() async {
    for (final k in ['access', 'refresh', 'role', 'session_only']) {
      await _s.delete(key: k);
    }
  }

  Future<String?> readLocale() => _s.read(key: 'ui_locale');

  Future<void> writeLocale(String code) => _s.write(key: 'ui_locale', value: code);
}
