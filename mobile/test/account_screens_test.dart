import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/auth/forgot_password_screen.dart';
import 'package:sinolink/features/orders/orders_repository.dart';
import 'package:sinolink/features/orders/statements_screen.dart';
import 'package:sinolink/features/profile/profile_repository.dart';
import 'package:sinolink/features/profile/settings_screen.dart';
import 'package:sinolink/features/requests/requests_repository.dart';
import 'package:sinolink/l10n/app_localizations.dart';

typedef J = Map<String, dynamic>;

/// Answers every request from a table, and remembers what was asked.
class _Server extends Interceptor {
  _Server(this.routes);
  final Map<String, int Function(RequestOptions)> routes; // "METHOD /path" -> status
  final calls = <RequestOptions>[];
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    calls.add(options);
    final status = routes['${options.method} ${options.path}']?.call(options) ?? 200;
    final r = Response(requestOptions: options, statusCode: status, data: <String, dynamic>{});
    if (status >= 400) {
      handler.reject(DioException(requestOptions: options, response: r, type: DioExceptionType.badResponse));
    } else {
      handler.resolve(r);
    }
  }

  Iterable<RequestOptions> to(String method, String path) => calls.where((c) => c.method == method && c.path == path);
}

Widget _app(Widget home, {List<Override> overrides = const []}) => ProviderScope(
      overrides: overrides,
      child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: home),
    );

void _phone(WidgetTester tester) {
  tester.view.physicalSize = const Size(900, 2400);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
}

J _order(String id, String title, String status) => {'id': id, 'title': title, 'status': status, 'buyerTotalMinor': '250000', 'buyerCurrency': 'KES', 'createdAt': '2026-10-20T10:00:00.000Z'};

final _currencies = currenciesProvider.overrideWith((ref) async => [
      {'code': 'KES', 'name': 'Shilling', 'minorUnit': 2}
    ]);

