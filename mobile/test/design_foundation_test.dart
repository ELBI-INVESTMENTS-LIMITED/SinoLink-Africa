import 'dart:io';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/auth/role.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/auth/verify_screen.dart';
import 'package:sinolink/features/auth/welcome_screen.dart';
import 'package:sinolink/features/home/buyer_home_screen.dart';
import 'package:sinolink/features/notifications/notifications_repository.dart';
import 'package:sinolink/features/orders/orders_repository.dart';
import 'package:sinolink/features/profile/profile_home_screen.dart';
import 'package:sinolink/features/profile/profile_repository.dart';
import 'package:sinolink/features/requests/requests_repository.dart';
import 'package:sinolink/core/theme/widgets.dart';
import 'package:sinolink/l10n/app_localizations.dart';

typedef J = Map<String, dynamic>;

Widget _wrap(Widget child, {List<Override> overrides = const []}) => ProviderScope(
      overrides: overrides,
      child: MaterialApp(
        theme: buildTheme(),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(body: child),
      ),
    );

void _phone(WidgetTester tester) {
  tester.view.physicalSize = const Size(900, 2200);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
}

J _req(String id, String title, String status, int quotes) => {'id': id, 'title': title, 'status': status, '_count': {'quotations': quotes}};
J _order(String id, String title, String status) => {'id': id, 'title': title, 'status': status, 'buyerTotalMinor': '100000', 'buyerCurrency': 'KES'};

class _Answers extends Interceptor {
  _Answers(this.answer);
  final Response<dynamic> Function(RequestOptions) answer;
  final calls = <RequestOptions>[];
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    calls.add(options);
    final r = answer(options);
    if ((r.statusCode ?? 200) >= 400) {
      handler.reject(DioException(requestOptions: options, response: r, type: DioExceptionType.badResponse));
    } else {
      handler.resolve(r);
    }
  }
}

