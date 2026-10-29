// Renders the real screens against a running API, with no fake data, to check the app and the server agree on every
// field. Skipped unless pointed at a server that the backend end-to-end scenario has just filled:
//
//   cd backend && E2E_FIXTURE=fixture.json E2E_ONLY=logistics node test/e2e/run.mjs
//   cd mobile  && LIVE_API=http://localhost:3100/api/v1 LIVE_FIXTURE=../backend/fixture.json flutter test test/live_api_test.dart
import 'dart:convert';
import 'dart:io';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/auth/role.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/logistics/carrier_screen.dart';
import 'package:sinolink/features/logistics/jobs_screen.dart';
import 'package:sinolink/features/logistics/logistics_requests_screen.dart';
import 'package:sinolink/features/orders/dispute_screen.dart';
import 'package:sinolink/features/orders/order_detail_screen.dart';
import 'package:sinolink/features/profile/profile_screen.dart';
import 'package:sinolink/l10n/app_localizations.dart';

class _FakeAuth extends AuthController {
  @override
  AuthState build() => const AuthState(role: Role.buyerIndividual, loading: false);
}

void main() {
  final api = Platform.environment['LIVE_API'];
  final fixturePath = Platform.environment['LIVE_FIXTURE'];
  if (api == null || fixturePath == null) {
    test('live API tests need LIVE_API and LIVE_FIXTURE', () {}, skip: 'set LIVE_API and LIVE_FIXTURE to run against a real server');
    return;
  }

  late Map<String, dynamic> fx;
  setUpAll(() {
    // flutter_test replaces HTTP with a stub that answers 400; these tests want the real network.
    HttpOverrides.global = null;
    fx = jsonDecode(File(fixturePath).readAsStringSync()) as Map<String, dynamic>;
  });

  // Real network calls only complete inside runAsync; the widget tester otherwise runs on fake time.
  Future<Dio> signedIn(WidgetTester tester, String phone) async {
    final dio = await tester.runAsync(() async {
      final r = await Dio(BaseOptions(baseUrl: api)).post('/auth/login', data: {'identifier': phone, 'password': fx['password'], 'device': 'live-test'});
      return Dio(BaseOptions(baseUrl: api, headers: {'Authorization': 'Bearer ${r.data['accessToken']}'}));
    });
    return dio!;
  }

  // Shows a screen with the real providers, then lets real network calls finish until [ready] holds.
  Future<void> show(WidgetTester tester, Widget home, Dio dio, Finder ready) async {
    tester.view.physicalSize = const Size(900, 3600);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    // Built inside runAsync too: the providers start their requests while the widget builds, and those must run on real time.
    await tester.runAsync(() async {
      await tester.pumpWidget(ProviderScope(
        overrides: [authProvider.overrideWith(() => _FakeAuth()), dioProvider.overrideWithValue(dio)],
        child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: home),
      ));
      for (var i = 0; i < 40 && ready.evaluate().isEmpty; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 250));
        await tester.pump();
      }
    });
    await tester.pump();
    if (ready.evaluate().isEmpty) {
      // Say what the screen showed instead, so a mismatch with the API is easy to see.
      debugPrint('SCREEN SHOWED: ${[for (final t in tester.widgetList<Text>(find.byType(Text))) t.data ?? t.textSpan?.toPlainText()].join(' | ')}');
    }
    expect(ready, findsWidgets, reason: 'the screen never showed what it should; the API answer may not match what the app reads');
  }

  testWidgets('buyer: the shipped order shows the real shipment timeline', (tester) async {
    await show(tester, OrderDetailScreen(id: fx['shippedOrder'] as String), await signedIn(tester, fx['buyer'] as String), find.text('Shipment'));
    expect(find.text('Mombasa Freight'), findsOneWidget);
    expect(find.text('MF-0001'), findsOneWidget);
    expect(find.text('Sea'), findsOneWidget);
    expect(find.text('12.5'), findsOneWidget);
    expect(find.text('Customs / processing'), findsOneWidget);
    expect(find.text('Held for inspection'), findsOneWidget);
    expect(find.textContaining('Mombasa'), findsWidgets);
    expect(find.text('Delivered'), findsWidgets);
  });

  testWidgets('buyer: the resolved dispute shows what was raised, the conversation and the decision', (tester) async {
    await show(tester, DisputeScreen(orderId: fx['disputedOrder'] as String), await signedIn(tester, fx['buyer'] as String), find.text('ARRIVED DAMAGED'));
    expect(find.text('Raised by the buyer'), findsOneWidget);
    expect(find.textContaining('two lanterns are cracked'), findsOneWidget);
    expect(find.textContaining('We packed them in a sealed double box'), findsOneWidget);
    expect(find.textContaining('The outer box was crushed'), findsOneWidget);
    expect(find.textContaining('You ·'), findsOneWidget, reason: 'the buyer\'s own reply');
    expect(find.textContaining('Provider ·'), findsOneWidget);
    expect(find.text('Decision: the payment was refunded to the buyer.'), findsOneWidget);
    expect(find.text('This dispute is closed. No more responses can be added.'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Send response'), findsNothing);
  });

  testWidgets('provider: sees the same dispute from their side', (tester) async {
    await show(tester, DisputeScreen(orderId: fx['disputedOrder'] as String), await signedIn(tester, fx['supplier'] as String), find.text('ARRIVED DAMAGED'));
    expect(find.textContaining('You ·'), findsOneWidget, reason: 'the provider\'s own response');
    expect(find.textContaining('Buyer ·'), findsOneWidget);
  });

  testWidgets('provider: the carrier screen shows the chosen partner and both quotes', (tester) async {
    await show(tester, CarrierScreen(orderId: fx['shippedOrder'] as String), await signedIn(tester, fx['supplier'] as String), find.text('Partner chosen'));
    expect(find.text('China → Kenya'), findsOneWidget);
    expect(find.text('Mombasa Freight'), findsWidgets);
    expect(find.text('Nairobi Express'), findsOneWidget);
    expect(find.textContaining('420.00'), findsOneWidget, reason: 'the revised price of 42000 minor units');
    expect(find.textContaining('28 days'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Choose this partner'), findsNothing);
  });

  testWidgets('logistics partner: the job list and the job, with the timeline and where the goods went', (tester) async {
    final dio = await signedIn(tester, fx['partner'] as String);
    await show(tester, const JobsScreen(), dio, find.text('China → Kenya'));
    await show(tester, JobScreen(orderId: fx['shippedOrder'] as String), dio, find.text('Shipment'));
    expect(find.textContaining('1 Moi Ave'), findsOneWidget);
    expect(find.text('Loaded on the vessel'), findsOneWidget);
    expect(find.text('Held for inspection'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Add tracking update'), findsNothing, reason: 'the order is completed');
  });

  testWidgets('logistics partner: the profile shows the lanes, modes, contact and transit times', (tester) async {
    await show(tester, const ProfileScreen(role: Role.logistics), await signedIn(tester, fx['partner'] as String), find.text('China → Uganda'));
    expect(find.text('China → Kenya'), findsOneWidget);
    expect(find.widgetWithText(TextFormField, 'Wanjiru'), findsOneWidget);
    expect(find.widgetWithText(TextFormField, 'Sea 30 days, air 5 days'), findsOneWidget);
  });

  testWidgets('logistics partner on the same lane: the request list loads and shows nothing open for them', (tester) async {
    await show(tester, const LogisticsRequestsScreen(), await signedIn(tester, fx['other'] as String), find.text('No shipment requests on your lanes right now.'));
  });
}