void main() {
  group('statements', () {
    test('only orders that have been paid have a receipt', () {
      final items = receiptable([
        _order('1', 'a', 'AWAITING_PAYMENT'),
        _order('2', 'b', 'PAID'),
        _order('3', 'c', 'CANCELLED'),
        _order('4', 'd', 'COMPLETED'),
        _order('5', 'e', 'REFUNDED'),
      ]);
      expect([for (final o in items) o['id']], ['2', '4', '5']);
    });

    testWidgets('lists each paid order with its status, amount and a receipt button', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const StatementsScreen(), overrides: [
        _currencies,
        ordersProvider.overrideWith((ref) async => [_order('abcdef12-0000', 'LED solar lanterns', 'COMPLETED'), _order('99999999-0000', 'Unpaid thing', 'AWAITING_PAYMENT')]),
      ]));
      await tester.pumpAndSettle();
      expect(find.text('LED solar lanterns'), findsOneWidget);
      expect(find.text('Completed'), findsOneWidget);
      expect(find.text('#ABCDEF12 · 2026-10-20'), findsOneWidget);
      expect(find.textContaining('2,500'), findsOneWidget);
      expect(find.text('Receipt (PDF)'), findsOneWidget, reason: 'one paid order, one receipt');
      expect(find.text('Unpaid thing'), findsNothing);
    });

    testWidgets('says what appears here when nothing has been paid', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const StatementsScreen(), overrides: [_currencies, ordersProvider.overrideWith((ref) async => [_order('1', 'x', 'AWAITING_PAYMENT')])]));
      await tester.pumpAndSettle();
      expect(find.text('Paid orders appear here with their receipts.'), findsOneWidget);
    });
  });

  group('settings', () {
    final sessions = [
      {'id': 's-this', 'device': 'mobile', 'createdAt': '2026-10-26T08:00:00.000Z'},
      {'id': 's-old', 'device': 'e2e', 'createdAt': '2026-10-20T08:00:00.000Z'},
      {'id': 's-web', 'device': 'browser', 'createdAt': '2026-10-21T08:00:00.000Z'},
    ];
    List<Override> data(List<J> list, Dio dio) => [
          sessionsProvider.overrideWith((ref) async => list),
          meProvider.overrideWith((ref) async => {'sessionId': 's-this'}),
          dioProvider.overrideWithValue(dio),
        ];

    test('the session in use is never one of the others', () {
      expect([for (final s in otherSessions(sessions, 's-this')) s['id']], ['s-old', 's-web']);
      expect(otherSessions(sessions, null), hasLength(3));
    });

    testWidgets('shows this phone and the other devices', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const SettingsScreen(), overrides: data(sessions, Dio())));
      await tester.pumpAndSettle();
      expect(find.text('This phone'), findsOneWidget);
      expect(find.text('Active now'), findsOneWidget);
      expect(find.text('e2e'), findsOneWidget);
      expect(find.text('browser'), findsOneWidget);
      expect(find.text('Signed in 2026-10-20'), findsOneWidget);
      expect(find.text('English'), findsOneWidget);
    });

    testWidgets('signing out other devices ends each of them and never this one', (tester) async {
      _phone(tester);
      final server = _Server({});
      await tester.pumpWidget(_app(const SettingsScreen(), overrides: data(sessions, Dio()..interceptors.add(server))));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(OutlinedButton, 'Sign out other devices'));
      await tester.pumpAndSettle();
      expect([for (final c in server.calls.where((c) => c.method == 'DELETE')) c.path], ['/auth/sessions/s-old', '/auth/sessions/s-web']);
      expect(find.text('Other devices signed out.'), findsOneWidget);
    });

    testWidgets('with no other device the button is off and says so', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const SettingsScreen(), overrides: data([sessions.first], Dio())));
      await tester.pumpAndSettle();
      expect(find.text('No other devices are signed in.'), findsOneWidget);
      expect(tester.widget<OutlinedButton>(find.widgetWithText(OutlinedButton, 'Sign out other devices')).onPressed, isNull);
    });

    testWidgets('a failure to sign a device out is reported', (tester) async {
      _phone(tester);
      final server = _Server({'DELETE /auth/sessions/s-old': (_) => 500});
      await tester.pumpWidget(_app(const SettingsScreen(), overrides: data(sessions, Dio()..interceptors.add(server))));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(OutlinedButton, 'Sign out other devices'));
      await tester.pumpAndSettle();
      expect(find.text('Could not save. Try again.'), findsOneWidget);
      expect(find.text('Other devices signed out.'), findsNothing);
    });
  });

  group('forgot password', () {
    Widget screen(Dio dio, {String id = ''}) => _app(ForgotPasswordScreen(identifier: id), overrides: [dioProvider.overrideWithValue(dio)]);

    testWidgets('a contact that is not an email or international number is refused before asking the server', (tester) async {
      _phone(tester);
      final server = _Server({});
      await tester.pumpWidget(screen(Dio()..interceptors.add(server)));
      await tester.enterText(find.byType(TextFormField), '0700');
      await tester.tap(find.widgetWithText(FilledButton, 'Send reset code'));
      await tester.pump();
      expect(server.calls, isEmpty);
      expect(find.textContaining('Enter an email address'), findsOneWidget);
    });

    testWidgets('asks for a code, then sets the new password with it', (tester) async {
      _phone(tester);
      final server = _Server({});
      await tester.pumpWidget(screen(Dio()..interceptors.add(server), id: 'amina@example.com'));
      await tester.tap(find.widgetWithText(FilledButton, 'Send reset code'));
      await tester.pumpAndSettle();
      expect(server.to('POST', '/auth/forgot-password').single.data, {'identifier': 'amina@example.com'});
      expect(find.textContaining('Code sent'), findsOneWidget);

      final fields = find.byType(TextFormField);
      await tester.enterText(fields.at(0), '123456');
      await tester.enterText(fields.at(1), 'a-brand-new-password');
      await tester.enterText(fields.at(2), 'a-brand-new-password');
      await tester.tap(find.widgetWithText(FilledButton, 'Reset password'));
      await tester.pumpAndSettle();
      expect(server.to('POST', '/auth/reset-password').single.data, {'identifier': 'amina@example.com', 'code': '123456', 'newPassword': 'a-brand-new-password'});
      expect(find.text('Password changed. Log in with your new password.'), findsOneWidget);
    });

    testWidgets('a short or mismatched password never reaches the server', (tester) async {
      _phone(tester);
      final server = _Server({});
      await tester.pumpWidget(screen(Dio()..interceptors.add(server), id: '+254700000001'));
      await tester.tap(find.widgetWithText(FilledButton, 'Send reset code'));
      await tester.pumpAndSettle();
      final fields = find.byType(TextFormField);
      await tester.enterText(fields.at(0), '123456');
      await tester.enterText(fields.at(1), 'short');
      await tester.enterText(fields.at(2), 'different');
      await tester.tap(find.widgetWithText(FilledButton, 'Reset password'));
      await tester.pump();
      expect(server.to('POST', '/auth/reset-password'), isEmpty);
      expect(find.text('Use at least 10 characters.'), findsOneWidget);
      expect(find.text('The passwords do not match.'), findsOneWidget);
    });

    testWidgets('a wrong code says so and the person can try again', (tester) async {
      _phone(tester);
      final server = _Server({'POST /auth/reset-password': (_) => 400});
      await tester.pumpWidget(screen(Dio()..interceptors.add(server), id: '+254700000001'));
      await tester.tap(find.widgetWithText(FilledButton, 'Send reset code'));
      await tester.pumpAndSettle();
      final fields = find.byType(TextFormField);
      await tester.enterText(fields.at(0), '000000');
      await tester.enterText(fields.at(1), 'a-brand-new-password');
      await tester.enterText(fields.at(2), 'a-brand-new-password');
      await tester.tap(find.widgetWithText(FilledButton, 'Reset password'));
      await tester.pumpAndSettle();
      expect(find.text('That code is invalid or has expired.'), findsOneWidget);
      expect(find.text('Password changed. Log in with your new password.'), findsNothing);
      expect(find.widgetWithText(FilledButton, 'Reset password'), findsOneWidget);
    });
  });
}
