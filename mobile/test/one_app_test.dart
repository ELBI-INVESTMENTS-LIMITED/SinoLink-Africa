import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/api/token_store.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/auth/login_screen.dart';
import 'package:sinolink/features/auth/register_screen.dart';
import 'package:sinolink/l10n/app_localizations.dart';

class _Mem extends TokenStore {
  Tokens? saved;
  @override
  Future<Tokens?> read() async => saved;
  @override
  Future<void> write(Tokens t) async => saved = t;
  @override
  Future<void> clear() async => saved = null;
  @override
  Future<bool> sessionOnly() async => false;
  @override
  Future<void> setRemember(bool remember, String identifier) async {}
  @override
  Future<String?> readLastLogin() async => null;
}

class _LoginAs extends Interceptor {
  _LoginAs(this.role);
  final String role;
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    handler.resolve(Response(requestOptions: options, statusCode: 200, data: {'accessToken': 'a', 'refreshToken': 'r', 'role': role}));
  }
}

Widget _app(Widget home, [List<Override> overrides = const []]) => ProviderScope(
      overrides: overrides,
      child: MaterialApp(localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: home),
    );

/// One app for everyone: the account's role chooses the screens, and no role is turned away at the door.
void main() {
  void phone(WidgetTester tester) {
    tester.view.physicalSize = const Size(800, 2000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
  }

  testWidgets('registration offers every role: both buyer types, agent, supplier and logistics', (tester) async {
    phone(tester);
    await tester.pumpWidget(_app(const RegisterScreen()));
    await tester.pumpAndSettle();
    for (final t in ['Buyer (individual)', 'Buyer (business)', 'Sourcing agent', 'Supplier', 'Logistics provider']) {
      expect(find.text(t), findsOneWidget, reason: t);
    }
  });

  for (final role in ['BUYER_INDIVIDUAL', 'BUYER_BUSINESS', 'LOGISTICS']) {
    testWidgets('a $role account signs in to the same app', (tester) async {
      phone(tester);
      final store = _Mem();
      final dio = Dio()..interceptors.add(_LoginAs(role));
      await tester.pumpWidget(_app(const LoginScreen(), [dioProvider.overrideWithValue(dio), tokenStoreProvider.overrideWithValue(store)]));
      await tester.enterText(find.byType(TextFormField).at(0), 'someone@example.com');
      await tester.enterText(find.byType(TextFormField).at(1), 'correct-horse-battery');
      await tester.tap(find.widgetWithText(FilledButton, 'Log in'));
      await tester.pumpAndSettle();
      expect(store.saved?.role, role);
    });
  }
}
