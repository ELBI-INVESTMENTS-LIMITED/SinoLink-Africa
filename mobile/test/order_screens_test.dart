import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/orders/issue_screen.dart';
import 'package:sinolink/features/orders/order_detail_screen.dart';
import 'package:sinolink/features/orders/order_timeline.dart';
import 'package:sinolink/features/orders/orders_repository.dart';
import 'package:sinolink/features/profile/profile_repository.dart';
import 'package:sinolink/features/requests/requests_repository.dart';
import 'package:sinolink/l10n/app_localizations.dart';

typedef J = Map<String, dynamic>;

class _Server extends Interceptor {
  _Server([this.status = const {}]);
  final Map<String, int> status;
  final calls = <RequestOptions>[];
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    calls.add(options);
    final code = status['${options.method} ${options.path}'] ?? (options.method == 'GET' ? 500 : 200);
    final r = Response(requestOptions: options, statusCode: code, data: <String, dynamic>{});
    if (code >= 400) {
      handler.reject(DioException(requestOptions: options, response: r, type: DioExceptionType.badResponse));
    } else {
      handler.resolve(r);
    }
  }

  Iterable<RequestOptions> to(String method, String path) => calls.where((c) => c.method == method && c.path == path);
}

J _h(String to, String at, {String? note}) => {'toState': to, 'createdAt': at, 'note': note};

J _order(String status, {String role = 'BUYER', List<J>? history, List<J> evidence = const [], bool frozen = false, J? address}) => {
      'id': 'abcdef12-3456',
      'title': 'LED solar lanterns',
      'status': status,
      'role': role,
      'buyerCurrency': 'KES',
      'buyerTotalMinor': '1287500',
      'escrowFrozen': frozen,
      'paidAt': status == 'AWAITING_PAYMENT' ? null : '2026-10-20T10:00:00.000Z',
      'shippingAddress': address,
      'history': history ?? [_h('AWAITING_PAYMENT', '2026-10-19T09:00:00.000Z')],
      'evidence': evidence,
    };

List<Override> _data(J order, Dio dio, {List<J> addresses = const []}) => [
      orderDetailProvider('o1').overrideWith((ref) async => order),
      addressesProvider.overrideWith((ref) async => addresses),
      currenciesProvider.overrideWith((ref) async => [
            {'code': 'KES', 'name': 'Shilling', 'minorUnit': 2}
          ]),
      dioProvider.overrideWithValue(dio),
    ];

Widget _app(Widget home, List<Override> overrides) => ProviderScope(
      overrides: overrides,
      child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: home),
    );

void _phone(WidgetTester tester) {
  tester.view.physicalSize = const Size(900, 3600);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
}

Future<void> _showOrder(WidgetTester tester, J order, {Dio? dio, List<J> addresses = const []}) async {
  _phone(tester);
  await tester.pumpWidget(_app(const OrderDetailScreen(id: 'o1'), _data(order, dio ?? Dio(), addresses: addresses)));
  await tester.pumpAndSettle();
}

