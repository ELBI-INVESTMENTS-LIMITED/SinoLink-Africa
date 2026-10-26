import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/api/api_client.dart';

void main() {
  test('release builds accept https only', () {
    expect(requireSecureBaseUrl('https://api.example.com/api/v1', release: true), 'https://api.example.com/api/v1');
    for (final bad in ['http://api.example.com/api/v1', 'ftp://x.example.com', 'api.example.com']) {
      expect(() => requireSecureBaseUrl(bad, release: true), throwsStateError, reason: bad);
    }
  });

  test('debug builds may use plain http for the emulator', () {
    expect(requireSecureBaseUrl('http://10.0.2.2:3000/api/v1', release: false), 'http://10.0.2.2:3000/api/v1');
  });

  test('garbage is rejected in every mode', () {
    expect(() => requireSecureBaseUrl('', release: false), throwsStateError);
    expect(() => requireSecureBaseUrl('::::', release: false), throwsStateError);
  });
}
