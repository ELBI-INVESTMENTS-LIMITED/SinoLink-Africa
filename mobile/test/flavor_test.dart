import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/auth/flavor.dart';
import 'package:sinolink/core/auth/role.dart';

void main() {
  test('the buyer app takes buyers only', () {
    expect(roleAllowedInFlavor(Role.buyerIndividual, 'buyer'), isTrue);
    expect(roleAllowedInFlavor(Role.buyerBusiness, 'buyer'), isTrue);
    for (final r in [Role.agent, Role.supplier, Role.logistics]) {
      expect(roleAllowedInFlavor(r, 'buyer'), isFalse, reason: r.wire);
    }
  });

  test('the partner app takes providers only', () {
    for (final r in [Role.agent, Role.supplier, Role.logistics]) {
      expect(roleAllowedInFlavor(r, 'partner'), isTrue, reason: r.wire);
    }
    expect(roleAllowedInFlavor(Role.buyerIndividual, 'partner'), isFalse);
    expect(roleAllowedInFlavor(Role.buyerBusiness, 'partner'), isFalse);
  });

  test('without a flavour (development, tests) every role is allowed', () {
    for (final r in Role.values) {
      expect(roleAllowedInFlavor(r, null), isTrue);
    }
  });

  test('an unknown flavour name does not lock everyone out', () {
    expect(roleAllowedInFlavor(Role.supplier, 'staging'), isTrue);
  });
}
