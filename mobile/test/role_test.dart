import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/auth/role.dart';

void main() {
  test('buyer and provider roles are classified correctly', () {
    expect(Role.parse('BUYER_BUSINESS')!.isBuyer, isTrue);
    expect(Role.parse('AGENT')!.isProvider, isTrue);
    expect(Role.parse('LOGISTICS')!.allowsChinese, isTrue);
    expect(Role.parse('BUYER_INDIVIDUAL')!.allowsChinese, isFalse);
  });

  test('admin roles are rejected by the mobile app', () {
    expect(Role.parse('ADMIN_SUPER'), isNull);
    expect(Role.parse(null), isNull);
  });
}