void main() {
  group('timeline', () {
    test('marks steps before the current one done, and the rest upcoming', () {
      final steps = timelineSteps('SHIPPED', [_h('AWAITING_PAYMENT', '2026-10-19T09:00:00Z'), _h('PAID', '2026-10-20T10:00:00Z'), _h('SHIPPED', '2026-10-21T08:00:00Z', note: 'DHL 123')]);
      expect([for (final s in steps) '${s.status}:${s.state.name}'], ['AWAITING_PAYMENT:done', 'PAID:done', 'SHIPPED:current', 'DELIVERED:next', 'COMPLETED:next']);
      expect(steps[2].note, 'DHL 123');
      expect(steps[3].at, isNull, reason: 'not reached yet');
      expect(steps[1].at, DateTime.parse('2026-10-20T10:00:00Z'));
    });
    test('a new order has only its first step current', () {
      final steps = timelineSteps('AWAITING_PAYMENT', [_h('AWAITING_PAYMENT', '2026-10-19T09:00:00Z')]);
      expect(steps.map((s) => s.state).toList(), [TimelineState.current, TimelineState.next, TimelineState.next, TimelineState.next, TimelineState.next]);
    });
    test('a finished order has every step done except the last, which is current', () {
      final steps = timelineSteps('COMPLETED', [for (final s in orderPath) _h(s, '2026-10-2${orderPath.indexOf(s)}T09:00:00Z')]);
      expect(steps.last.state, TimelineState.current);
      expect(steps.take(4).every((s) => s.state == TimelineState.done), isTrue);
    });
    test('an order that left the normal path shows what it reached, then where it ended', () {
      final steps = timelineSteps('DISPUTED', [_h('AWAITING_PAYMENT', '2026-10-19T09:00:00Z'), _h('PAID', '2026-10-20T10:00:00Z'), _h('SHIPPED', '2026-10-21T08:00:00Z'), _h('DISPUTED', '2026-10-22T08:00:00Z')]);
      expect([for (final s in steps) '${s.status}:${s.state.name}'], ['AWAITING_PAYMENT:done', 'PAID:done', 'SHIPPED:done', 'DISPUTED:current']);
      final cancelled = timelineSteps('CANCELLED', [_h('AWAITING_PAYMENT', '2026-10-19T09:00:00Z'), _h('CANCELLED', '2026-10-19T10:00:00Z')]);
      expect([for (final s in cancelled) s.status], ['AWAITING_PAYMENT', 'CANCELLED']);
    });
  });

  group('report an issue', () {
    Widget screen(Dio dio) => _app(Builder(builder: (c) => Scaffold(body: TextButton(onPressed: () => Navigator.of(c).push(MaterialPageRoute(builder: (_) => const IssueScreen(orderId: 'o1'))), child: const Text('open')))), [dioProvider.overrideWithValue(dio)]);

    Future<void> open(WidgetTester tester, Dio dio) async {
      _phone(tester);
      await tester.pumpWidget(screen(dio));
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
    }

    testWidgets('needs a category and a description, and says what happens next', (tester) async {
      final server = _Server();
      await open(tester, Dio()..interceptors.add(server));
      expect(find.text('What went wrong?'), findsOneWidget);
      expect(find.textContaining('escrow release is frozen', findRichText: true), findsOneWidget);
      await tester.tap(find.widgetWithText(FilledButton, 'Submit report'));
      await tester.pump();
      expect(find.text('Choose what went wrong.'), findsOneWidget);
      expect(find.text('Add a little more detail.'), findsOneWidget);
      expect(server.calls, isEmpty);
    });

    testWidgets('sends the category and the description together, then closes', (tester) async {
      final server = _Server();
      await open(tester, Dio()..interceptors.add(server));
      await tester.tap(find.text('Arrived damaged'));
      await tester.pump();
      await tester.enterText(find.byType(TextFormField), 'Three of the ten lanterns were cracked.');
      await tester.tap(find.widgetWithText(FilledButton, 'Submit report'));
      await tester.pumpAndSettle();
      final sent = server.to('POST', '/orders/o1/dispute').single;
      expect(sent.data, {'reason': 'Arrived damaged: Three of the ten lanterns were cracked.', 'category': 'DAMAGED_IN_TRANSIT'});
      expect(sent.headers.keys.map((k) => k.toLowerCase()), contains('idempotency-key'));
      expect(find.text('Report an issue'), findsNothing, reason: 'the screen closed');
    });

    testWidgets('a refused report keeps the buyer here with what they wrote', (tester) async {
      final server = _Server({'POST /orders/o1/dispute': 409});
      await open(tester, Dio()..interceptors.add(server));
      await tester.tap(find.text('Not delivered'));
      await tester.pump();
      await tester.enterText(find.byType(TextFormField), 'It never arrived at all.');
      await tester.tap(find.widgetWithText(FilledButton, 'Submit report'));
      await tester.pumpAndSettle();
      expect(find.text('Could not save. Try again.'), findsOneWidget);
      expect(find.text('Report an issue'), findsWidgets);
      expect(find.text('It never arrived at all.'), findsOneWidget);
    });
  });

  group('order screen, buyer', () {
    final home = {'id': 'a1', 'label': 'Home', 'city': 'Kampala', 'isDefault': true};
    final office = {'id': 'a2', 'label': 'Office', 'city': 'Nairobi', 'isDefault': false};

    testWidgets('awaiting payment is a checkout: amount, escrow promise, where to, and pay', (tester) async {
      final server = _Server();
      await _showOrder(tester, _order('AWAITING_PAYMENT'), dio: Dio()..interceptors.add(server), addresses: [home, office]);
      expect(find.text('#ABCDEF12'), findsOneWidget);
      expect(find.text('To pay'), findsOneWidget);
      expect(find.textContaining('12,875'), findsWidgets);
      expect(find.textContaining('Your money is held in escrow.', findRichText: true), findsOneWidget);
      expect(find.text('Home · Kampala'), findsOneWidget);
      expect(find.text('Office · Nairobi'), findsOneWidget);
      await tester.tap(find.text('Office · Nairobi'));
      await tester.pump();
      await tester.tap(find.widgetWithText(FilledButton, 'Pay now · KES 12,875.00'));
      await tester.pumpAndSettle();
      expect(server.to('POST', '/orders/o1/pay').single.data, {'addressId': 'a2'});
    });

    testWidgets('paying uses the default address when none was chosen', (tester) async {
      final server = _Server();
      await _showOrder(tester, _order('AWAITING_PAYMENT'), dio: Dio()..interceptors.add(server), addresses: [office, home]);
      await tester.tap(find.byType(FilledButton).first);
      await tester.pumpAndSettle();
      expect(server.to('POST', '/orders/o1/pay').single.data, {'addressId': 'a1'});
    });

    testWidgets('without an address the buyer is told to add one and cannot pay', (tester) async {
      await _showOrder(tester, _order('AWAITING_PAYMENT'));
      expect(find.text('Add a delivery address in Profile before paying.'), findsOneWidget);
      expect(tester.widget<FilledButton>(find.byType(FilledButton).first).onPressed, isNull);
    });

    testWidgets('after payment: confirmed, funds in escrow, timeline, receipt not yet receivable', (tester) async {
      await _showOrder(tester, _order('PAID', history: [_h('AWAITING_PAYMENT', '2026-10-19T09:00:00Z'), _h('PAID', '2026-10-20T10:00:00Z')]));
      expect(find.textContaining('Payment confirmed.'), findsOneWidget);
      expect(find.textContaining('Funds held in escrow.', findRichText: true), findsOneWidget);
      expect(find.text('Awaiting payment'), findsOneWidget, reason: 'a done step');
      expect(find.widgetWithText(FilledButton, 'I received the goods'), findsOneWidget);
      expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'I received the goods')).onPressed, isNull);
      expect(find.text('Available once your order is delivered. It completes by itself after 7 days with no issue.'), findsOneWidget);
      expect(find.widgetWithText(OutlinedButton, 'Report an issue'), findsOneWidget);
    });

    testWidgets('once shipped the buyer sees the evidence and can confirm receipt', (tester) async {
      await _showOrder(tester, _order('SHIPPED', history: [_h('AWAITING_PAYMENT', '2026-10-19T09:00:00Z'), _h('PAID', '2026-10-20T10:00:00Z'), _h('SHIPPED', '2026-10-21T08:00:00Z')], evidence: [
        {'kind': 'SHIPMENT', 'photoUrl': null, 'carrier': 'DHL', 'trackingNumber': 'SLA-TRK-77120', 'note': null},
      ]));
      expect(find.text('Evidence from your provider'.toUpperCase()), findsOneWidget);
      expect(find.text('DHL · SLA-TRK-77120'), findsOneWidget);
      expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'I received the goods')).onPressed, isNotNull);
    });

    testWidgets('reporting an issue opens the report screen', (tester) async {
      await _showOrder(tester, _order('SHIPPED'));
      await tester.ensureVisible(find.widgetWithText(OutlinedButton, 'Report an issue'));
      await tester.tap(find.widgetWithText(OutlinedButton, 'Report an issue'));
      await tester.pumpAndSettle();
      expect(find.text('What went wrong?'), findsOneWidget);
    });

    testWidgets('a disputed order explains the freeze, and offers no more reporting', (tester) async {
      await _showOrder(tester, _order('DISPUTED', frozen: true, history: [_h('AWAITING_PAYMENT', '2026-10-19T09:00:00Z'), _h('PAID', '2026-10-20T10:00:00Z'), _h('DISPUTED', '2026-10-22T08:00:00Z')]));
      expect(find.byType(OrderTimeline), findsOneWidget);
      expect(find.widgetWithText(OutlinedButton, 'Report an issue'), findsNothing);
    });

    testWidgets('a delivered order is completed by the buyer', (tester) async {
      await _showOrder(tester, _order('DELIVERED'));
      expect(find.widgetWithText(FilledButton, 'Confirm and release payment'), findsOneWidget);
    });
  });

  group('order screen, provider', () {
    testWidgets('a paid order shows where to ship and offers marking it shipped', (tester) async {
      await _showOrder(tester, _order('PAID', role: 'PROVIDER', address: {'recipient': 'Amina', 'line1': '14 Ngong Road', 'city': 'Nairobi', 'countryCode': 'KE'}));
      expect(find.textContaining('14 Ngong Road'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'Mark as shipped'), findsOneWidget);
      expect(find.text('To pay'), findsNothing, reason: 'no checkout for the provider');
      expect(find.widgetWithText(OutlinedButton, 'Report an issue'), findsNothing, reason: 'the buyer-style report is the buyer\'s');
    });
  });
}
