import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/features/requests/quote_comparison_screen.dart';
import 'package:sinolink/features/requests/requests_repository.dart';
import 'package:sinolink/l10n/app_localizations.dart';

typedef Quote = Map<String, dynamic>;

Quote _q(String id, String name, int total, int days, {bool expired = false, String status = 'SUBMITTED', String currency = 'KES', String? note}) => {
      'id': id,
      'version': 1,
      'status': status,
      'providerId': 'p-$id',
      'providerName': name,
      'providerRating': {'stars': 4.5, 'count': 12},
      'currency': currency,
      'itemMinor': '${total - 30000}',
      'shippingMinor': '20000',
      'otherMinor': '5000',
      'feeMinor': '5000',
      'totalMinor': '$total',
      'buyerCurrency': 'KES',
      'buyerTotalMinor': '$total',
      'fxRate': '1.0000000000',
      'leadTimeDays': days,
      'validUntil': '2999-01-31T00:00:00.000Z',
      'expired': expired,
      'note': note,
    };

Widget _app(List<Quote> quotes, {bool canAccept = true, Future<void> Function(Quote)? onAccept, Future<void> Function(Quote)? onMessage}) => ProviderScope(
      overrides: [
        requestQuotationsProvider('r1').overrideWith((ref) async => quotes),
        currenciesProvider.overrideWith((ref) async => [
              {'code': 'KES', 'name': 'Kenyan Shilling', 'minorUnit': 2},
              {'code': 'CNY', 'name': 'Yuan', 'minorUnit': 2},
            ]),
      ],
      child: MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Builder(
          builder: (c) => Scaffold(
            body: Center(
              child: TextButton(
                onPressed: () => Navigator.of(c).push(MaterialPageRoute(
                  builder: (_) => QuoteComparisonScreen(requestId: 'r1', canAccept: canAccept, onAccept: onAccept ?? (_) async {}, onMessage: onMessage ?? (_) async {}),
                )),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      ),
    );

Future<void> _open(WidgetTester tester) async {
  tester.view.physicalSize = const Size(1000, 1600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.tap(find.text('open'));
  await tester.pumpAndSettle();
}

void main() {
  group('highlights', () {
    test('the cheapest and the fastest are marked, ties included', () {
      final h = ComparisonHighlights.of([_q('a', 'A', 100000, 14), _q('b', 'B', 90000, 21), _q('c', 'C', 90000, 14)]);
      expect(h.lowestTotal, {'b', 'c'});
      expect(h.fastest, {'a', 'c'});
    });
    test('an expired quotation never wins, even when it is cheapest', () {
      final h = ComparisonHighlights.of([_q('a', 'A', 100000, 14), _q('b', 'B', 50000, 3, expired: true)]);
      expect(h.lowestTotal, {'a'});
      expect(h.fastest, {'a'});
    });
    test('nothing to highlight when every quotation has expired', () {
      final h = ComparisonHighlights.of([_q('a', 'A', 100000, 14, expired: true)]);
      expect(h.lowestTotal, isEmpty);
      expect(h.fastest, isEmpty);
    });
  });

  testWidgets('every cost component of every quotation is on screen, side by side', (tester) async {
    await tester.pumpWidget(_app([_q('a', 'Shenzhen Solar', 120000, 14, note: 'Includes inspection'), _q('b', 'Guangzhou Direct', 100000, 21)]));
    await _open(tester);
    for (final label in ['Provider', 'Total', 'Items', 'Shipping', 'Other charges', 'Platform fee', 'Lead time', 'Valid until', 'Note']) {
      expect(find.text(label), findsOneWidget, reason: label);
    }
    expect(find.text('Shenzhen Solar'), findsOneWidget);
    expect(find.text('Guangzhou Direct'), findsOneWidget);
    expect(find.text('Includes inspection'), findsOneWidget);
    expect(find.text('14 days'), findsOneWidget);
    expect(find.text('21 days'), findsOneWidget);
    expect(find.textContaining('1,200'), findsWidgets);
    expect(find.textContaining('1,000'), findsWidgets);
  });

  testWidgets('it lays out on a phone-width screen with enlarged text, scrolling sideways', (tester) async {
    await tester.pumpWidget(_app([
      _q('a', 'A very long provider business name Ltd', 120000, 14, note: 'A long note about inspection, packing and what is covered by the quoted price'),
      _q('b', 'Guangzhou Direct', 100000, 21, status: 'ACCEPTED'),
      _q('c', 'Third', 110000, 7, expired: true),
    ]));
    tester.view.physicalSize = const Size(360, 800);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 1.6;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearAllTestValues);
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.text('Provider'), findsOneWidget);
    await tester.drag(find.byType(SingleChildScrollView).last, const Offset(-400, 0));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });

  testWidgets('the lowest price and the fastest delivery are labelled once each', (tester) async {
    await tester.pumpWidget(_app([_q('a', 'A', 120000, 14), _q('b', 'B', 100000, 21)]));
    await _open(tester);
    expect(find.text('Lowest price'), findsOneWidget);
    expect(find.text('Fastest'), findsOneWidget);
  });

  testWidgets('a quotation in another currency shows the rate', (tester) async {
    final foreign = _q('b', 'B', 100000, 21, currency: 'CNY')..['fxRate'] = '18.5000000000';
    await tester.pumpWidget(_app([_q('a', 'A', 120000, 14), foreign]));
    await _open(tester);
    expect(find.textContaining('Rate 18.5'), findsOneWidget);
  });

  testWidgets('accepting a quotation hands that exact quotation back', (tester) async {
    Quote? accepted;
    await tester.pumpWidget(_app([_q('a', 'A', 120000, 14), _q('b', 'B', 100000, 21)], onAccept: (q) async => accepted = q));
    await _open(tester);
    await tester.tap(find.widgetWithText(FilledButton, 'Accept').last);
    await tester.pumpAndSettle();
    expect(accepted?['id'], 'b');
    expect(find.text('Compare quotations'), findsNothing, reason: 'the comparison closes so the order screen can open');
  });

  testWidgets('an expired quotation cannot be accepted', (tester) async {
    await tester.pumpWidget(_app([_q('a', 'A', 120000, 14), _q('b', 'B', 100000, 21, expired: true)]));
    await _open(tester);
    final buttons = tester.widgetList<FilledButton>(find.byType(FilledButton)).toList();
    expect(buttons[0].onPressed, isNotNull);
    expect(buttons[1].onPressed, isNull);
    expect(find.text('Expired'), findsOneWidget);
  });

  testWidgets('with canAccept false every accept button is off', (tester) async {
    await tester.pumpWidget(_app([_q('a', 'A', 120000, 14), _q('b', 'B', 100000, 21)], canAccept: false));
    await _open(tester);
    for (final b in tester.widgetList<FilledButton>(find.byType(FilledButton))) {
      expect(b.onPressed, isNull);
    }
  });

  testWidgets('an accepted quotation is marked and has no accept button', (tester) async {
    await tester.pumpWidget(_app([_q('a', 'A', 120000, 14, status: 'ACCEPTED'), _q('b', 'B', 100000, 21)]));
    await _open(tester);
    expect(find.text('Accepted'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Accept'), findsOneWidget);
  });

  testWidgets('messaging a provider passes that quotation', (tester) async {
    Quote? messaged;
    await tester.pumpWidget(_app([_q('a', 'A', 120000, 14), _q('b', 'B', 100000, 21)], onMessage: (q) async => messaged = q));
    await _open(tester);
    await tester.tap(find.byIcon(Icons.chat_bubble_outline).first);
    await tester.pump();
    expect(messaged?['id'], 'a');
  });
}