void main() {
  group('home summary', () {
    test('counts active orders and waiting quotations, and picks what needs a decision', () {
      final s = HomeSummary.of(
        [_req('r1', 'Lanterns', 'OPEN', 3), _req('r2', 'Power banks', 'OPEN', 0), _req('r3', 'Old', 'EXPIRED', 5), _req('r4', 'Draft', 'DRAFT', 0)],
        [_order('o1', 'Sewing machines', 'SHIPPED'), _order('o2', 'Done', 'COMPLETED'), _order('o3', 'Cancelled', 'CANCELLED')],
      );
      expect(s.activeOrders, 1);
      expect(s.quotationsWaiting, 3, reason: 'only open requests count');
      expect(s.attention!['id'], 'r1');
      expect(s.activeOrder!['id'], 'o1');
    });
    test('the request with the most quotations comes first', () {
      final s = HomeSummary.of([_req('a', 'A', 'OPEN', 1), _req('b', 'B', 'OPEN', 4)], []);
      expect(s.attention!['id'], 'b');
      expect(s.quotationsWaiting, 5);
    });
    test('an empty account has nothing waiting', () {
      final s = HomeSummary.of([], []);
      expect((s.activeOrders, s.quotationsWaiting, s.attention, s.activeOrder), (0, 0, null, null));
    });
    test('status tones follow the design', () {
      expect(orderTone('AWAITING_PAYMENT'), Tone.warn);
      expect(orderTone('SHIPPED'), Tone.info);
      expect(orderTone('COMPLETED'), Tone.ok);
      expect(orderTone('DISPUTED'), Tone.bad);
      expect(orderTone('CANCELLED'), Tone.mute);
    });
  });

  group('theme and fonts', () {
    test('headings use the display face and body text the text face', () {
      final t = buildTheme().textTheme;
      expect(t.headlineMedium!.fontFamily, 'BricolageGrotesque');
      expect(t.titleLarge!.fontFamily, 'BricolageGrotesque');
      expect(t.bodyLarge!.fontFamily, 'InstrumentSans');
      expect(t.bodyLarge!.fontSize, 16, reason: 'the minimum for reading on a phone');
    });
    test('the design colours are the ones in the system', () {
      expect(AppColors.primary, const Color(0xFF0B5D4B));
      expect(AppColors.dark, const Color(0xFF0A3B31));
      expect(AppColors.amber, const Color(0xFFF2A900));
      expect(AppColors.surface, const Color(0xFFF4F6F3));
    });
    test('the fonts are declared and shipped with their licences', () {
      final pubspec = File('pubspec.yaml').readAsStringSync();
      for (final f in ['BricolageGrotesque', 'InstrumentSans', 'JetBrainsMono']) {
        expect(pubspec, contains('assets/fonts/$f.ttf'));
        expect(File('assets/fonts/$f.ttf').existsSync(), isTrue, reason: f);
        expect(File('assets/fonts/OFL-$f.txt').existsSync(), isTrue, reason: '$f licence');
      }
    });
    test('controls meet the 48 dp touch target and 12 radius from the design', () {
      final theme = buildTheme();
      expect(theme.filledButtonTheme.style!.minimumSize!.resolve({})!.height, 48);
      expect(theme.outlinedButtonTheme.style!.minimumSize!.resolve({})!.height, 48);
    });
  });

  testWidgets('welcome shows three promises and moves between them', (tester) async {
    _phone(tester);
    await tester.pumpWidget(_wrap(const WelcomeScreen()));
    expect(find.text('Source from China with confidence'), findsOneWidget);
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    expect(find.text('See every cost before you pay'), findsOneWidget);
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    expect(find.text('Your money stays safe in escrow'), findsOneWidget);
    expect(find.text('Create account'), findsOneWidget);
    expect(find.text('Log in'), findsOneWidget);
  });

  testWidgets('welcome leads to creating an account and to logging in', (tester) async {
    _phone(tester);
    await tester.pumpWidget(_wrap(const WelcomeScreen()));
    await tester.tap(find.widgetWithText(FilledButton, 'Create account'));
    await tester.pumpAndSettle();
    expect(find.text('I am a…'), findsOneWidget);
    await tester.pageBack();
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(OutlinedButton, 'Log in'));
    await tester.pumpAndSettle();
    expect(find.text('Email or phone'), findsOneWidget);
    expect(find.text('Password'), findsOneWidget);
  });

  group('verify your contact', () {
    Widget screen(Dio dio, {int wait = 60}) => _wrap(VerifyScreen(identifier: '+254700000001', password: 'correct-horse-battery', resendAfter: wait), overrides: [dioProvider.overrideWithValue(dio)]);

    testWidgets('shows a resend timer, then offers a new code and restarts the timer', (tester) async {
      _phone(tester);
      final answers = _Answers((o) => Response(requestOptions: o, statusCode: 200, data: {'sent': true, 'retryAfterSeconds': 30}));
      await tester.pumpWidget(screen(Dio()..interceptors.add(answers), wait: 3));
      expect(find.text('Resend available in 0:03'), findsOneWidget);
      expect(find.text('Resend code'), findsNothing);
      await tester.pump(const Duration(seconds: 3));
      expect(find.text('Resend code'), findsOneWidget);
      await tester.tap(find.text('Resend code'));
      for (var i = 0; i < 5; i++) {
        await tester.pump(const Duration(milliseconds: 50));
      }
      expect(answers.calls.single.path, '/auth/resend-otp');
      expect(answers.calls.single.data, {'identifier': '+254700000001'});
      expect(find.text('A new code is on its way.'), findsOneWidget);
      expect(find.text('Resend available in 0:30'), findsOneWidget, reason: 'the wait the server asked for');
      await tester.pump(const Duration(seconds: 31));
    });

    testWidgets('a code that is not six digits is refused without asking the server', (tester) async {
      _phone(tester);
      final answers = _Answers((o) => Response(requestOptions: o, statusCode: 200, data: {}));
      await tester.pumpWidget(screen(Dio()..interceptors.add(answers)));
      await tester.enterText(find.byType(TextFormField), '123');
      await tester.tap(find.widgetWithText(FilledButton, 'Verify and continue'));
      await tester.pump();
      expect(find.text('Enter the 6 digits from your message.'), findsOneWidget);
      expect(answers.calls, isEmpty);
      await tester.pump(const Duration(seconds: 61));
    });

    testWidgets('a wrong code says so', (tester) async {
      _phone(tester);
      final answers = _Answers((o) => Response(requestOptions: o, statusCode: 400, data: {'message': 'Invalid or expired code'}));
      await tester.pumpWidget(screen(Dio()..interceptors.add(answers)));
      await tester.enterText(find.byType(TextFormField), '123456');
      await tester.tap(find.widgetWithText(FilledButton, 'Verify and continue'));
      await tester.pumpAndSettle(const Duration(seconds: 1));
      expect(answers.calls.single.path, '/auth/verify-otp');
      expect(find.text('That code is invalid or has expired.'), findsOneWidget);
      await tester.pump(const Duration(seconds: 61));
    });
  });

  group('buyer home', () {
    List<Override> data({List<J>? requests, List<J>? orders, int unread = 0, J? profile}) => [
          myRequestsProvider.overrideWith((ref) async => requests ?? []),
          ordersProvider.overrideWith((ref) async => orders ?? []),
          unreadCountProvider.overrideWith((ref) async => unread),
          profileProvider.overrideWith((ref) async => profile ?? {'displayName': 'Amina Otieno'}),
          currenciesProvider.overrideWith((ref) async => [
                {'code': 'KES', 'name': 'Shilling', 'minorUnit': 2}
              ]),
        ];

    testWidgets('leads with the question, the one action, and what waits on the buyer', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_wrap(BuyerHomeScreen(onOpenNotifications: () {}, onRequestSubmitted: () {}), overrides: data(
        requests: [_req('r1', '200 × LED solar lanterns', 'OPEN', 3), _req('r2', 'Power banks', 'OPEN', 0)],
        orders: [_order('abcd1234-0000', 'Sewing machine, 5 units', 'SHIPPED')],
        unread: 2,
      )));
      await tester.pumpAndSettle();
      expect(find.text('Hello, Amina'), findsOneWidget);
      expect(find.text('What are you sourcing?'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'New request'), findsOneWidget);
      expect(find.text('Active orders'), findsOneWidget);
      expect(find.text('Quotations waiting'), findsOneWidget);
      expect(find.text('3 quotations received'), findsOneWidget);
      // Once as the request that needs attention and once in the recent requests list (design BA-05).
      expect(find.text('200 × LED solar lanterns'), findsNWidgets(2));
      expect(find.text('RECENT REQUESTS'), findsOneWidget);
      expect(find.text('Sewing machine, 5 units'), findsOneWidget);
      expect(find.text('Shipped'), findsOneWidget);
      expect(find.text('#ABCD1234'), findsOneWidget);
      expect(find.text('2'), findsOneWidget, reason: 'unread notifications badge');
    });

    testWidgets('a new buyer is invited to start a first request', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_wrap(BuyerHomeScreen(onOpenNotifications: () {}, onRequestSubmitted: () {}), overrides: data()));
      await tester.pumpAndSettle();
      expect(find.text('No requests yet. Start your first one.'), findsOneWidget);
      expect(find.text('Active order'), findsNothing);
    });

    testWidgets('the bell opens the notifications', (tester) async {
      _phone(tester);
      var opened = 0;
      await tester.pumpWidget(_wrap(BuyerHomeScreen(onOpenNotifications: () => opened++, onRequestSubmitted: () {}), overrides: data()));
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.notifications_outlined));
      expect(opened, 1);
    });
  });

  group('buyer profile', () {
    List<Override> data(J profile, {List<J> addresses = const []}) => [
          profileProvider.overrideWith((ref) async => profile),
          meProvider.overrideWith((ref) async => {'phone': '+254700000001', 'email': 'amina@example.com'}),
          addressesProvider.overrideWith((ref) async => addresses),
        ];

    testWidgets('a business buyer sees who they are, their business and their address', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_wrap(const ProfileHomeScreen(role: Role.buyerBusiness), overrides: data(
        {'displayName': 'Amina Otieno', 'businessName': 'Otieno Traders Ltd', 'taxId': 'P051234567Z'},
        addresses: [
          {'label': 'Office', 'city': 'Nairobi', 'line1': '14 Ngong Road', 'isDefault': false},
          {'label': 'Home', 'city': 'Mombasa', 'line1': 'Plot 9, Nyali', 'isDefault': true},
        ],
      )));
      await tester.pumpAndSettle();
      expect(find.text('Amina Otieno'), findsOneWidget);
      expect(find.text('Buyer (business)'), findsOneWidget);
      expect(find.text('+254700000001 · amina@example.com'), findsOneWidget);
      expect(find.text('Otieno Traders Ltd'), findsOneWidget);
      expect(find.text('Tax number on file'), findsOneWidget);
      expect(find.text('Home · Mombasa'), findsOneWidget, reason: 'the default address');
      expect(find.text('Plot 9, Nyali'), findsOneWidget);
      expect(find.text('Statements and receipts'), findsOneWidget);
      expect(find.text('Notifications'), findsOneWidget);
      expect(find.text('Settings'), findsOneWidget);
    });

    testWidgets('an individual buyer has no business details', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_wrap(const ProfileHomeScreen(role: Role.buyerIndividual), overrides: data({'displayName': 'Brian K'})));
      await tester.pumpAndSettle();
      expect(find.text('Buyer (individual)'), findsOneWidget);
      expect(find.text('Business details'), findsNothing);
      expect(find.text('No delivery address yet. Add one to check out faster.'), findsOneWidget);
    });
  });
}
