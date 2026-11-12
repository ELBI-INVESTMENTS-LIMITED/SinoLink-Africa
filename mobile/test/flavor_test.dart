import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/api/token_store.dart';
import 'package:sinolink/core/auth/role.dart';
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
}

/// Logs in as whatever role it is told to.
class _LoginAs extends Interceptor {
  _LoginAs(this.role);
  final String role;
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    handler.resolve(Response(requestOptions: options, statusCode: 200, data: {'accessToken': 'a', 'refreshToken': 'r', 'role': role}));
  }
}

Widget _app(Widget home, List<Override> overrides) => ProviderScope(
      overrides: overrides,
      child: MaterialApp(localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: home),
    );

void main() {
  group('which roles belong in which app', () {
    test('the Buyer app is for buyers, the Partner app for agents, suppliers and logistics partners', () {
      expect(rolesForApp('buyer'), [Role.buyerIndividual, Role.buyerBusiness]);
      expect(rolesForApp('partner'), [Role.agent, Role.supplier, Role.logistics]);
    });
    test('without a flavour nothing is restricted', () {
      expect(rolesForApp(null), Role.values);
      expect(roleBelongsInApp(Role.logistics, null), isTrue);
    });
    test('a role belongs in exactly one of the two apps', () {
      for (final r in Role.values) {
        expect(roleBelongsInApp(r, 'buyer') != roleBelongsInApp(r, 'partner'), isTrue, reason: r.wire);
      }
    });
  });

  group('the Partner app', () {
    void phone(WidgetTester tester) {
      tester.view.physicalSize = const Size(800, 2000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
    }

    testWidgets('registration offers only partner roles, so a logistics partner can sign up', (tester) async {
      phone(tester);
      await tester.pumpWidget(_app(const RegisterScreen(), [appFlavorProvider.overrideWithValue('partner')]));
      await tester.pumpAndSettle();
      for (final t in ['Sourcing agent', 'Supplier', 'Logistics provider']) {
        expect(find.text(t), findsOneWidget, reason: t);
      }
      expect(find.text('Buyer (individual)'), findsNothing);
      expect(find.text('Buyer (business)'), findsNothing);
    });

    testWidgets('a buyer account signing in here is turned away and nothing is saved', (tester) async {
      phone(tester);
      final store = _Mem();
      final dio = Dio()..interceptors.add(_LoginAs('BUYER_INDIVIDUAL'));
      await tester.pumpWidget(_app(const LoginScreen(), [appFlavorProvider.overrideWithValue('partner'), dioProvider.overrideWithValue(dio), tokenStoreProvider.overrideWithValue(store)]));
      await tester.enterText(find.byType(TextFormField).at(0), 'amina@example.com');
      await tester.enterText(find.byType(TextFormField).at(1), 'correct-horse-battery');
      await tester.tap(find.widgetWithText(FilledButton, 'Log in'));
      await tester.pumpAndSettle();
      expect(find.textContaining('This is a buyer account'), findsOneWidget);
      expect(store.saved, isNull);
    });

    testWidgets('a logistics partner signs in', (tester) async {
      phone(tester);
      final store = _Mem();
      final dio = Dio()..interceptors.add(_LoginAs('LOGISTICS'));
      await tester.pumpWidget(_app(const LoginScreen(), [appFlavorProvider.overrideWithValue('partner'), dioProvider.overrideWithValue(dio), tokenStoreProvider.overrideWithValue(store)]));
      await tester.enterText(find.byType(TextFormField).at(0), 'freight@example.com');
      await tester.enterText(find.byType(TextFormField).at(1), 'correct-horse-battery');
      await tester.tap(find.widgetWithText(FilledButton, 'Log in'));
      await tester.pumpAndSettle();
      expect(store.saved?.role, 'LOGISTICS');
    });
  });

  testWidgets('the Buyer app offers only buyer types', (tester) async {
    tester.view.physicalSize = const Size(800, 2000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(_app(const RegisterScreen(), [appFlavorProvider.overrideWithValue('buyer')]));
    await tester.pumpAndSettle();
    expect(find.text('Logistics provider'), findsNothing);
    expect(find.text('Supplier'), findsNothing);
    expect(find.text('Buyer (individual)'), findsOneWidget);
  });

  testWidgets('the Buyer app turns a partner account away', (tester) async {
    tester.view.physicalSize = const Size(800, 2000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final store = _Mem();
    final dio = Dio()..interceptors.add(_LoginAs('SUPPLIER'));
    await tester.pumpWidget(_app(const LoginScreen(), [appFlavorProvider.overrideWithValue('buyer'), dioProvider.overrideWithValue(dio), tokenStoreProvider.overrideWithValue(store)]));
    await tester.enterText(find.byType(TextFormField).at(0), 'supplier@example.com');
    await tester.enterText(find.byType(TextFormField).at(1), 'correct-horse-battery');
    await tester.tap(find.widgetWithText(FilledButton, 'Log in'));
    await tester.pumpAndSettle();
    expect(find.textContaining('This is a partner account'), findsOneWidget);
    expect(store.saved, isNull);
  });
}
