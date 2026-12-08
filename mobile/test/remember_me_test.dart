import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/api/token_store.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/auth/login_screen.dart';
import 'package:sinolink/l10n/app_localizations.dart';

const _tokens = Tokens(access: 'a', refresh: 'r', role: 'BUYER_INDIVIDUAL');

void main() {
  setUp(() => FlutterSecureStorage.setMockInitialValues({}));

  test('Remember me ticked: the session and the email are kept, and sign-out keeps only the email', () async {
    final store = TokenStore();
    await store.write(_tokens);
    await store.setRemember(true, 'amina@example.com');
    expect(await store.sessionOnly(), isFalse);
    expect(await store.readLastLogin(), 'amina@example.com');
    await store.clear();
    expect(await store.read(), isNull);
    expect(await store.readLastLogin(), 'amina@example.com', reason: 'signing out keeps what the person asked to remember');
  });

  test('Remember me unticked: the session is marked to end with the app, and no email is kept', () async {
    final store = TokenStore();
    await store.setRemember(true, 'old@example.com');
    await store.write(_tokens);
    await store.setRemember(false, 'amina@example.com');
    expect(await store.sessionOnly(), isTrue);
    expect(await store.readLastLogin(), isNull);
  });

  test('a session saved without Remember me is gone after the app restarts', () async {
    final store = TokenStore();
    await store.write(_tokens);
    await store.setRemember(false, 'amina@example.com');
    final c = ProviderContainer(overrides: [tokenStoreProvider.overrideWithValue(store)]);
    addTearDown(c.dispose);
    c.read(authProvider);
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(c.read(authProvider).role, isNull);
    expect(c.read(authProvider).loading, isFalse);
    expect(await store.read(), isNull);
  });

  test('a session saved with Remember me is restored after the app restarts', () async {
    final store = TokenStore();
    await store.write(_tokens);
    await store.setRemember(true, 'amina@example.com');
    final c = ProviderContainer(overrides: [tokenStoreProvider.overrideWithValue(store)]);
    addTearDown(c.dispose);
    c.read(authProvider);
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(c.read(authProvider).role, isNotNull);
  });

  testWidgets('the login screen offers Remember me, ticked, and fills in the remembered email', (tester) async {
    FlutterSecureStorage.setMockInitialValues({'last_login': 'amina@example.com'});
    tester.view.physicalSize = const Size(800, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(const ProviderScope(child: MaterialApp(localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: LoginScreen())));
    await tester.pumpAndSettle();
    expect(find.text('Remember me'), findsOneWidget);
    expect(tester.widget<CheckboxListTile>(find.byType(CheckboxListTile)).value, isTrue);
    expect(find.text('amina@example.com'), findsOneWidget);
    await tester.tap(find.byType(CheckboxListTile));
    await tester.pump();
    expect(tester.widget<CheckboxListTile>(find.byType(CheckboxListTile)).value, isFalse);
  });
}
