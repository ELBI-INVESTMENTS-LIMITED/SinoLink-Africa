import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/auth/role.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/chat/chat_socket.dart';
import 'package:sinolink/features/notifications/notifications_repository.dart';
import 'package:sinolink/features/orders/orders_repository.dart';
import 'package:sinolink/features/profile/profile_repository.dart';
import 'package:sinolink/features/requests/requests_repository.dart';
import 'package:sinolink/features/shell/role_shell.dart';
import 'package:sinolink/l10n/app_localizations.dart';

class _FakeAuth extends AuthController {
  _FakeAuth(this.role);
  final Role role;
  int signOuts = 0;
  @override
  AuthState build() => AuthState(role: role, loading: false);
  @override
  Future<void> signOut() async => signOuts++;
}

Widget _shell(Role role, _FakeAuth auth) => ProviderScope(
      overrides: [
        authProvider.overrideWith(() => auth),
        profileProvider.overrideWith((ref) async => {'displayName': 'Amina Otieno', 'businessName': 'Otieno Traders', 'countryCode': 'KE', 'locale': 'en'}),
        meProvider.overrideWith((ref) async => {'id': 'u1', 'phone': '+254700000001', 'email': null, 'sessionId': 's1'}),
        unreadCountProvider.overrideWith((ref) async => 0),
        inboxProvider.overrideWith((ref) async => []),
        myRequestsProvider.overrideWith((ref) async => []),
        ordersProvider.overrideWith((ref) async => []),
        addressesProvider.overrideWith((ref) async => []),
        orderSummaryProvider.overrideWith((ref) async => {'pending': {}, 'paid': {}, 'completed': 0, 'open': 0, 'rating': null, 'role': 'PROVIDER', 'orders': 0}),
        threadsProvider.overrideWith((ref) async => []),
        chatEventsProvider.overrideWith((ref) => const Stream<ChatEvent>.empty()),
        currenciesProvider.overrideWith((ref) async => [
              {'code': 'KES', 'name': 'Shilling', 'minorUnit': 2}
            ]),
      ],
      child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: RoleShell(role: role)),
    );

void _phone(WidgetTester tester) {
  tester.view.physicalSize = const Size(900, 3200);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
}

List<String> _tabs(WidgetTester tester) => [for (final d in tester.widgetList<NavigationDestination>(find.byType(NavigationDestination))) d.label];

void main() {
  testWidgets('a buyer has Home, Requests, Orders, Messages and Profile', (tester) async {
    _phone(tester);
    await tester.pumpWidget(_shell(Role.buyerBusiness, _FakeAuth(Role.buyerBusiness)));
    await tester.pumpAndSettle();
    expect(_tabs(tester), ['Home', 'Requests', 'Orders', 'Messages', 'Profile']);
    expect(find.text('What are you sourcing?'), findsOneWidget);
  });

  testWidgets('an individual buyer gets the same five tabs', (tester) async {
    _phone(tester);
    await tester.pumpWidget(_shell(Role.buyerIndividual, _FakeAuth(Role.buyerIndividual)));
    await tester.pumpAndSettle();
    expect(_tabs(tester), ['Home', 'Requests', 'Orders', 'Messages', 'Profile']);
  });

  for (final role in [Role.agent, Role.supplier, Role.logistics]) {
    testWidgets('${role.wire} has Inbox, Orders, Earnings and Me', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_shell(role, _FakeAuth(role)));
      await tester.pumpAndSettle();
      expect(_tabs(tester), ['Inbox', 'Orders', 'Earnings', 'Me']);
      expect(find.text('Inbox'), findsWidgets);
      expect(find.text('No new requests'), findsOneWidget);
    });
  }

  testWidgets('a provider signs out from the Me tab', (tester) async {
    _phone(tester);
    final auth = _FakeAuth(Role.supplier);
    await tester.pumpWidget(_shell(Role.supplier, auth));
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(of: find.byType(NavigationBar), matching: find.text('Me')));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.widgetWithText(OutlinedButton, 'Sign out'));
    await tester.tap(find.widgetWithText(OutlinedButton, 'Sign out'));
    await tester.pump();
    expect(auth.signOuts, 1);
  });

  testWidgets('a buyer signs out from the Profile tab', (tester) async {
    _phone(tester);
    final auth = _FakeAuth(Role.buyerBusiness);
    await tester.pumpWidget(_shell(Role.buyerBusiness, auth));
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(of: find.byType(NavigationBar), matching: find.text('Profile')));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.widgetWithText(OutlinedButton, 'Sign out'));
    await tester.tap(find.widgetWithText(OutlinedButton, 'Sign out'));
    await tester.pump();
    expect(auth.signOuts, 1);
  });

  testWidgets('the tab titles are the design\'s, with My requests for the buyer\'s list', (tester) async {
    _phone(tester);
    await tester.pumpWidget(_shell(Role.buyerBusiness, _FakeAuth(Role.buyerBusiness)));
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(of: find.byType(NavigationBar), matching: find.text('Requests')));
    await tester.pumpAndSettle();
    expect(find.descendant(of: find.byType(AppBar), matching: find.text('My requests')), findsOneWidget);
  });
}
