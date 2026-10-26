import 'package:flutter/services.dart' show appFlavor;
import 'role.dart';

/// The build flavour this app was made as: "buyer", "partner", or null when run without one (tests, a plain
/// `flutter run`). Set with `flutter build ... --flavor buyer`.
String? get currentFlavor => appFlavor;

/// The Buyer app is for buyers and the Partner app for providers (agents, suppliers, logistics). With no flavour
/// every role is allowed, which keeps development simple. The server still decides what each account may do.
bool roleAllowedInFlavor(Role role, String? flavor) => switch (flavor) {
      'buyer' => role.isBuyer,
      'partner' => role.isProvider,
      _ => true,
    };

/// Signing in worked but the account belongs in the other app.
class WrongAppException implements Exception {
  const WrongAppException(this.flavor);
  final String flavor;
  @override
  String toString() => 'This account belongs in the other app (this is the $flavor app).';
}
